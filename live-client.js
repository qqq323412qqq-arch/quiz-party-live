// 網頁版：玩家手機與主持人遙控。把頁面原本對伺服器的 EventSource / fetch 改走 MQTT 傳給投影幕。
(function () {
  const { ROOM, rand, topicUp, topicDown, topicAll, connect, send, parse } = QP;
  const streams = {};
  const pending = {};
  let seq = 0;

  if (!ROOM) {
    // 沒有房間代碼：提示去掃投影幕的 QR code
    window.EventSource = class { close() {} };
    window.fetch = () => new Promise(() => {});
    document.addEventListener('DOMContentLoaded', () => {
      document.body.innerHTML = `<div class="play"><div class="center"><div class="card glass">
        <div class="logo">QUIZ PARTY</div><div class="big">📽️</div>
        <div class="msg">請掃投影幕上的 QR code</div>
        <div class="sub">遊戲開始時，主持人會在投影幕上顯示 QR code，用手機相機掃描就能加入。</div>
      </div></div></div>`;
    });
    return;
  }

  const cid = rand(10);
  const up = topicUp(ROOM);
  const client = connect(() => {
    client.subscribe(topicDown(ROOM, cid), { qos: 1 });
    client.subscribe(topicAll(ROOM), { qos: 1 });
    resubscribe();
  });

  function resubscribe() {
    for (const s of Object.values(streams)) send(client, up, { t: 'sub', cid, sid: s.sid, role: s.role, id: s.id });
  }
  setInterval(resubscribe, 10000); // 心跳：讓投影幕知道我還在，也補回漏掉的畫面

  client.on('message', (topic, buf) => {
    const m = parse(buf);
    if (!m) return;
    if (m.t === 'hello') return resubscribe(); // 投影幕剛重新連上：馬上報到，拿回目前畫面
    if (m.t === 'ev' && streams[m.sid] && streams[m.sid].onmessage) streams[m.sid].onmessage({ data: JSON.stringify(m.data) });
    if (m.t === 'res' && pending[m.rid]) { pending[m.rid](m.r); delete pending[m.rid]; }
  });

  window.EventSource = class {
    constructor(url) {
      const u = new URL(url, location.href);
      this.sid = ++seq;
      this.role = u.searchParams.get('role');
      this.id = u.searchParams.get('id');
      streams[this.sid] = this;
      send(client, up, { t: 'sub', cid, sid: this.sid, role: this.role, id: this.id });
    }
    close() {
      delete streams[this.sid];
      send(client, up, { t: 'unsub', cid, sid: this.sid });
    }
  };

  window.fetch = (url, opts = {}) => new Promise((resolve) => {
    const rid = ++seq;
    const done = (r) => resolve({ ok: !r.error, status: r.error ? 400 : 200, json: async () => r });
    pending[rid] = done;
    setTimeout(() => { if (pending[rid]) { delete pending[rid]; done({ error: '連線逾時，請再按一次' }); } }, 8000);
    const headers = opts.headers || {};
    send(client, up, {
      t: 'api', cid, rid,
      path: new URL(url, location.href).pathname,
      body: opts.body ? JSON.parse(opts.body) : {},
      key: headers['x-host-key'] || '',
    });
  });
})();
