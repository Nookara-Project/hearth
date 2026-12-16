// Composer extras: the effort slider, the context meter (with its breakdown popup) and the
// slash command menu.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './icons.jsx';
import { useDismiss } from './usermenu.jsx';

// ---------- effort ----------
export const LEVELS = [
  ['low', 'Low', 'Quick answers, least thinking'],
  ['medium', 'Medium', 'Some thinking'],
  ['high', 'High', 'Thinks things through (the usual)'],
  ['xhigh', 'Extra high', 'Best for most coding work'],
  ['max', 'Max', 'Thinks as long as it needs'],
  ['ultracode', 'Ultracode', 'Max effort, and Claude Code can split big jobs across many agents. Uses a lot more of your plan.'],
];
export const EFFORT_PROVIDERS = new Set(['claude-code', 'anthropic', 'codex']);
export function effortLevels(provider) {
  return provider === 'claude-code' ? LEVELS : LEVELS.filter(([k]) => k !== 'ultracode');
}
export const effortLabel = (k) => LEVELS.find((l) => l[0] === k)?.[1] || 'High';

// Fixed star positions for the slider fill (left %, top %, size px, delay s).
const STARS = [[6, 30, 2, 0], [11, 68, 3, .8], [18, 42, 2, 1.6], [24, 76, 2, .4], [31, 24, 3, 1.1], [38, 58, 2, 2], [45, 36, 2, .6],
  [52, 72, 3, 1.4], [58, 28, 2, .2], [64, 52, 2, 1.8], [70, 74, 2, 1], [76, 34, 3, .5], [82, 62, 2, 1.7], [88, 26, 2, .9], [93, 70, 2, 1.3]];

// The composer shows a chip with the current effort; it opens a big slider to change it.
export function EffortSlider({ value, onChange, provider, disabled }) {
  const levels = effortLevels(provider);
  const track = useRef(null);
  const [drag, setDrag] = useState(null); // index while dragging
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, (v) => setOpen(!!v));
  if (!EFFORT_PROVIDERS.has(provider)) return null;
  let i = levels.findIndex((l) => l[0] === value);
  if (i < 0) i = levels.findIndex((l) => l[0] === (value === 'ultracode' ? 'max' : 'high'));
  const shown = drag ?? i;
  const n = levels.length - 1;
  const lvl = levels[shown];
  const ultra = lvl[0] === 'ultracode';
  const cur = levels[i];
  const at = (x) => {
    const r = track.current.getBoundingClientRect();
    return Math.max(0, Math.min(n, Math.round(((x - r.left) / r.width) * n)));
  };
  const down = (e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(at(e.clientX)); };
  const move = (e) => { if (drag != null) setDrag(at(e.clientX)); };
  const up = () => {
    if (drag == null) return;
    if (levels[drag][0] !== value) onChange(levels[drag][0]);
    setDrag(null);
  };
  const key = (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); onChange(levels[e.key === 'Home' ? 0 : n][0]); return; }
    if (!d) return;
    e.preventDefault();
    const j = Math.max(0, Math.min(n, i + d));
    if (j !== i) onChange(levels[j][0]);
  };
  // the thumb sits inside the track's ends, so the fill always reaches its middle
  const pct = (shown / n) * 100;
  const pos = `calc(${pct / 100} * (100% - var(--thumb)) + var(--thumb) / 2)`;
  return (
    <div className="effw" ref={ref}>
      <button type="button" className={'eff-chip' + (cur[0] === 'ultracode' ? ' ultra' : '') + (open ? ' on' : '')} disabled={disabled}
        onClick={() => setOpen(!open)} title={'Effort: ' + cur[1]} aria-haspopup="dialog" aria-expanded={open}>
        <Icon name="zap" size={13} /><span>{cur[1]}</span><Icon name="down" size={12} className={'chev' + (open ? ' up' : '')} />
      </button>
      {open && (
        <div className={'eff-pop pop-in' + (ultra ? ' ultra' : '')} role="dialog" aria-label="Effort">
          <div className="eff-head"><b>Effort</b><span className="eff-name">{ultra && <Icon name="sparkle" size={13} />}{lvl[1]}</span></div>
          <div className={'eff-big' + (drag != null ? ' dragging' : '')} ref={track} role="slider" tabIndex={0} autoFocus
            aria-label="Effort" aria-valuemin={0} aria-valuemax={n} aria-valuenow={shown} aria-valuetext={lvl[1]}
            onKeyDown={key} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
            <div className="eff-big-fill" style={{ width: pos }} />
            <div className="eff-stars" style={{ clipPath: `inset(0 calc(100% - ${pos}) 0 0)` }}>
              {STARS.map(([l, t, sz, d], k) => <i key={k} style={{ left: l + '%', top: t + '%', width: sz, height: sz, animationDelay: d + 's' }} />)}
            </div>
            <div className="eff-big-thumb" style={{ left: pos }} />
          </div>
          <div className="eff-ticks">
            {levels.map((l, k) => (
              <button key={l[0]} type="button" className={(k === shown ? 'on' : '') + (l[0] === 'ultracode' ? ' u' : '')} onClick={() => onChange(l[0])}>{l[0] === 'ultracode' ? 'Ultra' : l[0] === 'xhigh' ? 'X-High' : l[1]}</button>
            ))}
          </div>
          <p className="eff-desc">{lvl[2]}</p>
        </div>
      )}
    </div>
  );
}

// ---------- context ----------
export const fmtTok = (n) => (n == null ? '?' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n));
export const fmtCost = (c) => (c == null ? '' : c === 0 ? '$0' : c < 0.01 ? '<$0.01' : '$' + (c < 10 ? c.toFixed(2) : c.toFixed(1)));
const CAT_COLORS = ['var(--accent)', '#ff8a5b', '#33c9a6', '#f2b84b', '#7cc7ff', '#ff9ec7', '#adffaf', '#c9a7ff'];

function ctxPct(ctx) {
  if (!ctx) return null;
  if (typeof ctx.pct === 'number') return Math.max(0, Math.min(100, ctx.pct));
  if (ctx.max) return Math.max(0, Math.min(100, (ctx.used / ctx.max) * 100));
  return null;
}

export function ContextMeter({ thread, open, setOpen, onCompact }) {
  const ctx = thread.context;
  const ref = useDismiss(open, (v) => setOpen(!!v));
  const pct = ctxPct(ctx);
  const col = pct >= 85 ? 'var(--down)' : pct >= 65 ? 'var(--warn)' : 'var(--accent)';
  const used = (ctx?.cats || []).filter((c) => c.kind === 'used' && c.tokens > 0);
  const rest = (ctx?.cats || []).filter((c) => c.kind !== 'used' && c.tokens > 0);
  const total = ctx?.max || ctx?.used || 1;
  return (
    <div className="ctxm" ref={ref}>
      <button type="button" className={'ctxm-btn' + (open ? ' on' : '')} onClick={() => setOpen(!open)}
        title={ctx ? `Context: ${pct != null ? Math.round(pct) + '% used, ' : ''}${fmtTok(ctx.used)}${ctx.max ? ' of ' + fmtTok(ctx.max) : ''} tokens` : 'Context use shows after the first answer'}>
        <span className="ctxm-bar"><span style={{ width: (pct ?? (ctx ? 100 : 0)) + '%', background: pct == null && ctx ? 'var(--muted)' : col }} /></span>
        <span className="ctxm-n">{ctx ? (pct != null ? Math.round(pct) + '%' : fmtTok(ctx.used)) : ''}</span>
      </button>
      {open && (
        <div className="foot-pop ctx-pop pop-in">
          <div className="fp-h"><b>Context</b>{thread.cost != null && <span className="fp-plan">{fmtCost(thread.cost)} so far</span>}</div>
          {!ctx ? <div className="fp-empty">Shows up after the first answer in this thread.</div> : (
            <>
              <div className="cx-top"><span>{pct != null ? Math.round(pct) + '% used' : 'Used'}</span><span>{fmtTok(ctx.used)}{ctx.max ? ' / ' + fmtTok(ctx.max) : ''}</span></div>
              <div className="cx-bar">
                {used.length ? used.map((c, k) => <span key={c.name} style={{ width: (c.tokens / total) * 100 + '%', background: CAT_COLORS[k % CAT_COLORS.length] }} title={c.name} />)
                  : <span style={{ width: (pct ?? 100) + '%', background: col }} />}
              </div>
              {used.map((c, k) => (
                <div key={c.name} className="cx-row"><i style={{ background: CAT_COLORS[k % CAT_COLORS.length] }} /><span>{c.name}</span><b>{fmtTok(c.tokens)}</b><em>{((c.tokens / total) * 100).toFixed(1)}%</em></div>
              ))}
              {rest.map((c) => (
                <div key={c.name} className={'cx-row dim' + (c.kind === 'deferred' ? ' def' : '')}><i /><span>{c.name}</span><b>{fmtTok(c.tokens)}</b><em>{c.kind === 'deferred' ? '-' : ((c.tokens / total) * 100).toFixed(1) + '%'}</em></div>
              ))}
              {!ctx.max && <div className="fp-empty">This provider doesn't say how big its context is, so this is the size of the last request.</div>}
            </>
          )}
          {thread.tokens && <div className="cx-tok">This thread: {fmtTok(thread.tokens.input)} in · {fmtTok(thread.tokens.output)} out{thread.cost != null ? ' · ' + fmtCost(thread.cost) : ''}</div>}
          <button type="button" className="btn ghost small" disabled={thread.status === 'working' || thread.status === 'needs_you'} onClick={() => { setOpen(false); onCompact(); }}>
            <Icon name="minimize" size={12} />Compact now
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- slash commands ----------
export const HEARTH_COMMANDS = [
  { name: 'compact', hint: '[what to focus on]', description: 'Shrink the conversation into a summary to free up context' },
  { name: 'clear', description: 'Start a fresh thread with the same folder and settings' },
  { name: 'model', hint: '<model>', needsArg: true, description: 'Switch the model for this thread' },
  { name: 'effort', hint: 'low | medium | high | xhigh | max | ultracode', needsArg: true, description: 'Set how hard the model thinks' },
  { name: 'context', description: "Show what's filling the context" },
  { name: 'cost', description: 'Show what this thread has cost' },
];
const HEARTH_NAMES = new Set(HEARTH_COMMANDS.map((c) => c.name));
// Claude Code commands that only make sense in its terminal app
const SKIP = new Set(['exit', 'quit', 'login', 'logout', 'vim', 'terminal-setup', 'ide', 'theme', 'config', 'settings', 'resume', 'continue', 'doctor', 'status', 'statusline', 'keybindings', 'output-style', 'permissions', 'hooks', 'agents', 'mcp', 'plugin', 'plugins', 'bug', 'feedback', 'help', 'release-notes', 'upgrade', 'privacy-settings', 'rewind', 'export', 'copy', 'add-dir', 'install-github-app', 'install-slack-app', 'usage', 'fast', 'sandbox', 'remote-control', 'mobile', 'desktop', 'tasks', 'todos']);

export function useClaudeCommands() {
  const [list, setList] = useState([]);
  useEffect(() => {
    window.ike.claudeCommands?.().then((l) => setList(l || [])).catch(() => {});
    return window.ike.onCommands?.((l) => setList(l || []));
  }, []);
  return list;
}

// Parses "/name rest" at the very start of the message.
export function parseSlash(text) {
  const m = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { name: m[1].toLowerCase(), arg: (m[2] || '').trim() } : null;
}

export function useSlash({ text, setText, provider, ccCommands, run }) {
  const [sel, setSel] = useState(0);
  const [dismissed, setDismissed] = useState(null);
  const typing = /^\/[\w:.-]*$/.test(text); // still typing the command name
  const q = typing ? text.slice(1).toLowerCase() : '';
  const items = useMemo(() => {
    if (!typing) return [];
    const cc = provider === 'claude-code'
      ? ccCommands.filter((c) => !HEARTH_NAMES.has(c.name) && !SKIP.has(c.name)).map((c) => ({ ...c, cc: true }))
      : [];
    const all = [...HEARTH_COMMANDS, ...cc];
    const starts = all.filter((c) => c.name.startsWith(q));
    const has = all.filter((c) => !c.name.startsWith(q) && (c.name.includes(q) || (q.length > 2 && c.description?.toLowerCase().includes(q))));
    return [...starts, ...has].slice(0, 9);
  }, [typing, q, provider, ccCommands]);
  const open = items.length > 0 && dismissed !== text;
  useEffect(() => setSel(0), [q]);

  const pick = (c, run_ = true) => {
    const needs = c.needsArg || (c.cc && c.hint);
    if (!run_ || needs) { setText('/' + c.name + ' '); return; }
    run('/' + c.name);
  };
  const onKeyDown = (e) => {
    if (!open) return false;
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % items.length); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + items.length) % items.length); return true; }
    if (e.key === 'Tab') { e.preventDefault(); pick(items[sel], false); return true; }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pick(items[sel]); return true; }
    if (e.key === 'Escape') { e.preventDefault(); setDismissed(text); return true; }
    return false;
  };
  const menu = open ? (
    <div className="slash pop-in" role="listbox" aria-label="Commands">
      {items.map((c, k) => (
        <button key={(c.cc ? 'cc:' : '') + c.name} type="button" role="option" aria-selected={k === sel} className={'slash-row' + (k === sel ? ' on' : '')}
          onMouseEnter={() => setSel(k)} onMouseDown={(e) => { e.preventDefault(); pick(c); }}>
          <b>/{c.name}</b>{c.hint && <em>{c.hint}</em>}<span>{c.description}</span>{c.cc && <i>Claude Code</i>}
        </button>
      ))}
    </div>
  ) : null;
  return { open, onKeyDown, menu };
}
