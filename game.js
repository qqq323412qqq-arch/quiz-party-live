// 遊戲規則與狀態（伺服器與展示版共用）
// 在 Node 用 require('./public/game.js')，在瀏覽器則是全域的 createQuizGame。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.createQuizGame = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const uid = () =>
    (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

  return function createQuizGame(quiz, opts = {}) {
    const READY_MS = opts.readyMs || 3000;
    const MAX_PLAYERS = opts.maxPlayers || 300;
    const onChange = opts.onChange || (() => {});
    const joinUrl = opts.joinUrl || (() => '');

    const players = new Map(); // id -> { id, name, score, lastPoints, lastCorrect, lastChoice, rank, streak }
    const game = { phase: 'lobby', qIndex: -1, startAt: 0, deadline: 0, answers: new Map(), timer: null };

    // 答對才有分：最快接近 1000 分，壓線也有 500 分
    const scoreFor = (ms, limitMs) => Math.round(1000 - 500 * Math.min(Math.max(ms / limitMs, 0), 1));
    const ranking = () => [...players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

    function updateRanks() {
      let prev = null;
      let rank = 0;
      ranking().forEach((p, i) => {
        if (prev === null || p.score !== prev) rank = i + 1;
        p.rank = rank;
        prev = p.score;
      });
    }

    const isShow = (q) => !q.options || !q.options.length;

    function clearTimer() {
      if (game.timer) clearTimeout(game.timer);
      game.timer = null;
    }

    function startQuestion(index) {
      clearTimer();
      game.qIndex = index;
      game.answers = new Map();
      game.phase = 'ready';
      for (const p of players.values()) Object.assign(p, { lastPoints: 0, lastCorrect: false, lastChoice: null });
      // 看圖舉手題：沒有選項，只在投影幕放圖，主持人按下一題就繼續（不計分）
      if (isShow(quiz.questions[index])) {
        game.phase = 'show';
        onChange();
        return;
      }
      onChange();
      // 看題時間：每題可用 ready（秒）指定，沒寫就用預設
      const rq = quiz.questions[index];
      game.readyMs = rq.ready ? rq.ready * 1000 : READY_MS;
      game.timer = setTimeout(() => {
        const q = quiz.questions[index];
        game.phase = 'question';
        game.startAt = Date.now();
        game.deadline = game.startAt + q.time * 1000;
        onChange();
        game.timer = setTimeout(reveal, q.time * 1000 + 300);
      }, game.readyMs);
    }

    function reveal() {
      if (game.phase !== 'question') return;
      clearTimer();
      const q = quiz.questions[game.qIndex];
      for (const [id, a] of game.answers) {
        const p = players.get(id);
        if (!p) continue;
        p.lastChoice = a.choice;
        p.lastCorrect = a.choice === q.answer;
        p.lastPoints = p.lastCorrect ? a.points : 0;
        p.score += p.lastPoints;
      }
      for (const p of players.values()) p.streak = p.lastCorrect ? (p.streak || 0) + 1 : 0;
      updateRanks();
      game.phase = 'reveal';
      onChange();
    }

    // ---------- 上一步：主持人按錯時可以退回 ----------
    // 每次按「下一題」前先記下當時的狀態（含每個人的分數），上一步就還原回去
    const history = [];
    const PFIELDS = ['score', 'lastPoints', 'lastCorrect', 'lastChoice', 'rank', 'streak'];
    function snapshot() {
      const ps = new Map();
      for (const [id, p] of players) ps.set(id, Object.fromEntries(PFIELDS.map((f) => [f, p[f]])));
      history.push({ phase: game.phase, qIndex: game.qIndex, answers: new Map(game.answers), readyMs: game.readyMs, players: ps });
      if (history.length > 200) history.shift();
    }
    function restorePlayers(snap) {
      for (const [id, p] of players) {
        const saved = snap.players.get(id);
        Object.assign(p, saved || { score: 0, lastPoints: 0, lastCorrect: false, lastChoice: null, rank: 0, streak: 0 });
      }
      updateRanks();
    }
    function restore(snap) {
      clearTimer();
      game.phase = snap.phase;
      game.qIndex = snap.qIndex;
      game.answers = new Map(snap.answers);
      game.readyMs = snap.readyMs;
      restorePlayers(snap);
      onChange();
    }

    function back() {
      if (!history.length) return;
      if (game.phase === 'reveal') {
        // 公布答案時按上一步：這題重新作答一次（分數回到這題開始前）
        if (history[history.length - 1].phase === 'question') history.pop(); // 是「提早結束」造成的，一起撤掉
        const before = history[history.length - 1];
        if (!before) return;
        restorePlayers(before);
        startQuestion(game.qIndex);
        return;
      }
      // 題目進行中、看圖關卡、最終排名：回到上一個畫面
      restore(history.pop());
    }

    function next() {
      if (game.phase === 'lobby' || game.phase === 'reveal' || game.phase === 'show' || game.phase === 'question') snapshot();
      if (game.phase === 'lobby' || game.phase === 'reveal' || game.phase === 'show') {
        if (game.qIndex + 1 < quiz.questions.length) startQuestion(game.qIndex + 1);
        else {
          game.phase = 'final';
          onChange();
        }
      } else if (game.phase === 'question') {
        reveal(); // 主持人提早結束這題
      }
    }

    // ---------- 存檔／讀檔：主持畫面重新整理時，玩家名單與分數不會消失 ----------
    function exportState() {
      return {
        v: 1,
        players: [...players.values()],
        phase: game.phase,
        qIndex: game.qIndex,
        readyMs: game.readyMs,
        answers: game.phase === 'reveal' ? [...game.answers] : [],
        history: history.map((h) => ({ phase: h.phase, qIndex: h.qIndex, readyMs: h.readyMs, answers: [...h.answers], players: [...h.players] })),
      };
    }
    function importState(s) {
      if (!s || s.v !== 1 || !Array.isArray(s.players)) return false;
      if (s.qIndex >= quiz.questions.length) return false;
      clearTimer();
      players.clear();
      for (const p of s.players) if (p && p.id) players.set(p.id, p);
      history.length = 0;
      for (const h of s.history || []) history.push({ phase: h.phase, qIndex: h.qIndex, readyMs: h.readyMs, answers: new Map(h.answers), players: new Map(h.players) });
      game.qIndex = s.qIndex;
      game.readyMs = s.readyMs;
      game.answers = new Map(s.phase === 'reveal' && Array.isArray(s.answers) ? s.answers : []);
      updateRanks();
      if (s.phase === 'ready' || s.phase === 'question') {
        startQuestion(s.qIndex); // 題目進行到一半：這題重新開始（分數還沒算進去，不受影響）
      } else {
        game.phase = s.phase;
        onChange();
      }
      return true;
    }

    function reset() {
      clearTimer();
      history.length = 0;
      game.phase = 'lobby';
      game.qIndex = -1;
      game.answers = new Map();
      for (const p of players.values()) Object.assign(p, { score: 0, lastPoints: 0, lastCorrect: false, lastChoice: null, rank: 0, streak: 0 });
      onChange();
    }

    function clearPlayers() {
      reset();
      players.clear();
      onChange();
    }

    function join(rawName, existingId, rawDevice) {
      if (existingId && players.has(existingId)) return { id: existingId }; // 重新連線
      // 同一支手機重複送出加入（連按、網路重送）時，回傳同一位玩家，不重複建立
      const device = String(rawDevice || '').slice(0, 40);
      if (device) for (const p of players.values()) if (p.device === device) return { id: p.id };
      const name = String(rawName || '').trim().slice(0, 12);
      if (!name) return { error: '請輸入暱稱' };
      if (players.size >= MAX_PLAYERS) return { error: '人數已滿' };
      const id = uid();
      players.set(id, { id, name, device, score: 0, lastPoints: 0, lastCorrect: false, lastChoice: null, rank: 0, streak: 0 });
      updateRanks();
      onChange();
      return { id };
    }

    function answer(id, rawChoice) {
      const choice = Number(rawChoice);
      const q = quiz.questions[game.qIndex];
      if (!players.has(id)) return { error: '請重新加入' };
      if (game.phase !== 'question' || Date.now() > game.deadline) return { error: '這題已結束' };
      if (game.answers.has(id)) return { error: '已經作答過了' };
      if (!(choice >= 0 && choice < q.options.length)) return { error: '選項錯誤' };
      const ms = Date.now() - game.startAt;
      game.answers.set(id, { choice, ms, points: scoreFor(ms, q.time * 1000) });
      onChange();
      if (game.answers.size >= players.size) setTimeout(reveal, 600); // 全員作答完就提早揭曉
      return { ok: true };
    }

    function publicQuestion(withAnswer) {
      const q = quiz.questions[game.qIndex];
      if (!q) return null;
      return {
        index: game.qIndex,
        total: quiz.questions.length,
        question: q.question,
        options: q.options || [],
        time: q.time,
        tag: q.tag, // 舉手題／關卡的標籤，例如「支援前線」
        icon: q.icon,
        countdown: q.countdown, // 關卡倒數秒數（主持人按開始）
        answer: withAnswer ? q.answer : undefined,
      };
    }

    const remainingMs = () => (game.phase === 'question' ? Math.max(0, game.deadline - Date.now()) : 0);
    const showsQuestion = () => ['ready', 'question', 'reveal', 'show'].includes(game.phase);

    function hostView() {
      const view = {
        phase: game.phase,
        title: quiz.title,
        joinUrl: joinUrl(),
        playerCount: players.size,
        players: [...players.values()].map((p) => p.name),
        answeredCount: game.answers.size,
        remainingMs: remainingMs(),
        readyMs: game.readyMs || READY_MS,
        canBack: history.length > 0,
        scored: quiz.questions.some((q) => !isShow(q)), // 全部都是關卡（沒有計分題）時，結尾不顯示排名
        question: showsQuestion() ? publicQuestion(game.phase === 'reveal') : null,
      };
      // 圖片只給投影幕（不傳到手機，省流量）；揭曉時換成沒打碼的版本
      if (view.question) {
        const q = quiz.questions[game.qIndex];
        const img = game.phase === 'reveal' ? q.revealImage || q.image : q.image;
        if (img) view.question.image = img;
      }
      if (game.phase === 'reveal') {
        const q = quiz.questions[game.qIndex];
        const all = [...game.answers.values()];
        view.distribution = q.options.map((_, i) => all.filter((a) => a.choice === i).length);
        view.fastest = [...game.answers.entries()]
          .filter(([, a]) => a.choice === q.answer)
          .sort((a, b) => a[1].ms - b[1].ms)
          .slice(0, 3)
          .map(([id, a]) => ({ name: (players.get(id) || {}).name || '?', sec: (a.ms / 1000).toFixed(2) }));
        view.correctCount = all.filter((a) => a.choice === q.answer).length;
      }
      if (game.phase === 'reveal' || game.phase === 'final') {
        view.leaderboard = ranking()
          .slice(0, game.phase === 'final' ? Infinity : 5) // 最終排名列出所有人
          .map((p) => ({ name: p.name, score: p.score, lastPoints: p.lastPoints, rank: p.rank, streak: p.streak }));
      }
      return view;
    }

    function playerView(id) {
      const p = players.get(id);
      if (!p) return { phase: 'unknown' };
      const a = game.answers.get(id);
      const view = {
        phase: game.phase,
        title: quiz.title,
        name: p.name,
        score: p.score,
        rank: p.rank,
        playerCount: players.size,
        remainingMs: remainingMs(),
        question: showsQuestion() ? publicQuestion(game.phase === 'reveal') : null,
        answered: Boolean(a),
        myChoice: a ? a.choice : null,
      };
      if (game.phase === 'reveal') Object.assign(view, { correct: p.lastCorrect, points: p.lastPoints, streak: p.streak });
      return view;
    }

    return { quiz, players, state: game, join, answer, next, back, reset, clearPlayers, hostView, playerView, exportState, importState };
  };
});
