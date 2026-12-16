import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import ProviderIcon from '../provider-icons.jsx';
import StartScreen from './StartScreen.jsx';
import Checklist from './Checklist.jsx';
import { useAttachments, AttachButton, AttachChips, sizeText as attSize } from '../attach.jsx';
import { useMe, Avatar, UserMenuItems, useDismiss } from '../usermenu.jsx';
import Dropdown, { PERMS, permOptions } from '../dropdown.jsx';
import { EffortSlider, ContextMeter, useSlash, useClaudeCommands, parseSlash, HEARTH_COMMANDS, fmtCost, fmtTok, effortLevels } from '../composer-extras.jsx';
import AgentLoader, { ActivityText, activityOf } from '../agent-loader.jsx';
import { Mockup } from '../mockup.jsx';
import { ProjectBadge, ProjectDialog } from '../projects.jsx';

function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });
}
const baseName = (p) => (p || '').split(/[\\/]/).filter(Boolean).pop() || p;
// The folder the agent works in: the project, or a subfolder it moved to.
const workDir = (t) => (t?.work ? t.cwd.replace(/[\\/]+$/, '') + '\\' + t.work : t?.cwd);
const folderLabel = (t) => baseName(t?.cwd) + (t?.work ? ' / ' + t.work.replace(/\\/g, '/') : '');
const sizeText = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
// Pictures open big in one viewer, wherever they were clicked.
const viewImage = (file) => window.dispatchEvent(new CustomEvent('hearth:view', { detail: file }));
const previews = new Map();
const preview = (file) => { if (!previews.has(file)) previews.set(file, window.ike.filePreview(file).catch(() => ({ error: true }))); return previews.get(file); };

// +12 -3, in green and red.
// 83000 -> "1 m 23 s", 4200 -> "4 s", 3725000 -> "1 h 2 m"
function ranFor(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' m ' + (s % 60) + ' s';
  return Math.floor(m / 60) + ' h ' + (m % 60) + ' m';
}
function DiffCount({ d }) {
  if (!d || (!d.add && !d.del)) return null;
  return <span className="dcount" title={`${d.add} lines added, ${d.del} removed`}>{d.add > 0 && <span className="a">+{d.add}</span>}{d.del > 0 && <span className="d">-{d.del}</span>}</span>;
}
const dotFor = (s) => ({ working: 'accent', needs_you: 'warn', error: 'down' }[s] || '');

// Streamed text fades in like ai.nookara.cc: each newly arrived chunk gets its
// own short opacity + blur-to-clear animation (class "nt"), and the wrapper goes
// away again once the chunk has settled. Only the text that just arrived is ever
// wrapped, so old messages are never touched and selection works once it settles.
const FADE_MS = 700; // longest a chunk's words take to settle (stagger up to ~300 ms + 350 ms each)
// New text fades in word by word (opacity only: cheap to draw). A big chunk that lands at once
// (a whole paragraph) fades as one piece instead of hundreds of tiny animations.
function Letters({ text, id }) {
  if (text.length > 360) return <span className="nt" key={id}>{text}</span>;
  const parts = text.split(/(\s+)/);
  const step = Math.min(28, 300 / Math.max(1, parts.length / 2));
  let n = 0;
  return <span key={id}>{parts.map((w, i) => (!w || /^\s+$/.test(w) ? w
    : <span key={i} className="nl" style={{ animationDelay: `${Math.round(n++ * step)}ms` }}>{w}</span>))}</span>;
}
function useStreamFade(text, active) {
  const st = useRef({ len: text.length, batches: [] }); // text present at mount is never animated
  const [, tick] = useState(0);
  const F = st.current;
  const now = performance.now();
  if (active && text.length > F.len && !reduceMotion()) F.batches.push({ at: F.len, t: now, id: ++fadeSeq });
  F.len = text.length; // can shrink when markdown swallows a ** or a fence
  if (F.batches.length) F.batches = F.batches.filter((b) => now - b.t < FADE_MS && b.at < text.length);
  const live = F.batches.length > 0;
  useEffect(() => {
    if (!live) return undefined;
    const id = setTimeout(() => tick((n) => n + 1), FADE_MS + 40); // re-render to drop the wrappers
    return () => clearTimeout(id);
  }, [text, live]);
  return live ? F.batches : null;
}

// One run of plain text that starts at offset s of the raw message.
function T({ s, text, fade }) {
  if (!fade || !text) return text;
  const e = s + text.length;
  if (e <= fade[0].at) return text;
  const out = [];
  if (s < fade[0].at) out.push(text.slice(0, fade[0].at - s));
  fade.forEach((b, i) => {
    const from = Math.max(s, b.at), to = Math.min(e, i + 1 < fade.length ? fade[i + 1].at : Infinity);
    if (to > from) out.push(<Letters key={b.id} id={b.id} text={text.slice(from - s, to - s)} />);
  });
  return out;
}

// Small, safe markdown: code fences, tables, headings, lists, `inline code`, **bold**, [links](https://…) and bare
// https:// links. No HTML injection; links only ever open in the real browser (main.js window-open handler).
// Every piece keeps its offset in the raw text so the fade can find the new part.
function Inline({ text, s, fade }) {
  const out = [];
  let last = 0, k = 0;
  for (const m of text.matchAll(/`[^`]+`|\*\*[^*]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()`]+[^\s<>()`.,;:!?'"]/g)) {
    if (m.index > last) out.push(<T key={k++} s={s + last} text={text.slice(last, m.index)} fade={fade} />);
    const tok = m[0];
    if (tok.startsWith('[')) {
      const close = tok.indexOf('](');
      const href = tok.slice(close + 2, -1);
      out.push(<a key={k++} className="m-link" href={href} target="_blank" rel="noreferrer" title={href}><T s={s + m.index + 1} text={tok.slice(1, close)} fade={fade} /></a>);
    } else if (/^https?:/.test(tok)) out.push(<a key={k++} className="m-link" href={tok} target="_blank" rel="noreferrer"><T s={s + m.index} text={tok} fade={fade} /></a>);
    else if (tok.startsWith('`')) out.push(<code key={k++}><T s={s + m.index + 1} text={tok.slice(1, -1)} fade={fade} /></code>);
    else if (tok.length > 4) out.push(<b key={k++}><T s={s + m.index + 2} text={tok.slice(2, -2)} fade={fade} /></b>);
    else out.push(<T key={k++} s={s + m.index} text={tok} fade={fade} />);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(<T key={k++} s={s + last} text={text.slice(last)} fade={fade} />);
  return out;
}
// Splits a paragraph into lines (with their offsets) and groups them into tables, lists,
// headings and plain text. A table needs its |---| line, so while it streams in it shows as text.
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LIST = /^(\s*)([-*+]|\d+[.)])\s+/;
function cellsOf(line, at) {
  // cell text + offset, without the outer pipes; \| stays in the cell
  const out = [];
  let i = 0;
  const n = line.length;
  while (i < n && line[i] === ' ') i++;
  if (line[i] === '|') i++;
  let start = i;
  for (; i <= n; i++) {
    if (i === n || (line[i] === '|' && line[i - 1] !== '\\')) {
      const raw = line.slice(start, i);
      const lead = raw.length - raw.trimStart().length;
      if (i < n || raw.trim()) out.push({ t: raw.trim().replace(/\\\|/g, '|'), s: at + start + lead });
      start = i + 1;
    }
  }
  return out;
}
function Blocks({ text, s, fade }) {
  const lines = [];
  let off = 0;
  for (const l of text.split('\n')) { lines.push({ l, s: s + off }); off += l.length + 1; }
  const out = [];
  let buf = [];
  const flush = () => {
    if (!buf.length) return;
    const first = buf[0], body = buf.map((x) => x.l).join('\n');
    out.push(<p key={'p' + first.s}><Inline text={body} s={first.s} fade={fade} /></p>);
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const { l } = lines[i];
    if (l.trim().startsWith('|') && lines[i + 1] && TABLE_SEP.test(lines[i + 1].l)) {
      flush();
      const head = cellsOf(l, lines[i].s);
      const align = cellsOf(lines[i + 1].l, 0).map((c) => (c.t.endsWith(':') ? (c.t.startsWith(':') ? 'center' : 'right') : 'left'));
      const rows = [];
      let j = i + 2;
      for (; j < lines.length && lines[j].l.trim().startsWith('|'); j++) rows.push(cellsOf(lines[j].l, lines[j].s));
      out.push(
        <div className="m-table" key={'t' + lines[i].s}>
          <table>
            <thead><tr>{head.map((c, k) => <th key={k} style={{ textAlign: align[k] || 'left' }}><Inline text={c.t} s={c.s} fade={fade} /></th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, k) => <td key={k} style={{ textAlign: align[k] || 'left' }}>{r[k] ? <Inline text={r[k].t} s={r[k].s} fade={fade} /> : null}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      i = j - 1;
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) {
      flush();
      const Tag = 'h' + Math.min(6, h[1].length + 2);
      out.push(<Tag key={'h' + lines[i].s} className="m-h"><Inline text={h[2]} s={lines[i].s + h[1].length + 1} fade={fade} /></Tag>);
      continue;
    }
    if (LIST.test(l)) {
      flush();
      const ordered = /\d/.test(LIST.exec(l)[2]);
      const items = [];
      let j = i;
      for (; j < lines.length && LIST.test(lines[j].l); j++) {
        const m = LIST.exec(lines[j].l);
        items.push({ t: lines[j].l.slice(m[0].length), s: lines[j].s + m[0].length, deep: m[1].length >= 2 });
      }
      const L = ordered ? 'ol' : 'ul';
      out.push(<L key={'l' + lines[i].s} className="m-list">{items.map((it) => <li key={it.s} className={it.deep ? 'deep' : ''}><Inline text={it.t} s={it.s} fade={fade} /></li>)}</L>);
      i = j - 1;
      continue;
    }
    buf.push(lines[i]);
  }
  flush();
  return out;
}

function Markdown({ text, fade }) {
  const blocks = [];
  const re = /```[\w-]*\n?/g;
  let last = 0, code = false, m;
  while ((m = re.exec(text))) { blocks.push({ code, s: last, t: text.slice(last, m.index) }); last = m.index + m[0].length; code = !code; }
  blocks.push({ code, s: last, t: text.slice(last) });
  return (
    <div className="m-text">
      {blocks.map((b, i) => {
        if (b.code) return <pre key={i}><T s={b.s} text={b.t.replace(/\n$/, '')} fade={fade} /></pre>;
        const paras = [];
        let at = 0;
        for (const sep of [...b.t.matchAll(/\n{2,}/g), { index: b.t.length, 0: '' }]) {
          const part = b.t.slice(at, sep.index);
          if (part.trim()) paras.push(<Blocks key={i + '-' + at} text={part} s={b.s + at} fade={fade} />);
          at = sep.index + sep[0].length;
        }
        return paras;
      })}
    </div>
  );
}
// Finished messages are memoised, so a streaming chunk only re-renders the live one.
const StaticMarkdown = memo(Markdown);
function StreamMarkdown({ text, active }) {
  const fade = useStreamFade(text, active);
  return fade ? <Markdown text={text} fade={fade} /> : <StaticMarkdown text={text} />;
}

// live: the turn is still going. A step left "running" after it ended shows a grey dotted circle, not a spinner.
const ToolRow = memo(function ToolRow({ ev, enter, live = true }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false); // output is only built once it has been opened
  const icon = ev.status === 'running' ? (live ? <Icon name="loader" className="spin" size={14} /> : <span className="idle-dot" title="Didn't finish" />)
    : ev.status === 'error' ? <Icon name="x" size={14} style={{ color: 'var(--down)' }} />
      : <Icon name="check" size={14} style={{ color: 'var(--up)' }} />;
  const hasEdit = ev.input && typeof ev.input.old_string === 'string';
  return (
    <div className={'tool' + (enter ? ' enter' : '')}>
      <button className="tool-row" onClick={() => { setMounted(true); setOpen(!open); }} aria-expanded={open}>
        {icon}<b className={ev.status === 'running' && live ? 'run-text' : undefined}>{ev.name}</b><span className="s">{ev.summary}</span>
        {ev.images?.length > 0 && (
          <span className="thumbs">{ev.images.map((im) => (
            <img key={im.file} src={im.thumb} alt="" title="Click to see it big" onClick={(e) => { e.stopPropagation(); viewImage(im.file); }} />
          ))}</span>
        )}
        <DiffCount d={ev.diff} />
        <Icon name="right" size={13} className={'chev' + (open ? ' open' : '')} />
      </button>
      {mounted && (
        <div className={'collapse' + (open ? ' open' : '')} aria-hidden={!open}>
          <div>
            {ev.patch?.length ? (
              <div className="diff tool-out" style={{ padding: '6px 0' }}>
                {ev.patch.map((l, i) => <div key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l}</div>)}
              </div>
            ) : hasEdit ? (
              <div className="diff tool-out" style={{ padding: '6px 0' }}>
                {ev.input.old_string.split('\n').map((l, i) => <div key={'o' + i} className="del">- {l}</div>)}
                {ev.input.new_string.split('\n').map((l, i) => <div key={'n' + i} className="add">+ {l}</div>)}
              </div>
            ) : <pre className="tool-out">{ev.output || JSON.stringify(ev.input, null, 2)}</pre>}
          </div>
        </div>
      )}
    </div>
  );
});

// A run of tool calls folds into one line: what's happening now (or, once done, what was done),
// with "5 ran · 2 failed" at the end. Click it for every call.
const DONE_WORDS = { Writing: ['edited', 'file', 'files'], Reading: ['read', 'file', 'files'], 'Running a command': ['ran', 'command', 'commands'], Searching: ['searched', 'time', 'times'], Browsing: ['browsed', 'page', 'pages'], 'Working with a subagent': ['used', 'subagent', 'subagents'], 'Working with sessions': ['used', 'session tool', 'session tools'], Planning: ['planned', 'step', 'steps'], Designing: ['made', 'mockup', 'mockups'], Working: ['used', 'tool', 'tools'] };
function doneText(items) {
  const by = new Map();
  for (const ev of items) { const l = activityOf(ev.name)?.label || 'Working'; by.set(l, (by.get(l) || 0) + 1); }
  const parts = [...by].map(([l, n]) => { const w = DONE_WORDS[l] || DONE_WORDS.Working; return w[0] + ' ' + n + ' ' + (n === 1 ? w[1] : w[2]); });
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const ToolGroup = memo(function ToolGroup({ items, enter, live, fresh }) {
  const [open, setOpen] = useState(false);
  const running = live ? [...items].reverse().find((ev) => ev.status === 'running') : null;
  const failed = items.filter((ev) => ev.status === 'error').length;
  const stuck = !live && items.some((ev) => ev.status === 'running');
  const diff = items.reduce((d, ev) => (ev.diff ? { add: d.add + (ev.diff.add || 0), del: d.del + (ev.diff.del || 0) } : d), { add: 0, del: 0 });
  const thumbs = items.flatMap((ev) => ev.images || []).slice(0, 4);
  const now = running || null;
  const icon = now ? <Icon name="loader" className="spin" size={14} />
    : stuck ? <span className="idle-dot" title="Didn't finish" />
      : failed && failed === items.length ? <Icon name="x" size={14} style={{ color: 'var(--down)' }} />
        : <Icon name="check" size={14} style={{ color: 'var(--up)' }} />;
  return (
    <div className={'tools tg' + (enter ? ' enter' : '') + (open ? ' open' : '')}>
      <button className="tool-row tg-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        {icon}
        {now ? <><b className="run-text">{activityOf(now.name)?.label || now.name}</b><span className="s run-text">{now.summary}</span></>
          : <span className="tg-done">{doneText(items)}</span>}
        {thumbs.length > 0 && <span className="thumbs">{thumbs.map((im) => <img key={im.file} src={im.thumb} alt="" title="Click to see it big" onClick={(e) => { e.stopPropagation(); viewImage(im.file); }} />)}</span>}
        <DiffCount d={diff} />
        <span className="tg-count">{items.length} ran{failed > 0 && <> · <span className="tg-fail">{failed} failed</span></>}</span>
        <Icon name="right" size={13} className={'chev' + (open ? ' open' : '')} />
      </button>
      <div className={'collapse' + (open ? ' open' : '')} aria-hidden={!open}>
        <div>{open && items.map((ev, i) => <ToolRow key={ev.id} ev={ev} enter={i > 0 && fresh(ev.id)} live={live} />)}</div>
      </div>
    </div>
  );
});

// The agent asks you something: pick an option (or several) or type your own answer, per question.
const Question = memo(function Question({ ev, enter }) {
  const pending = ev.state === 'pending';
  const [picked, setPicked] = useState({});   // question -> [labels]
  const [typed, setTyped] = useState({});     // question -> text
  const [sending, setSending] = useState(false);
  const qs = ev.questions || [];
  const valueOf = (q) => (typed[q.question]?.trim() ? typed[q.question].trim() : (picked[q.question] || []).join(', '));
  const ready = qs.every((q) => valueOf(q));
  const pick = (q, label) => setPicked((p) => {
    const cur = p[q.question] || [];
    const next = q.multiSelect ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : (cur[0] === label ? [] : [label]);
    return { ...p, [q.question]: next };
  });
  const submit = async () => {
    if (!ready || sending) return;
    setSending(true);
    await window.ike.threads.answer(ev.id, Object.fromEntries(qs.map((q) => [q.question, valueOf(q)])));
  };
  return (
    <div className={'question' + (pending ? ' pending' : '') + (enter ? ' enter' : '')}>
      <div className="kicker"><Icon name="help" size={13} />{pending ? (qs.length > 1 ? qs.length + ' questions for you' : 'A question for you') : ev.state === 'answered' ? 'Answered' : 'Not answered'}</div>
      {qs.map((q) => (
        <div className="q-one" key={q.question}>
          <div className="q-head">{q.header && <span className="q-chip">{q.header}</span>}<b>{q.question}</b>{q.multiSelect && pending && <small>Pick any</small>}</div>
          {pending ? (
            <>
              <div className="q-opts">
                {q.options.map((o) => {
                  const on = (picked[q.question] || []).includes(o.label) && !typed[q.question]?.trim();
                  return (
                    <button key={o.label} className={'q-opt' + (on ? ' on' : '')} onClick={() => pick(q, o.label)} aria-pressed={on}>
                      <span className={'q-mark' + (q.multiSelect ? ' sq' : '')}>{on && <Icon name="check" size={11} />}</span>
                      <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}</span>
                    </button>
                  );
                })}
              </div>
              <input className="q-type" placeholder="Or type your own answer" value={typed[q.question] || ''}
                onChange={(e) => setTyped((t) => ({ ...t, [q.question]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }} />
            </>
          ) : <div className="q-answer">{ev.answers?.[q.question] || <i>No answer</i>}</div>}
        </div>
      ))}
      {pending && (
        <div className="q-actions">
          <button className="btn" disabled={!ready || sending} onClick={submit}>{sending ? 'Sending...' : 'Send answer' + (qs.length > 1 ? 's' : '')}</button>
          <button className="btn ghost" disabled={sending} onClick={() => window.ike.threads.answer(ev.id, null)}>Skip</button>
        </div>
      )}
    </div>
  );
});

// "Switched to Noki - Standard": a divider where the agent or model changed, with the handoff it got.
const Switch = memo(function Switch({ ev, enter }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={'m-switch' + (enter ? ' enter' : '')}>
      <div className="sw-line">
        <span className="sw-rule" />
        <span className="sw-label"><span>Switched to</span><ProviderIcon id={ev.provider} model={ev.model} size={14} /><b>{ev.label}</b>{ev.modelLabel && <><span className="sw-dash">-</span><b>{ev.modelLabel}</b></>}</span>
        {ev.handoff && <button className={'sw-btn' + (open ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open}>Handoff<Icon name="down" size={12} className={'chev' + (open ? ' up' : '')} /></button>}
        <span className="sw-rule" />
      </div>
      {ev.handoff && <div className={'collapse' + (open ? ' open' : '')} aria-hidden={!open}><div>{open && <pre className="sw-pre">{ev.handoff}</pre>}</div></div>}
    </div>
  );
});

const Approval = memo(function Approval({ ev, enter }) {
  const pending = ev.state === 'pending';
  const body = ev.input?.command || ev.input?.content || ev.input?.contents || ev.input?.new_string || ev.summary || JSON.stringify(ev.input, null, 2);
  return (
    <div className={'approval' + (pending ? ' pending' : '') + (enter ? ' enter' : '')}>
      <div className="kicker"><Icon name="shield" />{pending ? 'Needs your OK' : ev.state === 'allowed' ? 'Allowed' : 'Denied'} · {ev.tool}</div>
      {ev.summary && ev.summary !== body && <div style={{ fontFamily: 'var(--mono)', fontSize: 12.5, color: 'var(--muted)' }}>{ev.summary}</div>}
      <pre>{String(body).slice(0, 4000)}</pre>
      {pending && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => window.ike.threads.answer(ev.id, 'once')}>Allow once</button>
          <button className="btn ghost" onClick={() => window.ike.threads.answer(ev.id, 'always')}>Always in this thread</button>
          <button className="btn ghost" onClick={() => window.ike.threads.answer(ev.id, 'deny')}>Deny</button>
        </div>
      )}
    </div>
  );
});

// A file the agent handed over: pictures full width, anything else as a card.
// Files the user attached to a message: pictures as thumbnails (click for big), the rest as chips that open the file.
function UserFile({ f }) {
  const [p, setP] = useState(null);
  useEffect(() => { if (f.kind === 'image') preview(f.path).then(setP); }, [f.path, f.kind]);
  if (f.kind === 'image' && p?.url) return <button className="m-file-img" onClick={() => viewImage(f.path)} title={f.name}><img src={p.url} alt={f.name} /></button>;
  return <button className="m-file" onClick={() => window.ike.fileOpen(f.path)} title={'Open ' + f.name}><Icon name="file" size={14} /><span>{f.name}</span><small>{attSize(f.size || 0)}</small></button>;
}
function UserFiles({ files }) { return <div className="m-files">{files.map((f) => <UserFile key={f.path} f={f} />)}</div>; }

const Attachment = memo(function Attachment({ ev, enter }) {
  const [p, setP] = useState(null);
  useEffect(() => { if (ev.kind === 'image') preview(ev.path).then(setP); }, [ev.path, ev.kind]);
  return (
    <div className={'attach' + (enter ? ' enter' : '')}>
      {ev.kind === 'image' && (p?.url
        ? <button className="attach-img" onClick={() => viewImage(ev.path)} title="See it big"><img src={p.url} alt={ev.caption || ev.name} /></button>
        : <div className="attach-img empty">{p?.error ? 'This picture is gone or can\'t be read' : p?.tooBig ? 'Too big to show here' : <Icon name="loader" className="spin" size={16} />}</div>)}
      <div className="attach-bar">
        <Icon name={ev.kind === 'image' ? 'palette' : 'download'} size={14} />
        <span className="attach-name" title={ev.path}>{ev.name}</span>
        <span className="attach-size">{sizeText(ev.size || 0)}</span>
        <span style={{ flex: 1 }} />
        <button className="btn ghost small" onClick={() => window.ike.fileOpen(ev.path)}>Open</button>
        <button className="btn ghost small" onClick={() => window.ike.fileReveal(ev.path)}>Show in folder</button>
      </div>
      {ev.caption && <div className="attach-cap">{ev.caption}</div>}
    </div>
  );
});

// Group consecutive tool events into one box, like the mockup.
// Rows that were not there when the thread was opened slide in; old ones never re-animate.
function Events({ events, baseline, streaming, threadId }) {
  const out = [];
  let group = null;
  for (const ev of events) {
    // Checklist updates already show as the card above the composer.
    if (ev.t === 'tool' && ev.name === 'Checklist' && ev.status !== 'error') continue;
    // ...and questions as their own card
    if (ev.t === 'tool' && (ev.name === 'AskUserQuestion' || ev.name === 'ask_user')) continue;
    if (ev.t === 'tool') {
      if (!group) { group = []; out.push({ kind: 'tools', items: group, id: ev.id }); }
      group.push(ev);
      continue;
    }
    group = null;
    out.push({ kind: ev.t, ev, id: ev.id });
  }
  const fresh = (id) => !baseline.has(id);
  const last = events[events.length - 1];
  return out.map((g) => {
    if (g.kind === 'tools') return <ToolGroup key={g.id} items={g.items} enter={fresh(g.id)} live={streaming} fresh={fresh} />;
    const ev = g.ev;
    const cls = fresh(ev.id) ? ' enter' : '';
    if (ev.t === 'user') return <div className={'m-user' + cls + (ev.queued ? ' queued' : '')} key={ev.id}>{ev.text}{ev.files?.length ? <UserFiles files={ev.files} /> : null}{ev.queued && <span className="m-queued">Sends when this turn ends</span>}</div>;
    if (ev.t === 'text') return ev.text ? <div className={'m-wrap' + (cls ? ' enter-fade' : '')} key={ev.id}><StreamMarkdown text={ev.text} active={streaming && ev === last} /></div> : null;
    if (ev.t === 'approval') return <Approval key={ev.id} ev={ev} enter={!!cls} />;
    if (ev.t === 'question') return <Question key={ev.id} ev={ev} enter={!!cls} />;
    if (ev.t === 'switch') return <Switch key={ev.id} ev={ev} enter={!!cls} />;
    if (ev.t === 'attach') return <Attachment key={ev.id} ev={ev} enter={!!cls} />;
    if (ev.t === 'mockup') return <Mockup key={ev.id} ev={ev} threadId={threadId} enter={!!cls} />;
    if (ev.t === 'error') return (
      <div className={'m-error' + cls} key={ev.id}>{ev.text}
        {/Failed to authenticate|OAuth (session|token) (expired|has expired)|not logged in|Please run \/login|Invalid API key/i.test(ev.text || '') && /claude/i.test(ev.text || '') && (
          <div className="m-error-fix"><span>Claude Code's sign-in on this PC ran out.</span>
            <button className="btn small" onClick={() => window.ike.claudeLogin().catch((e) => alert(String(e.message || e)))}><Icon name="user" size={13} />Sign in to Claude Code</button></div>
        )}
      </div>
    );
    if (ev.t === 'note') return <div className={'m-note' + cls} key={ev.id}><Icon name="minimize" size={12} />{ev.text}</div>;
    if (ev.t === 'done') {
      const ms = ev.wall || ev.ms;
      const inp = ev.usage?.input ?? ev.usage?.input_tokens, out = ev.usage?.output ?? ev.usage?.output_tokens;
      const bits = [ms ? 'Ran for ' + ranFor(ms) : 'Done'];
      if (out) bits.push(fmtTok(out) + ' tokens');
      if (typeof ev.turnCost === 'number' && ev.turnCost > 0) bits.push(fmtCost(ev.turnCost));
      const tip = [inp ? fmtTok(inp) + ' tokens in' : '', out ? fmtTok(out) + ' tokens out' : ''].filter(Boolean).join(', ');
      return <div className={'m-done' + cls} key={ev.id} title={tip || undefined}><Icon name="check" size={12} />{bits.join(' · ')}</div>;
    }
    return null;
  });
}

function parseDiff(diff) {
  return diff.split('\n').map((l, i) => {
    const cls = l.startsWith('diff --git') ? 'file' : l.startsWith('@@') ? 'hunk'
      : l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : '';
    if (l.startsWith('index ') || l.startsWith('+++') || l.startsWith('---')) return null;
    return <div key={i} className={cls}>{cls === 'file' ? l.replace(/^diff --git a\/(.*) b\/.*$/, '$1') : l || ' '}</div>;
  });
}

function RightPane({ thread, git, refreshKey, mode, onHas, onClose, tabReq }) {
  const [tab, setTab] = useState('diff');
  const [tree, setTree] = useState([]);
  const cwd = workDir(thread);
  useEffect(() => { if (tabReq?.tab) setTab(tabReq.tab); }, [tabReq]);
  useEffect(() => {
    if (cwd && tab === 'files') window.ike.files(cwd).then(setTree);
  }, [cwd, tab, refreshKey]);
  const commands = (thread?.events || []).filter((e) => e.t === 'tool' && /bash|command/i.test(e.name));
  const modified = new Set((git?.status || []).map((s) => s.slice(3).replace(/\\/g, '/')));
  // Only show itself when there is something to look at, unless opened by hand.
  const has = !!cwd && (!!git?.diff || commands.length > 0);
  useEffect(() => { onHas(has); }, [has]);
  const visible = !(mode === 'closed' || (mode === 'auto' && !has));
  // Closing slides out first, then unmounts.
  const [rendered, setRendered] = useState(visible);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (visible) { setRendered(true); setLeaving(false); return undefined; }
    setLeaving(true);
    const id = setTimeout(() => { setRendered(false); setLeaving(false); }, 200);
    return () => clearTimeout(id);
  }, [visible]);
  if (!visible && !rendered) return null;
  return (
    <section className={'right' + (leaving ? ' leaving' : '')}>
      <div className="tabs">
        {[['diff', 'Diff'], ['files', 'Files'], ['cmds', 'Commands']].map(([id, l]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{l}</button>
        ))}
        <button className="pane-x" aria-label="Close panel" title="Close panel" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      <div className="pane" key={tab}>
        {!cwd && <div className="empty">No project picked</div>}
        {cwd && tab === 'diff' && (git?.diff
          ? <div className="diff">{parseDiff(git.diff)}</div>
          : <div className="empty">{git && !git.repo ? 'Not a git repo, so no diff' : 'No changes yet'}</div>)}
        {cwd && tab === 'files' && (
          <div className="tree">
            {tree.map((f) => (
              <div key={f.path} className={modified.has(f.path) ? 'mod' : ''} style={{ paddingLeft: 14 + f.depth * 14 }}>
                {f.path.split('/').pop()}{f.dir ? '/' : ''}{modified.has(f.path) ? '  M' : ''}
              </div>
            ))}
          </div>
        )}
        {cwd && tab === 'cmds' && (commands.length
          ? commands.map((c) => (
            <div key={c.id} style={{ borderBottom: '1px solid var(--line)' }}>
              <div style={{ padding: '8px 12px 2px', font: '12.5px var(--mono)', color: 'var(--ink)' }}>$ {c.summary}</div>
              <pre className="tool-out" style={{ paddingLeft: 12, background: 'none' }}>{c.output || (c.status === 'running' ? 'running...' : '')}</pre>
            </div>))
          : <div className="empty">No commands run in this thread yet</div>)}
      </div>
    </section>
  );
}

// Branch, uncommitted changes and sync state of the working folder's repo. Click: open the diff.
function GitBar({ git, onOpen }) {
  if (!git?.repo) return null;
  const tip = [git.root, git.last ? `Last commit ${git.last.hash}: ${git.last.subject}` : 'No commits yet'].join('\n');
  return (
    <button className="gitbar" onClick={onOpen} title={tip}>
      <Icon name="branch" size={13} /><span className="br">{git.branch === 'HEAD' ? 'detached' : git.branch || 'main'}</span>
      {git.changes > 0
        ? <span className="ch">{git.changes} {git.changes === 1 ? 'change' : 'changes'}<DiffCount d={{ add: git.add, del: git.del }} /></span>
        : <span className="ch clean">clean</span>}
      {git.ahead > 0 && <span className="ab" title={`${git.ahead} commits not pushed`}><Icon name="up" size={11} />{git.ahead}</span>}
      {git.behind > 0 && <span className="ab" title={`${git.behind} commits to pull`}><Icon name="down" size={11} />{git.behind}</span>}
    </button>
  );
}

// Full-size picture viewer (attachments, pictures the agent looked at).
function Viewer() {
  const [file, setFile] = useState(null);
  const [p, setP] = useState(null);
  useEffect(() => { const h = (e) => { setP(null); setFile(e.detail); preview(e.detail).then(setP); }; window.addEventListener('hearth:view', h); return () => window.removeEventListener('hearth:view', h); }, []);
  useEffect(() => {
    if (!file) return undefined;
    const k = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFile(null); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [file]);
  if (!file) return null;
  return (
    <div className="viewer" onClick={() => setFile(null)} role="dialog" aria-label="Picture">
      {p?.url ? <img src={p.url} alt="" onClick={(e) => e.stopPropagation()} /> : <Icon name="loader" className="spin" size={22} />}
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <span>{baseName(file)}</span>
        <button className="btn ghost small" onClick={() => window.ike.fileOpen(file)}>Open</button>
        <button className="btn ghost small" onClick={() => window.ike.fileReveal(file)}>Show in folder</button>
        <button className="iconbtn" aria-label="Close" onClick={() => setFile(null)}><Icon name="x" /></button>
      </div>
    </div>
  );
}

// Bottom of the thread list: who you are, and a ring for the Claude
// 5-hour window. The ring opens the usage details; the chevron opens a small menu.
const WINDOWS = [['five_hour', 'Current session', '5-hour window'], ['seven_day', 'This week', 'All models'], ['seven_day_opus', 'This week', 'Opus'], ['seven_day_sonnet', 'This week', 'Sonnet']];
function resetIn(t) {
  if (!t) return '';
  const ms = (t > 1e12 ? t : t * 1000) - Date.now();
  if (ms <= 0) return 'resets soon';
  const h = Math.floor(ms / 3600000), m = Math.round((ms % 3600000) / 60000);
  if (h >= 24) return 'resets ' + new Date(t > 1e12 ? t : t * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return 'resets in ' + (h ? h + ' h ' : '') + m + ' min';
}
function Ring({ pct, size = 20 }) {
  const r = (size - 4) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct ?? 0));
  const col = p >= 90 ? 'var(--down)' : p >= 70 ? 'var(--warn)' : 'var(--accent)';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="ring">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line-2)" strokeWidth="2.5" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={col} strokeWidth="2.5" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - p / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset .6s ease' }} />
    </svg>
  );
}
// What the thread has cost so far. Claude Code on a Claude plan and Codex on a ChatGPT plan aren't
// billed per token, so for those the figure is what the same work would cost at API prices.
function CostChip({ thread, onClick }) {
  const plan = thread.provider === 'claude-code' || thread.provider === 'codex';
  if (thread.cost == null && !thread.tokens) return null;
  const tok = thread.tokens ? fmtTok(thread.tokens.input + thread.tokens.output) + ' tokens' : '';
  const label = thread.provider === 'codex' || thread.cost == null ? tok : fmtCost(thread.cost);
  const tip = thread.provider === 'claude-code' ? 'About what this thread would cost at API prices. Claude Code runs on your Claude plan, so it is not billed per token.'
    : thread.provider === 'codex' ? 'Codex runs on your ChatGPT plan, so it is not billed per token.'
    : thread.provider === 'nkai' ? 'Runs on your own Ollama server: free.' : thread.provider === 'noki' ? 'Noki counts this against your Noki limits, not money.' : thread.cost == null ? "This provider doesn't report prices, so here's the token count." : 'What this thread has cost so far at list prices.';
  return <button type="button" className={'chip cost-chip' + (plan ? ' plan' : '')} title={tip + (tok ? ' ' + tok + ' so far.' : '')} onClick={onClick}><Icon name="coins" size={12} />{label}</button>;
}
function UsageRow({ title, sub, w }) {
  const p = Math.round(w.utilization * 100);
  const lvl = p >= 90 ? ' hot' : p >= 70 ? ' warm' : '';
  const r = resetIn(w.resetsAt);
  return (
    <div className={'ur' + lvl}>
      <div className="ur-top"><span className="ur-t">{title}</span><span className="ur-p">{p}<small>%</small></span></div>
      <div className="ur-bar"><div style={{ width: Math.max(p, 1) + '%' }} /></div>
      <div className="ur-sub"><span>{sub}</span><span>{r ? r.charAt(0).toUpperCase() + r.slice(1) : ''}</span></div>
    </div>
  );
}
function UsageSection({ icon, name, tag, children, link }) {
  return (
    <section className="us">
      <div className="us-h"><ProviderIcon id={icon} size={16} /><b>{name}</b>{tag && <span className="us-tag">{tag}</span>}
        {link && <button className="us-link" onClick={link.onClick} title={link.title}>{link.label}<Icon name="external" size={11} /></button>}</div>
      {children}
    </section>
  );
}
const codexWin = (w) => (!w.minutes ? ['Usage', ''] : w.minutes >= 1440 * 6 ? ['This week', 'All models'] : w.minutes >= 1440 ? [Math.round(w.minutes / 1440) + '-day window', ''] : ['Current session', Math.round(w.minutes / 60) + '-hour window']);
function SideFoot({ limits, openSettings }) {
  const me = useMe();
  const [open, setOpen] = useState(null); // 'usage' | 'menu'
  const ref = useDismiss(open, setOpen);
  const win = limits.claude?.windows || {};
  const cx = limits.codex?.signedIn ? limits.codex : null;
  const cxWin = cx?.windows || {};
  const nk = limits.noki?.pools ? limits.noki : null;
  const nkWin = nk?.pools?.find((p) => p.key === 'window' && p.limit > 0);
  const five = win.five_hour || (limits.claude?.rateLimitType === 'five_hour' ? limits.claude : null) || (!Object.keys(win).length ? cxWin.primary || (nkWin && { utilization: nkWin.used / nkWin.limit }) : null);
  const pct = five?.utilization != null ? Math.round(five.utilization * 100) : null;
  return (
    <div className="side-foot" ref={ref}>
      {open === 'usage' && (
        <div className="foot-pop usage-pop pop-in">
          <div className="us-title">Usage</div>
          <UsageSection icon="claude-code" name="Claude" link={{ label: 'claude.ai', title: 'Full usage on claude.ai', onClick: () => { setOpen(null); window.ike.openExternal('https://claude.ai/settings/usage'); } }}>
            {WINDOWS.map(([k, title, sub]) => (win[k]?.utilization != null ? <UsageRow key={k} title={title} sub={sub} w={win[k]} /> : null))}
            {!Object.keys(win).length && <div className="us-empty">Shows up after your first Claude Code turn.</div>}
          </UsageSection>
          {nk && (() => {
            const pools = (nk.pools || []).filter((p) => p.key !== 'premium' || (p.limit !== 0 && nk.tier !== 'free'));
            const unlimited = pools.length && pools.every((p) => p.limit < 0);
            return (
              <UsageSection icon="noki" name="Noki" tag={nk.tier === 'free' ? 'Free' : nk.tier === 'pro' ? 'Pro' : 'Staff'}
                link={nk.tier === 'free' ? { label: 'Get Pro', title: 'More Noki with Nookara Pro', onClick: () => { setOpen(null); window.ike.openExternal('https://nookara.cc/me#membership'); } } : null}>
                {unlimited ? <div className="us-empty us-ok"><Icon name="check" size={13} />No limits on your account</div>
                  : pools.map((p) => (p.limit < 0 ? <div className="ur-free" key={p.key}><span>{p.label}</span><b>No limit</b></div>
                    : <UsageRow key={p.key} title={p.label} sub={p.used + ' of ' + p.limit + ' units'} w={{ utilization: p.limit ? Math.min(1, p.used / p.limit) : 0, resetsAt: p.resets_at ? Date.parse(p.resets_at) : null }} />))}
              </UsageSection>
            );
          })()}
          {cx && (
            <UsageSection icon="codex" name="Codex">
              {['primary', 'secondary'].map((k) => {
                const w = cxWin[k];
                if (!w || w.utilization == null) return null;
                const [title, sub] = codexWin(w);
                return <UsageRow key={k} title={title} sub={sub} w={w} />;
              })}
              {!Object.keys(cxWin).length && <div className="us-empty">Shows up after your first Codex turn.</div>}
            </UsageSection>
          )}
        </div>
      )}
      {open === 'menu' && <div className="foot-pop menu pop-in"><UserMenuItems me={me} openSettings={openSettings} close={() => setOpen(null)} /></div>}
      <button className="foot-me" onClick={() => setOpen(open === 'menu' ? null : 'menu')} title="Account and settings">
        <Avatar me={me} />
        <span className={'foot-name' + (me.user ? '' : ' anon')}>{me.name}</span>
        <Icon name="down" size={13} className={'foot-chev' + (open === 'menu' ? ' up' : '')} />
      </button>
      <button className={'foot-ring' + (open === 'usage' ? ' on' : '')} onClick={() => { if (open !== 'usage') window.ike.refreshRateLimits?.().catch(() => {}); setOpen(open === 'usage' ? null : 'usage'); }} title={pct != null ? `5-hour window: ${pct}% used` : 'Usage'}>
        <Ring pct={pct} />
      </button>
    </div>
  );
}

// One session: header, chat, checklist and composer. Code shows up to four of these side by side.
function ThreadPane({ id, providers, detect, openSettings, pendingSend, split, focused, onFocus, onClose, onGone, onThreadMeta, onClear, onGit, onRefresh, setPane, paneShown, setTabReq }) {
  const [thread, setThread] = useState(null);
  const [text, setText] = useState('');
  const [git, setGit] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [ctxOpen, setCtxOpen] = useState(false);
  const msgsRef = useRef(null);
  const baseline = useRef(new Set()); // event ids already there when the session was opened: those never animate in

  useEffect(() => {
    setThread(null); setText('');
    let alive = true;
    window.ike.threads.open(id).then((t) => {
      if (!alive) return;
      baseline.current = new Set((t?.events || []).map((e) => e.id)); setThread(t);
      const p = pendingSend.current; // first message of a session made from the start screen
      if (p && p.id === id) { pendingSend.current = null; window.ike.threads.send(p.id, p.msg, p.items).catch((e) => console.error(e)); }
    }, () => onGone?.(id));
    const offE = window.ike.onThreadEvent(({ threadId, op, ev, id: eid, patch, chunk }) => {
      if (threadId !== id) return;
      setThread((t) => {
        if (!t || t.id !== threadId) return t;
        if (op === 'add') return { ...t, events: [...t.events, ev] };
        if (op === 'remove') return { ...t, events: t.events.filter((e) => e.id !== eid) };
        return { ...t, events: t.events.map((e) => (e.id !== eid ? e : op === 'append' ? { ...e, text: (e.text || '') + chunk } : { ...e, ...patch })) };
      });
      if (op !== 'append' && (ev?.t === 'tool' || patch?.status)) setRefreshKey((k) => k + 1);
    });
    const offM = window.ike.onThreadMeta((m) => { if (m.id === id) setThread((t) => (t ? { ...t, ...m } : t)); });
    return () => { alive = false; offE(); offM(); if (id.startsWith('r:')) window.ike.threads.close(id).catch(() => {}); };
  }, [id]);
  useEffect(() => { const el = msgsRef.current; if (el) el.scrollTop = el.scrollHeight; }, [thread?.events]);
  const dir = workDir(thread);
  useEffect(() => { setGit(null); }, [dir]);
  useEffect(() => { if (dir && !thread?.remote) window.ike.git(dir).then(setGit); }, [dir, refreshKey]);
  // the focused pane drives the diff / files panel
  useEffect(() => { if (focused) { onGit?.(git); onRefresh?.(refreshKey); } }, [focused, git, refreshKey]);
  useEffect(() => { if (focused && thread) onThreadMeta?.(thread); }, [focused, thread]);

  const att = useAttachments();
  const prov = thread && providers[thread.provider];
  const busy = thread && (thread.status === 'working' || thread.status === 'needs_you');
  const patch = async (p) => { try { const m = await window.ike.threads.update(thread.id, p); setThread((t) => ({ ...t, ...m })); } catch (e) { att.setErr(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } };
  // Hearth's own slash commands run here; anything else (like Claude Code's) goes to the agent as text.
  const runCommand = async (raw) => {
    const c = parseSlash(raw);
    if (!c || !thread || !HEARTH_COMMANDS.some((h) => h.name === c.name)) return false;
    setText('');
    const fail = (m) => { att.setErr(m); setText(raw); };
    if (c.name === 'compact') { if (busy) return fail('Wait for this turn to finish, then compact.') || true; window.ike.threads.compact(thread.id, c.arg); return true; }
    if (c.name === 'context' || c.name === 'cost') { setCtxOpen(true); return true; }
    if (c.name === 'clear') {
      const t = await window.ike.threads.create({ cwd: thread.cwd, provider: thread.provider, model: thread.model, perm: thread.perm, effort: thread.effort });
      onClear?.(t); return true;
    }
    if (busy) return fail('Wait for this turn to finish first.') || true;
    if (c.name === 'model') {
      const q = c.arg.toLowerCase();
      const m = q && (prov?.models || []).find((x) => x.id.toLowerCase() === q || x.label.toLowerCase() === q)
        || (q && (prov?.models || []).find((x) => x.id.toLowerCase().includes(q) || x.label.toLowerCase().includes(q)));
      if (!m) return fail(q ? `No ${prov?.label || ''} model matches "${c.arg}".` : 'Which model? Like /model ' + (prov?.models?.[1]?.label || 'sonnet')) || true;
      await patch({ model: m.id }); return true;
    }
    if (c.name === 'effort') {
      const lv = effortLevels(thread.provider).find(([k, l]) => k === c.arg.toLowerCase() || l.toLowerCase() === c.arg.toLowerCase());
      if (!lv) return fail('Effort is one of: ' + effortLevels(thread.provider).map((l) => l[0]).join(', ')) || true;
      await patch({ effort: lv[0] }); return true;
    }
    return false;
  };
  const sendNow = async () => {
    const msg = text.trim();
    if ((!msg && !att.files.length) || !thread) return; // while it works the message goes in mid-turn
    if (msg.startsWith('/') && !att.files.length && await runCommand(msg)) return;
    const items = att.toSend();
    setText('');
    try { await window.ike.threads.send(thread.id, msg, items); att.clear(); }
    catch (e) { att.setErr(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); if (msg) setText(msg); }
  };
  const ccCommands = useClaudeCommands();
  const sendRef = useRef(null);
  const slash = useSlash({ text, setText, provider: thread?.provider, ccCommands, run: (cmd) => sendRef.current?.(cmd) });
  sendRef.current = async (cmd) => { if (!(await runCommand(cmd))) { setText(''); window.ike.threads.send(thread.id, cmd, []).catch(() => setText(cmd)); } };
  const stopNow = () => { if (thread && busy) window.ike.threads.stop(thread.id); };
  // A mockup's hearth.send("...") puts its text in this session's message box, ready to send.
  useEffect(() => {
    const on = (e) => {
      if (e.detail?.threadId !== id || typeof e.detail.text !== 'string') return;
      setText(e.detail.text);
      onFocus?.();
      setTimeout(() => { const el = document.getElementById('ask-' + id); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 0);
    };
    window.addEventListener('hearth:draft', on);
    return () => window.removeEventListener('hearth:draft', on);
  }, [id]);
  // Esc stops the agent in the focused pane (unless a menu is open, where Esc closes the menu).
  useEffect(() => {
    if (!busy || !focused) return;
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); stopNow(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, focused, thread?.id]);

  // only providers that are set up (plus the one this session already uses); the rest are one click away in Settings
  const provOpts = Object.entries(providers).filter(([pid, p]) => p.ready !== false || pid === thread?.provider).map(([pid, p]) => {
    const d = detect[pid];
    return { value: pid, label: p.label, sub: d && !d.installed ? d.detail : p.how, icon: <ProviderIcon id={pid} size={15} /> };
  });
  const modelOpts = (prov?.models || []).map((m) => ({ value: m.id, label: m.label, sub: m.sub || undefined, disabled: !!m.locked, title: m.needsPro ? 'Needs Nookara Pro' : undefined, icon: <ProviderIcon id={thread.provider} model={m.id} size={15} /> }));
  if (thread?.model && prov && !modelOpts.some((o) => o.value === thread.model)) modelOpts.unshift({ value: thread.model, label: thread.model, icon: <ProviderIcon id={thread.provider} size={15} /> });

  if (!thread) return <section className={'tpane' + (focused ? ' focused' : '')} onMouseDown={onFocus}><div className="empty" style={{ margin: 'auto' }}><Icon name="loader" className="spin" size={16} /></div></section>;
  const askId = 'ask-' + thread.id;
  return (
    <section className={'tpane' + (focused ? ' focused' : '') + (split ? ' is-split' : '')} onMouseDown={onFocus} onFocusCapture={onFocus}>
      <div className="thead">
        <h1 title={thread.title}>{thread.title}</h1>
        <span className="chip folder-chip" title={workDir(thread)}><Icon name="folder" size={12} />{folderLabel(thread)}
          {thread.work && <button className="chip-x" aria-label="Back to the project folder" title={'Back to ' + thread.cwd} disabled={busy} onClick={() => window.ike.threads.setWork(thread.id, '.')}><Icon name="x" size={11} /></button>}
        </span>
        <GitBar git={git} onOpen={() => { setPane('open'); setTabReq({ tab: 'diff', at: Date.now() }); }} />
        <CostChip thread={thread} onClick={() => setCtxOpen(true)} />
        {busy && <button className="btn ghost small" onClick={stopNow}><Icon name="stop" size={13} />Stop</button>}
        {!split && <button className={'iconbtn' + (paneShown ? ' on' : '')} aria-label={paneShown ? 'Hide side panel' : 'Show side panel'} title={paneShown ? 'Hide diff / files panel' : 'Show diff / files panel'}
          onClick={() => setPane(paneShown ? 'closed' : 'open')}><Icon name="panel" /></button>}
        {split ? <button className="iconbtn" aria-label="Close this pane" title="Close this pane (the session stays in the list)" onClick={(e) => { e.stopPropagation(); onClose(); }}><Icon name="x" /></button>
          : <button className="iconbtn" aria-label="Delete session" title="Delete session" onClick={async () => {
            if (!confirm('Delete this session? Its files stay, only the chat goes.')) return;
            await window.ike.threads.remove(thread.id); onGone?.(thread.id);
          }}><Icon name="trash" /></button>}
      </div>
      <div className="msgs" ref={msgsRef}>
        <div className="msgs-in">
          {!thread.events.length && <div className="empty">Ask for anything in <code>{thread.cwd}</code></div>}
          <Events events={thread.events} baseline={baseline.current} streaming={thread.status === 'working'} threadId={thread.id} />
          {thread.status === 'working' && (() => {
            const run = [...thread.events].reverse().find((e) => e.t === 'tool' && e.status === 'running');
            return <div className="m-done m-working enter"><AgentLoader tool={run?.name} size={22} /><ActivityText tool={run?.name} /></div>;
          })()}
        </div>
      </div>
      <Checklist items={thread.checklist} hidden={!!thread.checklistHidden} live={thread.status === 'working' || thread.status === 'needs_you'} />
      <div className="composer">
        <div className="composer-in">
          <div className={'box' + (att.over ? ' drop-over' : '')} {...att.dropProps}>
            {slash.menu}
            <AttachChips att={att} />
            <label htmlFor={askId} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Message</label>
            <textarea id={askId} rows={2} value={text} placeholder={busy ? 'Working... you can type the next message' : 'Ask, or tell it what to build'}
              onChange={(e) => setText(e.target.value)} onPaste={att.onPaste}
              onKeyDown={(e) => { if (slash.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendNow(); } }} />
            <div className="box-bar">
              <AttachButton att={att} />
              <Dropdown compact up label="Provider" value={thread.provider} options={provOpts} disabled={busy} empty="Provider" footer={{ label: 'Add provider', onClick: () => openSettings('providers') }}
                onPick={(provider) => patch({ provider, model: (providers[provider]?.models.find((m) => !m.locked) || providers[provider]?.models[0])?.id || '' })} />
              <Dropdown compact up label="Model" value={thread.model} options={modelOpts} disabled={busy || !modelOpts.length} empty="Default model"
                onPick={(model) => patch({ model })} />
              <Dropdown compact up label="Permissions" value={thread.perm} options={permOptions()} disabled={busy}
                onPick={(perm) => patch({ perm })} />
              <EffortSlider value={thread.effort || 'high'} provider={thread.provider} disabled={busy} onChange={(effort) => patch({ effort })} />
              <span style={{ flex: 1 }} />
              <ContextMeter thread={thread} open={ctxOpen} setOpen={setCtxOpen} onCompact={() => window.ike.threads.compact(thread.id, '')} />
              {busy && !text.trim() && !att.files.length
                ? <button key="stop" className="btn small stop-btn swap" aria-label="Stop" title="Stop (Esc)" onClick={stopNow}><Icon name="stop" size={14} /></button>
                : <button key="send" className="btn small swap" aria-label="Send" onClick={sendNow} disabled={!text.trim() && !att.files.length}><Icon name="up" size={14} /></button>}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// Right-click menu for a session in the list.
function RowMenu({ menu, close, actions }) {
  const ref = useRef(null);
  useEffect(() => {
    const off = (e) => { if (!ref.current?.contains(e.target)) close(); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    window.addEventListener('mousedown', off, true); window.addEventListener('keydown', key, true); window.addEventListener('blur', close);
    return () => { window.removeEventListener('mousedown', off, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', close); };
  }, []);
  const x = Math.min(menu.x, window.innerWidth - 236), y = Math.min(menu.y, window.innerHeight - 260);
  const item = (icon, label, fn, cls = '', disabled = false) => (
    <button className={'cm-item ' + cls} disabled={disabled} onClick={() => { close(); fn(); }}><Icon name={icon} size={14} />{label}</button>
  );
  const t = menu.t;
  return (
    <div className="cm" ref={ref} style={{ left: x, top: y }} role="menu">
      {item('code', 'Open', () => actions.open(t.id))}
      {item('columns', menu.inSplit ? 'Already side by side' : 'Open side by side', () => actions.split(t.id), '', menu.inSplit || menu.full)}
      {!t.remote && item('pin', t.pinned ? 'Unpin' : 'Pin to the top', () => actions.pin(t, !t.pinned))}
      {!t.remote && t.kind === 'project' && item('palette', 'Edit project', () => actions.editProject(t))}
      {!t.remote && item('pencil', 'Rename', () => actions.rename(t))}
      {t.remote ? <div className="cm-note"><Icon name={t.remote.kind === 'cloud' ? 'cloud' : 'monitor'} size={13} />Runs on {t.remote.name}</div> : <>
      <div className="cm-sep" />
      {item(menu.tucked ? 'up' : 'down', menu.tucked ? 'Move back to Recent' : 'Move to Older', () => actions.tuck(t, !menu.tucked), '', menu.active)}
      {item('folder', 'Show folder', () => window.ike.fileReveal(t.cwd))}
      <div className="cm-sep" />
      {item('trash', 'Delete', () => actions.remove(t), 'danger')}</>}
    </div>
  );
}

// A project's threads: the sessions its coordinator started. Open one to read it or talk to it directly.
function ProjectSide({ project, kids, open, setOpen, paneProps }) {
  const cur = open && kids.some((k) => k.id === open) ? open : null;
  const busyN = kids.filter((k) => k.status === 'working' || k.status === 'needs_you').length;
  return (
    <aside className={'pj-side' + (cur ? ' wide' : '')} style={{ '--pc': project.color || 'var(--accent)' }}>
      {cur ? (
        <>
          <div className="pj-side-h"><button className="iconbtn" onClick={() => setOpen(null)} aria-label="Back to threads" title="Back to threads"><Icon name="left" size={14} /></button>
            <b>Thread</b><span className="n">{project.title}</span></div>
          <div className="pj-thread">
            <ThreadPane key={cur} id={cur} {...paneProps} split focused={false} onFocus={() => {}} onClose={() => setOpen(null)} onGone={() => setOpen(null)}
              onThreadMeta={() => {}} onClear={() => {}} onGit={() => {}} onRefresh={() => {}} paneShown={false} />
          </div>
        </>
      ) : (
        <>
          <div className="pj-side-h"><ProjectBadge t={project} size={20} /><b>Threads</b><span className="n">{kids.length}{busyN ? ` · ${busyN} working` : ''}</span></div>
          <div className="pj-side-list">
            {kids.map((k) => (
              <button key={k.id} className="trow in pj-trow" onClick={() => setOpen(k.id)}>
                <span className="t1"><span className={'dot ' + dotFor(k.status)} /><span>{k.title}</span></span>
                <span className="t2"><span>{k.status === 'working' ? 'working' : k.status === 'needs_you' ? 'needs you' : k.status === 'error' ? 'error' : 'done'}</span><span className="when">{ago(k.updatedAt)}</span></span>
              </button>
            ))}
            {!kids.length && <div className="pj-side-empty"><Icon name="users" size={22} /><p>No threads yet. Ask the coordinator for something bigger and it splits the work into threads here, running side by side.</p></div>}
          </div>
          {project.instructions?.trim() && <div className="pj-side-instr"><div className="sub-h">Instructions</div><p>{project.instructions.trim().slice(0, 400)}{project.instructions.length > 400 ? '...' : ''}</p></div>}
        </>
      )}
    </aside>
  );
}

const PANES_KEY = 'hearth.panes';
export default function Code({ settings, saveSettings, focusThread, draft, openSettings }) {
  const paneMode = settings.rightPane || 'auto'; // auto | open | closed
  const [paneHas, setPaneHas] = useState(false);
  const setPane = (m) => saveSettings({ rightPane: m });
  const [threads, setThreads] = useState([]);
  // the sessions on screen (1 to 4) and which one has focus
  const [panes, setPanes] = useState(() => { try { const p = JSON.parse(localStorage.getItem(PANES_KEY) || '[]'); return Array.isArray(p) ? p.filter((x) => typeof x === 'string').slice(0, 4) : []; } catch { return []; } });
  const [focus, setFocus] = useState(0);
  const sel = panes[Math.min(focus, panes.length - 1)] || null;
  const [focusedThread, setFocusedThread] = useState(null);
  const [providers, setProviders] = useState({});
  const [detect, setDetect] = useState({});
  const [limits, setLimits] = useState({});
  const [git, setGit] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [tabReq, setTabReq] = useState(null);
  const [startText, setStartText] = useState(''); // what's in the new session box right now, kept while you look at other sessions
  const [starting, setStarting] = useState(false); // start screen open: no session exists until the first message is sent
  const [menu, setMenu] = useState(null);         // right-click menu on a session
  const [renaming, setRenaming] = useState(null); // session id being renamed in the list
  const [dragOver, setDragOver] = useState(false);
  const [projDlg, setProjDlg] = useState(null);   // {} for a new project, or the project being edited
  const [pinOver, setPinOver] = useState(false);
  const [projThread, setProjThread] = useState(null); // the project thread opened in the side panel
  const sideOpen = settings.sessionsSide !== false;
  const pendingSend = useRef(null);
  // Sessions on your other devices and Cloud machines (needs remote control on)
  const [remote, setRemote] = useState({ up: false, devices: [] });
  const [devClosed, setDevClosed] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('hearth.devClosed') || '[]')); } catch { return new Set(); } });
  const toggleDev = (id) => setDevClosed((s0) => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); localStorage.setItem('hearth.devClosed', JSON.stringify([...n])); return n; });
  useEffect(() => {
    if (!settings.remoteControl) { setRemote({ up: false, devices: [] }); return undefined; }
    let alive = true, t = null;
    const load = () => { clearTimeout(t); t = setTimeout(() => window.ike.remoteSessions.list().then((r) => alive && setRemote(r)).catch(() => {}), 250); };
    load();
    const off = window.ike.onRemoteSessions(load);
    const iv = setInterval(load, 30000);
    return () => { alive = false; off(); clearInterval(iv); clearTimeout(t); };
  }, [settings.remoteControl]);

  useEffect(() => { localStorage.setItem(PANES_KEY, JSON.stringify(panes)); }, [panes]);
  useEffect(() => {
    window.ike.threads.list().then((l) => {
      setThreads(l);
      setPanes((p) => { const ok = p.filter((id) => id.startsWith('r:') || l.some((t) => t.id === id)); return ok.length ? ok : (l[0] ? [l[0].id] : []); });
    });
    window.ike.providers.list().then(setProviders);
    window.ike.providers.detect().then(setDetect);
    const refreshProv = () => { window.ike.providers.list().then(setProviders); window.ike.providers.detect().then(setDetect); };
    window.addEventListener('focus', refreshProv);
    window.ike.rateLimits().then(setLimits);
    const offM = window.ike.onThreadMeta((m) => {
      if (String(m.id).startsWith('r:')) {
        setRemote((r) => ({ ...r, devices: r.devices.map((d) => (d.id !== m.remote?.device ? d : { ...d, threads: [m, ...d.threads.filter((x) => x.id !== m.id)].sort((a, b) => b.updatedAt - a.updatedAt) })) }));
        return;
      }
      setThreads((l) => [m, ...l.filter((x) => x.id !== m.id)].sort((a, b) => b.updatedAt - a.updatedAt));
    });
    const offR = window.ike.onRateLimit(setLimits);
    const provTimer = setInterval(refreshProv, 15000);
    return () => { offM(); offR(); window.removeEventListener('focus', refreshProv); clearInterval(provTimer); };
  }, []);
  // Ctrl+B shows or hides the sessions list
  useEffect(() => {
    const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); saveSettings({ sessionsSide: !sideOpen }); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sideOpen]);

  // show a session in the focused pane (or focus it if it's already on screen)
  const show = (id) => {
    setStarting(false);
    setPanes((p) => {
      const at = p.indexOf(id);
      if (at >= 0) { setFocus(at); return p; }
      if (!p.length) { setFocus(0); return [id]; }
      const i = Math.min(focus, p.length - 1); const n = [...p]; n[i] = id; return n;
    });
  };
  // add a session as another pane, up to four
  const addSplit = (id, at) => {
    setStarting(false);
    setPanes((p) => {
      if (p.includes(id)) { setFocus(p.indexOf(id)); return p; }
      if (p.length >= 4) { const i = at ?? Math.min(focus, 3); const n = [...p]; n[i] = id; setFocus(i); return n; }
      const n = [...p, id]; setFocus(n.length - 1); return n;
    });
  };
  const closePane = (i) => setPanes((p) => { const n = p.filter((_, k) => k !== i); setFocus((f) => Math.max(0, Math.min(f >= i && f > 0 ? f - 1 : f, n.length - 1))); return n; });
  const gone = (id) => { setThreads((l) => l.filter((x) => x.id !== id)); setPanes((p) => p.filter((x) => x !== id)); setFocus(0); };

  useEffect(() => { if (focusThread?.id) show(focusThread.id); }, [focusThread]);
  useEffect(() => { if (draft?.at) { setStartText(draft.text || ''); setStarting(true); } }, [draft]);

  const newThread = () => setStarting(true);
  // Only now does the session get created: first message sent from the start screen.
  const startThread = async (fields, msg, items = []) => {
    const t = await window.ike.threads.create(fields);
    setThreads((l) => [t, ...l.filter((x) => x.id !== t.id)]);
    pendingSend.current = { id: t.id, msg, items };
    show(t.id);
  };

  const startRemote = async (device, args) => {
    const t = await window.ike.remoteSessions.start(device, args);
    setRemote((r) => ({ ...r, devices: r.devices.map((d) => (d.id !== device ? d : { ...d, threads: [t, ...d.threads.filter((x) => x.id !== t.id)] })) }));
    setStartText('');
    show(t.id);
  };
  const actions = {
    open: show,
    split: (id) => addSplit(id),
    rename: (t) => setRenaming(t.id),
    tuck: (t, on) => window.ike.threads.update(t.id, { tucked: on }),
    pin: (t, on) => window.ike.threads.update(t.id, { pinned: on }),
    editProject: (t) => setProjDlg(t),
    remove: async (t) => { if (!confirm(`Delete "${t.title}"? Its files stay, only the chat goes.`)) return; await window.ike.threads.remove(t.id); gone(t.id); },
  };

  // Active at the top, then recently finished, then older ones (and ones you tucked away) folded away.
  const olderDays = Math.max(1, Number(settings.threadsOlderDays) || 3);
  const cutoff = Date.now() - olderDays * 86400000;
  const isActive = (t) => t.status === 'working' || t.status === 'needs_you';
  // Child sessions (started by an agent in another session) sit under their parent like a thread.
  const byId = new Map(threads.map((t) => [t.id, t]));
  // Projects keep their threads in their own side panel, not in this list.
  const projectOf = (t) => { for (let p = t, i = 0; p && i < 6; i++) { if (p.kind === 'project') return p; p = p.parent ? byId.get(p.parent) : null; } return null; };
  const inProject = (t) => t.kind !== 'project' && !!projectOf(t);
  const kidsOf = new Map();
  for (const t of threads) if (t.parent && byId.has(t.parent) && t.parent !== t.id && !inProject(t)) kidsOf.set(t.parent, [...(kidsOf.get(t.parent) || []), t]);
  for (const k of kidsOf.values()) k.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const allRoots = threads.filter((t) => !(t.parent && byId.has(t.parent) && t.parent !== t.id) && !inProject(t));
  const pinned = allRoots.filter((t) => t.kind === 'project' || t.pinned).sort((a, b) => (b.kind === 'project') - (a.kind === 'project') || (a.createdAt || 0) - (b.createdAt || 0));
  const roots = allRoots.filter((t) => !(t.kind === 'project' || t.pinned));
  const projectKids = (p) => threads.filter((t) => t.id !== p.id && projectOf(t)?.id === p.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const treeActive = (t, d = 0) => isActive(t) || (d < 5 && (kidsOf.get(t.id) || []).some((k) => treeActive(k, d + 1)));
  const treeTime = (t, d = 0) => Math.max(t.updatedAt || 0, ...(d < 5 ? (kidsOf.get(t.id) || []).map((k) => treeTime(k, d + 1)) : []));
  const working = roots.filter((t) => treeActive(t));
  const recent = roots.filter((t) => !treeActive(t) && !t.tucked && treeTime(t) >= cutoff);
  const older = roots.filter((t) => !treeActive(t) && (t.tucked || treeTime(t) < cutoff));
  const [kidsClosed, setKidsClosed] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('hearth.kidsClosed') || '[]')); } catch { return new Set(); } });
  const toggleKids = (id) => setKidsClosed((s0) => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); localStorage.setItem('hearth.kidsClosed', JSON.stringify([...n])); return n; });
  const [olderOpen, setOlderOpen] = useState(() => localStorage.getItem('hearth.olderOpen') === '1');
  const toggleOlder = () => setOlderOpen((o) => { localStorage.setItem('hearth.olderOpen', o ? '0' : '1'); return !o; });

  const Row = (t, depth = 0) => {
    const kids = depth < 5 ? kidsOf.get(t.id) || [] : [];
    const closed = kidsClosed.has(t.id);
    return (
      <Fragment key={t.id}>
        {RowOne(t, depth, kids, closed)}
        {kids.length > 0 && !closed && <div className="tkids" style={{ '--depth': depth + 1 }}>{kids.map((k) => Row(k, depth + 1))}</div>}
      </Fragment>
    );
  };
  const RowOne = (t, depth, kids, closed) => renaming === t.id && !t.remote ? (
    <div key={t.id} className="trow in renaming">
      <input autoFocus defaultValue={t.title} aria-label="Session name" onFocus={(e) => e.target.select()}
        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = t.title; e.target.blur(); } }}
        onBlur={(e) => { const v = e.target.value.trim(); setRenaming(null); if (v && v !== t.title) window.ike.threads.update(t.id, { title: v }); }} />
    </div>
  ) : (
    <button key={t.id} className={'trow in' + (depth ? ' child' : '') + (t.id === sel && !starting ? ' on' : panes.includes(t.id) && !starting ? ' shown' : '')} onClick={() => show(t.id)}
      draggable onDragStart={(e) => { e.dataTransfer.setData('text/hearth-session', t.id); e.dataTransfer.effectAllowed = 'copy'; }}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t, tucked: !!t.tucked, active: isActive(t), inSplit: panes.includes(t.id), full: panes.length >= 4 && !panes.includes(t.id) && false }); }}
      title="Drag onto the chat to open it side by side. Right-click for more.">
      <span className="t1">{kids.length > 0 && (
          <span role="button" tabIndex={-1} className={'tkids-tog' + (closed ? '' : ' open')} title={closed ? `Show ${kids.length} child session${kids.length === 1 ? '' : 's'}` : 'Hide child sessions'}
            onClick={(e) => { e.stopPropagation(); toggleKids(t.id); }}><Icon name="right" size={11} /></span>)}
        {t.kind === 'project' ? <ProjectBadge t={t} size={18} /> : <span className={'dot ' + dotFor(t.status)} />}<span>{t.title}</span>
        {t.kind === 'project' && t.status !== 'idle' && <span className={'dot ' + dotFor(t.status)} />}
        {t.pinned && t.kind !== 'project' && <Icon name="pin" size={11} className="pin-ic" />}
        {kids.length > 0 && closed && <span className="tkids-n">{kids.length}</span>}</span>
      <span className={'t2' + (t.kind === 'project' ? ' pj' : '')}>{t.remote && <Icon name={t.remote.kind === 'cloud' ? 'cloud' : 'monitor'} size={11} className="loc-ic" />}
        {t.kind === 'project' ? <span>Project · {(() => { const n = projectKids(t).length; return n + ' thread' + (n === 1 ? '' : 's'); })()}</span> : <>
        <span title={workDir(t)}>{folderLabel(t)}</span><span>·</span><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ProviderIcon id={t.provider} size={12} />{providers[t.provider]?.label || t.provider}</span></>}
        <span className="when">{t.status === 'needs_you' ? 'needs you' : ago(t.updatedAt)}</span></span>
    </button>
  );

  const split = panes.length > 1;
  const paneShown = !split && !starting && (paneMode === 'open' || (paneMode === 'auto' && paneHas));
  const dropProps = {
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/hearth-session')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!dragOver) setDragOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); },
    onDrop: (e) => {
      const id = e.dataTransfer.getData('text/hearth-session'); setDragOver(false);
      if (!id) return; e.preventDefault();
      // dropped onto a pane when four are open: that pane gets replaced
      const el = e.target.closest?.('.tpane'); const at = el ? [...el.parentElement.children].indexOf(el) : undefined;
      addSplit(id, at >= 0 ? at : undefined);
    },
  };

  return (
    <>
      <aside className={'side sessions-side' + (sideOpen ? '' : ' closed')} aria-hidden={!sideOpen}>
        <div style={{ display: 'flex', gap: 8, padding: 12 }}>
          <button className={'btn new-session' + (starting ? ' on' : '')} style={{ flex: 1 }} onClick={() => { if (!starting) newThread(); }} aria-current={starting ? 'page' : undefined}><Icon name="plus" /><span>New session</span></button>
          <button className="iconbtn side-toggle" aria-label="Hide sessions" title="Hide sessions (Ctrl+B)" onClick={() => saveSettings({ sessionsSide: false })}><Icon name="sidebar" /></button>
        </div>
        <div className="side-scroll">
          <div className={'pin-zone' + (pinOver ? ' over' : '')}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('text/hearth-session')) { e.preventDefault(); e.dataTransfer.dropEffect = 'link'; if (!pinOver) setPinOver(true); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPinOver(false); }}
            onDrop={(e) => { const id = e.dataTransfer.getData('text/hearth-session'); setPinOver(false); if (id && !id.startsWith('r:')) { e.preventDefault(); e.stopPropagation(); window.ike.threads.update(id, { pinned: true }); } }}>
            <div className="sub-h side-h pin-h" style={{ padding: '6px 8px 6px 14px' }}><Icon name="pin" size={11} />Pinned{pinned.length > 0 && <span className="n">{pinned.length}</span>}
              <button className="iconbtn pin-new" title="New project" aria-label="New project" onClick={() => setProjDlg({})}><Icon name="plus" size={13} /></button></div>
            {pinned.map((t) => Row(t))}
            {!pinned.length && <div className="pin-empty">{pinOver ? 'Drop to pin it here' : 'Drag a session here to pin it, or make a project with +'}</div>}
          </div>
          {remote.devices.length > 0 && <div className="dev-h here"><Icon name="monitor" size={12} /><span>This device</span></div>}
          {working.length > 0 && <div className="kicker side-h" style={{ padding: '4px 14px 6px' }}><span className="live-dot" />Active<span className="n">{working.length}</span></div>}
          {working.map((t) => Row(t))}
          {recent.length > 0 && <div className="sub-h side-h" style={{ padding: '12px 14px 6px' }}>Recent<span className="n">{recent.length}</span></div>}
          {recent.map((t) => Row(t))}
          {older.length > 0 && (
            <button className={'sub-h side-h older-h' + (olderOpen ? ' open' : '')} onClick={toggleOlder} aria-expanded={olderOpen}
              title={`Sessions not touched for ${olderDays} days, and ones you moved here. Change the number in Settings › General.`}>
              <Icon name="right" size={12} className={'chev' + (olderOpen ? ' open' : '')} />Older<span className="n">{older.length}</span>
            </button>
          )}
          {older.length > 0 && <div className={'collapse' + (olderOpen ? ' open' : '')} aria-hidden={!olderOpen}><div>{olderOpen && older.map((t) => Row(t))}</div></div>}
          {!threads.length && <div className="empty">No sessions yet. Start one and pick a project folder.</div>}
          {remote.devices.map((d) => {
            const shut = devClosed.has(d.id);
            const list = [...d.threads].sort((a, b) => (isActive(b) - isActive(a)) || (b.updatedAt || 0) - (a.updatedAt || 0));
            return (
              <Fragment key={d.id}>
                <button className={'dev-h' + (shut ? '' : ' open')} onClick={() => toggleDev(d.id)} aria-expanded={!shut} title={d.online ? `Sessions on ${d.name}` : `${d.name} is offline`}>
                  <Icon name="right" size={11} className={'chev' + (shut ? '' : ' open')} />
                  <Icon name={d.kind === 'cloud' ? 'cloud' : 'monitor'} size={12} /><span className="nm">{d.name}</span>
                  {d.kind === 'cloud' && <span className="dv-cloud">Cloud</span>}
                  <span className={'dot ' + (d.online ? 'up' : '')} /><span className="n">{d.online ? list.length : 'offline'}</span>
                </button>
                {!shut && d.online && list.slice(0, 40).map((t) => Row(t))}
                {!shut && d.online && !list.length && <div className="pin-empty">{d.error || 'No sessions there yet.'}</div>}
              </Fragment>
            );
          })}
        </div>
        <SideFoot limits={limits} openSettings={openSettings} />
      </aside>

      <main className={'center' + (dragOver ? ' drag-over' : '')} {...dropProps}>
        {starting ? <StartScreen key={draft?.at || 0} openSettings={openSettings} settings={settings} saveSettings={saveSettings} providers={providers} devices={remote.devices} onSendRemote={startRemote} recentCwd={draft?.cwd || threads[0]?.cwd} initialText={startText} onText={setStartText} onSend={async (...a) => { await startThread(...a); setStartText(''); }} />
          : !panes.length ? <div className="empty" style={{ margin: 'auto' }}>Pick a session or start a new one.</div> : (
          <div className={'panes n' + panes.length}>
            {panes.map((id, i) => (
              <ThreadPane key={id} id={id} providers={providers} detect={detect} openSettings={openSettings} pendingSend={pendingSend}
                split={split} focused={i === Math.min(focus, panes.length - 1)} onFocus={() => setFocus(i)} onClose={() => closePane(i)} onGone={gone}
                onClear={(t) => { setThreads((l) => [t, ...l.filter((x) => x.id !== t.id)]); show(t.id); }}
                onThreadMeta={setFocusedThread} onGit={setGit} onRefresh={setRefreshKey}
                setPane={setPane} paneShown={paneShown} setTabReq={setTabReq} />
            ))}
          </div>
        )}
        {!sideOpen && <button className="side-reopen" aria-label="Show sessions" title="Show sessions (Ctrl+B)" onClick={() => saveSettings({ sessionsSide: true })}><Icon name="right" size={12} /></button>}
        {dragOver && <div className="drop-hint"><Icon name="columns" size={22} /><span>{panes.length >= 4 ? 'Drop on a pane to swap it' : 'Drop to open side by side'}</span></div>}
      </main>
      {focusedThread && focusedThread.id === sel && !starting && !split && focusedThread.kind === 'project' && (
        <ProjectSide project={focusedThread} kids={projectKids(focusedThread)} open={projThread} setOpen={setProjThread}
          paneProps={{ providers, detect, openSettings, pendingSend, setPane, setTabReq }} />)}
      {projDlg && <ProjectDialog initial={projDlg.id ? projDlg : null} settings={settings} saveSettings={saveSettings} onClose={() => setProjDlg(null)}
        onSave={async (v) => {
          if (projDlg.id) { await window.ike.threads.update(projDlg.id, v); return; }
          const t = await window.ike.threads.create({ ...v, kind: 'project', pinned: true });
          setThreads((l) => [t, ...l.filter((x) => x.id !== t.id)]); show(t.id);
        }} />}
      {focusedThread && focusedThread.id === sel && !starting && !split && focusedThread.kind !== 'project' && <RightPane thread={focusedThread} git={git} refreshKey={refreshKey} tabReq={tabReq} mode={paneMode} onHas={setPaneHas} onClose={() => setPane('closed')} />}
      {menu && <RowMenu menu={menu} close={() => setMenu(null)} actions={actions} />}
      <Viewer />
    </>
  );
}
