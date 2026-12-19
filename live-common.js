// 網頁版共用：透過公共 MQTT 即時訊息服務，讓手機和投影幕互傳資料（不需要自己的伺服器）
window.QP = (function () {
  const params = new URLSearchParams(location.search);
  const BROKER = params.get('broker') || 'wss://broker.emqx.io:8084/mqtt';
  const ROOM = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const rand = (n, abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') =>
    Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => abc[b % abc.length]).join('');
  const topicUp = (room) => `qp1/${room}/u`;
  const topicDown = (room, cid) => `qp1/${room}/d/${cid}`;
  const topicAll = (room) => `qp1/${room}/all`; // 投影幕廣播給所有手機（例如主持畫面重新整理後通知大家重新報到）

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
    const client = mqtt.connect(BROKER, { clientId: 'qp_' + rand(12), keepalive: 6, reconnectPeriod: 1000, connectTimeout: 8000, clean: true });
    client.on('connect', () => { status('on'); onConnect && onConnect(); });
    client.on('reconnect', () => status('wait'));
    client.on('offline', () => status('off'));
    client.on('error', () => status('off'));

    // 手機螢幕關掉或切到別的 App 再回來時，舊連線常常已經「假死」（看起來連著、其實收不到）。
    // 原本要等將近一分鐘才發現，期間畫面卡在舊題目。回到畫面就直接換一條新連線，馬上補上目前畫面。
    let hiddenAt = 0;
    let revived = 0;
    const revive = () => {
      if (Date.now() - revived < 1500) return;
      revived = Date.now();
      status('wait');
      client.end(true, () => client.reconnect());
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else { if (hiddenAt && Date.now() - hiddenAt > 1000) revive(); hiddenAt = 0; keepAwake(); }
    });
    window.addEventListener('pageshow', (e) => e.persisted && revive());
    window.addEventListener('online', revive);
    keepAwake();
    return client;
  }

  // 遊戲中盡量不讓螢幕自動變暗關閉（支援的瀏覽器才有作用）
  let wakeLock = null;
  function keepAwake() {
    if (!('wakeLock' in navigator) || (wakeLock && !wakeLock.released) || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then((l) => (wakeLock = l)).catch(() => {});
  }

  const send = (client, topic, obj) => client.publish(topic, JSON.stringify(obj), { qos: 1 });
  const parse = (buf) => { try { return JSON.parse(buf.toString()); } catch (e) { return null; } };

  return { params, BROKER, ROOM, rand, topicUp, topicDown, topicAll, connect, send, parse };
})();
