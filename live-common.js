// 網頁版共用：透過公共 MQTT 即時訊息服務，讓手機和投影幕互傳資料（不需要自己的伺服器）
window.QP = (function () {
  const params = new URLSearchParams(location.search);
  const BROKER = params.get('broker') || 'wss://broker.emqx.io:8084/mqtt';
  const ROOM = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const rand = (n, abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') =>
    Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => abc[b % abc.length]).join('');
  const topicUp = (room) => `qp1/${room}/u`;
  const topicDown = (room, cid) => `qp1/${room}/d/${cid}`;

  // 右下角的連線狀態
  let badge;
  function status(state) {
    if (!badge) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:50;padding:8px 16px;border-radius:99px;font:700 14px/1.2 system-ui,sans-serif;color:#fff;background:rgba(20,10,40,.85);border:1px solid rgba(255,255,255,.2);transition:opacity .3s;pointer-events:none';
      document.addEventListener('DOMContentLoaded', () => document.body.appendChild(badge));
      if (document.body) document.body.appendChild(badge);
    }
    badge.textContent = state === 'on' ? '🟢 已連線' : state === 'wait' ? '🟡 連線中…' : '🔴 連線中斷，重新連線中…';
    badge.style.opacity = state === 'on' ? '0' : '1';
  }

  function connect(onConnect) {
    status('wait');
    const client = mqtt.connect(BROKER, { clientId: 'qp_' + rand(12), keepalive: 30, reconnectPeriod: 2000, connectTimeout: 10000, clean: true });
    client.on('connect', () => { status('on'); onConnect && onConnect(); });
    client.on('reconnect', () => status('wait'));
    client.on('offline', () => status('off'));
    client.on('error', () => status('off'));
    return client;
  }

  const send = (client, topic, obj) => client.publish(topic, JSON.stringify(obj), { qos: 1 });
  const parse = (buf) => { try { return JSON.parse(buf.toString()); } catch (e) { return null; } };

  return { params, BROKER, ROOM, rand, topicUp, topicDown, connect, send, parse };
})();
