// Search for the quick-prompt box, done right here so every keystroke is instant.

export function score(name, q) {
  const n = name.toLowerCase(), s = q.toLowerCase().trim();
  if (!s) return 0;
  if (n === s) return 100;
  if (n.startsWith(s)) return 80;
  if (n.split(/[\s\-_.]+/).some((w) => w.startsWith(s))) return 60;
  if (n.includes(s)) return 40;
  const parts = s.split(/\s+/);
  if (parts.length > 1 && parts.every((p) => n.includes(p))) return 30;
  // initials: "vsc" -> Visual Studio Code
  const initials = n.split(/[\s\-_.]+/).map((w) => w[0]).join('');
  return s.length > 1 && initials.startsWith(s) ? 50 : 0;
}

// Tiny calculator: + - * / % ^ and brackets, nothing else.
export function calc(raw) {
  const src = raw.replace(/^=/, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/\s+/g, '');
  if (!/^[\d.+\-*/%^()]+$/.test(src) || !/\d/.test(src) || !/[+\-*/%^]/.test(src.replace(/^-/, ''))) return null;
  let i = 0;
  const peek = () => src[i];
  const num = () => {
    if (peek() === '(') { i++; const v = add(); if (src[i++] !== ')') throw 0; return v; }
    if (peek() === '-') { i++; return -num(); }
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(src.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const pow = () => { const b = num(); if (peek() === '^') { i++; return b ** pow(); } return b; };
  const mul = () => { let v = pow(); while ('*/%'.includes(peek()) && peek()) { const o = src[i++]; const r = pow(); v = o === '*' ? v * r : o === '/' ? v / r : v % r; } return v; };
  const add = () => { let v = mul(); while ((peek() === '+' || peek() === '-')) { const o = src[i++]; const r = mul(); v = o === '+' ? v + r : v - r; } return v; };
  try {
    const v = add();
    if (i !== src.length || !Number.isFinite(v)) return null;
    return String(Math.round(v * 1e10) / 1e10);
  } catch { return null; }
}

const LOOKS_URL = /^(https?:\/\/)?(localhost|[\w-]+(\.[\w-]+)+|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/\S*)?$/i;

function projectIn(text, projects) {
  const m = /(^|\s)@([\w.\-]+)/.exec(text);
  if (!m) return null;
  const n = m[2].toLowerCase();
  return projects.find((p) => p.name.toLowerCase() === n) || projects.find((p) => p.name.toLowerCase().includes(n)) || null;
}
const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

export function search(raw, data) {
  if (!data) return [];
  const q = raw.trim();
  const h = data.history || {};
  const all = [...data.apps, ...data.views, ...data.threads, ...data.actions];
  let hits;
  if (!q) {
    hits = all.filter((x) => h[x.key]).sort((a, b) => h[b.key].at - h[a.key].at).slice(0, 6);
  } else {
    const now = Date.now();
    hits = [];
    for (const x of all) {
      let s = score(x.title, q);
      if (!s && x.words) s = score(x.words, q) * 0.6;
      if (!s) continue;
      const used = h[x.key];
      if (used) s += Math.min(used.n, 10) * 3 + (now - used.at < 7 * 864e5 ? 5 : 0);
      if (x.kind === 'thread') s -= 8;
      hits.push({ x, s });
    }
    hits = hits.sort((a, b) => b.s - a.s).slice(0, 8).map((y) => y.x);
    // Spotlight-style: the top hit first, then each kind kept together.
    const kindOf = (x) => (x.kind === 'browser' ? 'view' : x.kind);
    const order = [];
    for (const x of hits.slice(1)) if (!order.includes(kindOf(x))) order.push(kindOf(x));
    hits = [hits[0], ...order.flatMap((k) => hits.slice(1).filter((x) => kindOf(x) === k))].filter(Boolean);
  }
  const out = [];
  const c = q ? calc(q) : null;
  if (c != null) out.push({ key: 'calc', kind: 'calc', title: c, sub: q.replace(/^=/, '') + ' =', icon: 'hash', value: c });
  if (q && LOOKS_URL.test(q) && !/\s/.test(q)) {
    const u = /^https?:\/\//i.test(q) ? q : 'https://' + q;
    out.push({ key: 'url', kind: 'url', title: u.replace(/^https:\/\//, ''), sub: 'Open in your browser', icon: 'globe', url: u });
    out.push({ key: 'url-ike', kind: 'url', title: u.replace(/^https:\/\//, ''), sub: 'Open in Hearth Browser', icon: 'globe', url: u, ike: true });
  }
  out.push(...hits);
  if (q) {
    const project = projectIn(q, data.projects || []);
    const text = project ? q.replace(/(^|\s)@[\w.\-]+/, ' ').trim() : q;
    const cwd = project?.path || data.defaultCwd;
    out.push({ key: 'ask', kind: 'ask', title: 'Ask Claude', sub: `"${text}"`, icon: 'sparkle', group: 'Claude', kb: 'Ctrl ↵' });
    out.push({ key: 'delegate', kind: 'delegate', title: 'Delegate to Code', sub: cwd ? `New thread in ${base(cwd)}${project ? '' : ' · type @project to change'}` : 'Add a project first', icon: 'code', group: 'Claude', kb: 'Alt ↵', cwd });
    const last = data.threads.find((t) => !t.busy);
    if (last) out.push({ key: 'send:' + last.id, kind: 'send', title: 'Send to ' + last.title, sub: 'Thread · ' + base(last.cwd), icon: 'send', group: 'Claude', id: last.id });
    out.push({ key: 'web', kind: 'web', title: `Search the web for "${q}"`, sub: 'DuckDuckGo', icon: 'search', group: 'Web' });
  }
  return out;
}
