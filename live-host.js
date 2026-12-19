// 網頁版：投影幕就是遊戲主機。題目用密碼解鎖，遊戲規則跑在這個瀏覽器裡，手機透過 MQTT 連進來。
(function () {
  const { params, BROKER, rand, topicUp, topicDown, topicAll, connect, send, parse } = QP;
  const realFetch = window.fetch.bind(window);

  // ---------- 房間代碼與主持人金鑰（寫進網址，重新整理也不會變） ----------
  const ROOM = QP.ROOM || rand(5);
  const KEY_STORE = 'qpHostKey:' + ROOM;
  let HOST_KEY = params.get('key') || sessionStorage.getItem(KEY_STORE) || rand(8, 'abcdefghjkmnpqrstuvwxyz23456789');
  sessionStorage.setItem(KEY_STORE, HOST_KEY);
  const keep = new URLSearchParams();
  keep.set('room', ROOM);
  keep.set('key', HOST_KEY);
  const GAME = (params.get('game') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
  if (GAME) keep.set('game', GAME);
  if (params.get('broker')) keep.set('broker', BROKER);
  history.replaceState(null, '', location.pathname + '?' + keep.toString());

  const base = location.origin + location.pathname.replace(/[^/]*$/, '');
  const extra = params.get('broker') ? '&broker=' + encodeURIComponent(BROKER) : '';
  const JOIN_URL = `${base}?room=${ROOM}${extra}`;
  const REMOTE_URL = `${base}remote.html?room=${ROOM}&key=${HOST_KEY}${extra}`;
  const qrData = (text) => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }));
  };
  window.QR_JOIN = qrData(JOIN_URL);
  window.QR_REMOTE = qrData(REMOTE_URL);

  // ---------- 本機畫面（投影幕自己）與遠端訂閱（手機） ----------
  let engine = null;
  let client = null;
  const localStreams = new Set();
  const remoteSubs = new Map(); // "cid:sid" -> { cid, sid, role, id, last }
  let queued = false;

  const viewFor = (role, id, hv) => (role === 'host' ? hv : engine.playerView(id || ''));
  // 手機遙控器不需要題目圖片：不經過公共 MQTT 傳送，也省流量
  const withoutImage = (hv) =>
    hv.question && hv.question.image ? Object.assign({}, hv, { question: Object.assign({}, hv.question, { image: undefined }) }) : hv;
  // 人多時省流量：畫面沒變（倒數秒數不算）就不重送；手機重新訂閱或心跳時 force 一定送
  function sendRemote(s, hv, force) {
    if (!client) return;
    const data = viewFor(s.role, s.id, withoutImage(hv || engine.hostView()));
    const sig = JSON.stringify(Object.assign({}, data, { remainingMs: 0 }));
    if (!force && sig === s.sig) return;
    s.sig = sig;
    send(client, topicDown(ROOM, s.cid), { t: 'ev', sid: s.sid, data });
  }
  function push() {
    if (queued || !engine) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      const hv = engine.hostView();
      for (const es of localStreams) es.onmessage && es.onmessage({ data: JSON.stringify(viewFor(es.role, es.id, hv)) });
      for (const s of remoteSubs.values()) sendRemote(s, hv);
    }, 0);
  }

  window.EventSource = class {
    constructor(url) {
      const u = new URL(url, location.href);
      this.role = u.searchParams.get('role');
      this.id = u.searchParams.get('id');
      localStreams.add(this);
      push();
    }
    close() { localStreams.delete(this); }
  };

  function handleApi(path, body, key, trusted) {
    if (!engine) return { error: '投影幕還沒準備好' };
    if (path.endsWith('/api/join')) return engine.join(body.name, body.id, body.device);
    if (path.endsWith('/api/answer')) return engine.answer(body.id, body.choice);
    if (path.includes('/api/host/')) {
      if (!trusted && key !== HOST_KEY) return { error: '主持人金鑰錯誤' };
      const action = path.split('/api/host/')[1];
      if (action === 'next') engine.next();
      else if (action === 'back') engine.back();
      else if (action === 'reset') engine.reset();
      else return { error: 'unknown action' };
      return { ok: true };
    }
    return { error: 'not found' };
  }

  window.fetch = async (url, opts = {}) => {
    const r = handleApi(new URL(url, location.href).pathname, opts.body ? JSON.parse(opts.body) : {}, '', true);
    return { ok: !r.error, status: r.error ? 400 : 200, json: async () => r };
  };

  // ---------- 啟動：連線 + 收手機訊息 ----------
  function start(quiz) {
    // 遊戲狀態存在這台裝置：主持畫面不小心重新整理或關掉再開，玩家名單與分數都還在
    const SAVE_KEY = 'qpState:' + ROOM + ':' + (GAME || 'main');
    let saveQueued = false;
    const save = () => {
      if (saveQueued) return;
      saveQueued = true;
      setTimeout(() => {
        saveQueued = false;
        try { localStorage.setItem(SAVE_KEY, JSON.stringify(engine.exportState())); } catch (e) {}
      }, 200);
    };
    engine = createQuizGame(quiz, { readyMs: 3000, onChange: () => { push(); if (engine) save(); }, joinUrl: () => JOIN_URL });
    try { engine.importState(JSON.parse(localStorage.getItem(SAVE_KEY) || 'null')); } catch (e) {}
    client = connect(() => client.subscribe(topicUp(ROOM), { qos: 1 }, () => send(client, topicAll(ROOM), { t: 'hello' })));
    client.on('message', (topic, buf) => {
      const m = parse(buf);
      if (!m || typeof m.cid !== 'string' || m.cid.length > 20) return;
      if (m.t === 'sub') {
        const k = m.cid + ':' + m.sid;
        const s = remoteSubs.get(k) || { cid: m.cid, sid: m.sid };
        Object.assign(s, { role: m.role === 'host' ? 'host' : 'player', id: String(m.id || ''), last: Date.now() });
        remoteSubs.set(k, s);
        sendRemote(s, null, true);
      } else if (m.t === 'unsub') {
        remoteSubs.delete(m.cid + ':' + m.sid);
      } else if (m.t === 'api') {
        const r = handleApi(String(m.path || ''), m.body || {}, String(m.key || ''), false);
        send(client, topicDown(ROOM, m.cid), { t: 'res', rid: m.rid, r });
      }
    });
    setInterval(() => {
      const old = Date.now() - 35000;
      for (const [k, s] of remoteSubs) if (s.last < old) remoteSubs.delete(k);
    }, 10000);
    push();
  }

  // ---------- 用密碼解開題庫 ----------
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function unlock(pw) {
    const enc = await (await realFetch(GAME ? `quiz-${GAME}.enc.json` : 'quiz.enc.json', { cache: 'no-store' })).json();
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.data));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  function askPassword() {
    const box = document.createElement('div');
    box.className = 'modal';
    box.innerHTML = `
      <form class="box glass" style="min-width:min(90vw,52vh)">
        <h3>🔒 輸入主持人密碼</h3>
        <p>解鎖題庫後，投影幕會顯示讓大家加入的 QR code。</p>
        <input id="qpPw" type="password" autocomplete="current-password" placeholder="密碼"
          style="width:100%;font-size:2.4vh;padding:1.4vh;border-radius:1.4vh;border:1px solid var(--line);background:rgba(255,255,255,.1);color:#fff;text-align:center;margin:1vh 0">
        <div id="qpErr" style="color:#ffc2cf;min-height:3vh;font-size:2vh"></div>
        <button class="btn" style="font-size:2.2vh">解鎖並開始</button>
      </form>`;
    document.body.appendChild(box);
    const input = box.querySelector('#qpPw');
    input.focus();
    box.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const quiz = await unlock(input.value);
        sessionStorage.setItem('qpPw', input.value);
        box.remove();
        start(quiz);
      } catch (err) {
        box.querySelector('#qpErr').textContent = '密碼不對，再試一次';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const style = document.createElement('style');
    style.textContent = '.qr-card .url{font-size:2vh;word-break:break-all;max-width:44vh;margin:0 auto}';
    document.head.appendChild(style);
    // 不需要密碼的遊戲（題庫檔設 "public": true）：直接開始
    if (GAME) {
      try {
        const r = await realFetch(`quiz-${GAME}.json`, { cache: 'no-store' });
        if (r.ok) return start(await r.json());
      } catch (e) { /* 沒有公開題庫，改用密碼 */ }
    }
    const saved = sessionStorage.getItem('qpPw');
    if (saved) {
      try { return start(await unlock(saved)); } catch (e) { sessionStorage.removeItem('qpPw'); }
    }
    askPassword();
  });
})();
