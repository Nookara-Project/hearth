// Turns one hex colour into every accent variable the styles use.
export function effectiveAccent(s) {
  if (!s) return '#9d8ad1';
  return s.accentSource === 'nookara' && /^#[0-9a-f]{6}$/i.test(s.liveAccent || '') ? s.liveAccent : s.accent;
}

export function applyAccent(hex, root = document.documentElement) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return;
  const n = parseInt(m[1], 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const mix = (c) => Math.round(c + (255 - c) * 0.18);
  const set = (k, v) => root.style.setProperty(k, v);
  set('--accent', '#' + m[1]);
  set('--accent-rgb', `${r},${g},${b}`);
  set('--accent-dim', `rgba(${r},${g},${b},.14)`);
  set('--accent-glow', `rgba(${r},${g},${b},.35)`);
  const dk = (c) => Math.round(c * 0.58);
  set('--accent-text', `rgb(${dk(r)},${dk(g)},${dk(b)})`);
  set('--accent-hover', `rgb(${mix(r)},${mix(g)},${mix(b)})`);
  set('--on-accent', lum > 0.18 ? '#16141c' : '#ffffff');
}
