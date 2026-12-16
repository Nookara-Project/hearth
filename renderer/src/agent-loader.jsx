// The small loader on the "Working" line: Hearth's shape-building loader, but the outline
// turns into what the agent is doing (a pencil while it writes, a page while it reads, a set square while it designs,
// a terminal for commands, a magnifier while it searches...). Between tools it keeps
// rebuilding itself like the big loader. Every shape is resampled to the same number of
// points, so CSS can morph one path into the next.
import { useEffect, useId, useState } from 'react';

const N = 28;
// Every corner stays a point; the rest of the N points are shared out along the edges by length.
function resample(pts) {
  const segs = pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return [p, q, Math.hypot(q[0] - p[0], q[1] - p[1])]; });
  const total = segs.reduce((x, sg) => x + sg[2], 0);
  const extra = N - segs.length;
  const raw = segs.map((sg) => (sg[2] / total) * extra);
  const cnt = raw.map(Math.floor);
  let left = extra - cnt.reduce((x, c) => x + c, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((x, y) => y[0] - x[0]).slice(0, left).forEach(([, i]) => { cnt[i]++; });
  const out = [];
  segs.forEach(([p, q], i) => {
    for (let k = 0; k <= cnt[i]; k++) { const t = k / (cnt[i] + 1); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  });
  return 'M' + out.map(([x, y]) => x.toFixed(2) + ' ' + y.toFixed(2)).join(' L') + ' Z';
}
const circle = (cx, cy, r, from = 0, n = 16) => Array.from({ length: n }, (_, i) => { const a = from + (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });

const SHAPES = {
  square: resample([[4, 4], [20, 4], [20, 20], [4, 20]]),
  octagon: resample([[9, 3], [15, 3], [21, 9], [21, 15], [15, 21], [9, 21], [3, 15], [3, 9]]),
  diamond: resample([[12, 2], [22, 12], [12, 22], [2, 12]]),
  bracket: resample([[9, 3], [14, 3], [14, 5.5], [7.5, 5.5], [7.5, 18.5], [14, 18.5], [14, 21], [9, 21], [5, 21], [5, 3]]),
  pencil: resample([[3, 21], [4, 16], [15, 5], [17, 3], [21, 7], [19, 9], [8, 20]]),
  page: resample([[5, 3], [14, 3], [19, 8], [19, 21], [5, 21]]),
  terminal: resample([[3, 5], [21, 5], [21, 19], [3, 19]]),
  search: resample([...circle(10, 10, 6.5, Math.PI / 4), [14.6, 14.6], [21, 21], [20, 22], [13.8, 15.6]]),
  globe: resample(circle(12, 12, 9)),
  agents: resample([[12, 2], [20.5, 7], [20.5, 17], [12, 22], [3.5, 17], [3.5, 7]]),
  list: resample([[5, 3], [19, 3], [19, 21], [5, 21]]),
  ruler: resample([[4, 2.5], [21.5, 20], [4, 20]]), // a set square, for mockups
};
const THINK = ['square', 'octagon', 'diamond', 'bracket'];

// What a tool's name says the agent is doing.
export function activityOf(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return null;
  if (/mockup/.test(n)) return { shape: 'ruler', label: 'Designing' };
  if (/session/.test(n)) return { shape: 'agents', label: 'Working with sessions' };
  if (/(write|edit|notebook|create_file|apply_patch|patch)/.test(n)) return { shape: 'pencil', label: 'Writing' };
  if (/(read|view_image|cat\b|open_file)/.test(n)) return { shape: 'page', label: 'Reading' };
  if (/(bash|powershell|shell|command|exec|terminal|run)/.test(n)) return { shape: 'terminal', label: 'Running a command' };
  if (/(grep|glob|search|find|list_dir|ls\b)/.test(n)) return { shape: 'search', label: 'Searching' };
  if (/(web|fetch|browser|navigate|screenshot|url)/.test(n)) return { shape: 'globe', label: 'Browsing' };
  if (/(task|agent|subagent|delegate)/.test(n)) return { shape: 'agents', label: 'Working with a subagent' };
  if (/(todo|checklist|plan)/.test(n)) return { shape: 'list', label: 'Planning' };
  return { shape: 'octagon', label: 'Working' };
}

export default function AgentLoader({ tool, size = 20 }) {
  const gid = 'al' + useId().replace(/[^a-z0-9]/gi, '');
  const act = activityOf(tool);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (act) return undefined;
    const t = setInterval(() => setTick((x) => x + 1), 900);
    return () => clearInterval(t);
  }, [act]);
  const shape = act ? act.shape : THINK[tick % THINK.length];
  return (
    <svg className={'al' + (act ? ' al-' + act.shape : ' al-think')} width={size} height={size} viewBox="-2 -2 28 28" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c9a7ff" /><stop offset=".5" stopColor="#7cc7ff" /><stop offset="1" stopColor="#ff9ec7" />
          <animateTransform attributeName="gradientTransform" type="rotate" values="0 .5 .5;360 .5 .5" dur="2.4s" repeatCount="indefinite" />
        </linearGradient>
      </defs>
      <path className="al-glow" style={{ d: `path("${SHAPES[shape]}")` }} stroke={`url(#${gid})`} />
      <path className="al-line" style={{ d: `path("${SHAPES[shape]}")` }} stroke={`url(#${gid})`} />
      {/* a little prompt inside the terminal, a line of text on the page */}
      <path className={'al-in' + (shape === 'terminal' ? ' on' : '')} d="M7 9.5L10 12L7 14.5M12 15h5" stroke="#fff" />
      <path className={'al-in' + (shape === 'page' ? ' on' : '')} d="M8 12h8M8 15.5h6" stroke="#fff" />
      <path className={'al-in' + (shape === 'ruler' ? ' on' : '')} d="M7.5 11.2L12.6 16.5H7.5Z" stroke="#fff" />
    </svg>
  );
}

// "Thinking" / "Writing" / ... in moving rainbow letters
export function ActivityText({ tool, fallback = 'Thinking' }) {
  const act = activityOf(tool);
  return <span className="al-text">{act ? act.label : fallback}...</span>;
}
