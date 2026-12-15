// 投影幕與手機共用的小工具
const LETTERS = ['A', 'B', 'C', 'D'];
const AV_COLORS = ['#ff7eb6', '#8b7bff', '#ffb547', '#4cc9f0', '#3ddc97', '#f78c6b', '#c084fc', '#5eead4'];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function avatar(name, cls = '') {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) >>> 0;
  const ch = [...String(name)][0] || '?';
  return `<span class="av ${cls}" style="--av:${AV_COLORS[h % AV_COLORS.length]}">${esc(ch.toUpperCase())}</span>`;
}

function bokeh() {
  const box = document.createElement('div');
  box.className = 'bokeh';
  box.innerHTML = '<i></i><i></i><i></i><i></i>';
  document.body.prepend(box);
}
bokeh();
