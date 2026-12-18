// 极简 DOM 工具
export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function pips(n: number, half: number, total = 4): string {
  let out = '';
  for (let i = 0; i < total; i++) out += `<i class="${i < n ? 'on' : i < half ? 'half' : ''}"></i>`;
  return `<span class="pips">${out}</span>`;
}

export function num(n: number): string {
  return String(Math.round(n));
}
