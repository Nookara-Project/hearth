import { memo, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import ProviderIcon from '../provider-icons.jsx';
import StartScreen from './StartScreen.jsx';
import Checklist from './Checklist.jsx';
import { useAttachments, AttachButton, AttachChips, sizeText as attSize } from '../attach.jsx';
import { useMe, Avatar, UserMenuItems, useDismiss } from '../usermenu.jsx';
import Dropdown, { PERMS, permOptions } from '../dropdown.jsx';
import { EffortSlider, ContextMeter, useSlash, useClaudeCommands, parseSlash, HEARTH_COMMANDS, fmtCost, fmtTok, effortLevels } from '../composer-extras.jsx';
import AgentLoader, { ActivityText } from '../agent-loader.jsx';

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
function DiffCount({ d }) {
  if (!d || (!d.add && !d.del)) return null;
  return <span className="dcount" title={`${d.add} lines added, ${d.del} removed`}>{d.add > 0 && <span className="a">+{d.add}</span>}{d.del > 0 && <span className="d">-{d.del}</span>}</span>;
}
const dotFor = (s) => ({ working: 'accent', needs_you: 'warn', error: 'down' }[s] || '');

// Streamed text fades in like ai.nookara.cc: each newly arrived chunk gets its
// own short opacity + blur-to-clear animation (class "nt"), and the wrapper goes
// away again once the chunk has settled. Only the text that just arrived is ever
// wrapped, so old messages are never touched and selection works once it settles.
const FADE_MS = 450;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
let fadeSeq = 0;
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
    if (to > from) out.push(<span className="nt" key={b.id}>{text.slice(from - s, to - s)}</span>);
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
function Events({ events, baseline, streaming }) {
  const out = [];
  let group = null;
  for (const ev of events) {
    // Checklist updates already show as the card above the composer.
    if (ev.t === 'tool' && ev.name === 'Checklist' && ev.status !== 'error') continue;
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
    if (g.kind === 'tools') return <div className={'tools' + (fresh(g.id) ? ' enter' : '')} key={g.id}>{g.items.map((ev, i) => <ToolRow key={ev.id} ev={ev} enter={i > 0 && fresh(ev.id)} live={streaming} />)}</div>;
    const ev = g.ev;
    const cls = fresh(ev.id) ? ' enter' : '';
    if (ev.t === 'user') return <div className={'m-user' + cls + (ev.queued ? ' queued' : '')} key={ev.id}>{ev.text}{ev.files?.length ? <UserFiles files={ev.files} /> : null}{ev.queued && <span className="m-queued">Sends when this turn ends</span>}</div>;
    if (ev.t === 'text') return ev.text ? <div className={'m-wrap' + (cls ? ' enter-fade' : '')} key={ev.id}><StreamMarkdown text={ev.text} active={streaming && ev === last} /></div> : null;
    if (ev.t === 'approval') return <Approval key={ev.id} ev={ev} enter={!!cls} />;
    if (ev.t === 'attach') return <Attachment key={ev.id} ev={ev} enter={!!cls} />;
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
      const bits = [];
      if (ev.ms) bits.push((ev.ms / 1000).toFixed(1) + ' s');
      const out = ev.usage?.output ?? ev.usage?.output_tokens;
      if (out) bits.push(fmtTok(out) + ' tokens out');
      if (typeof ev.turnCost === 'number' && ev.turnCost > 0) bits.push(fmtCost(ev.turnCost));
      return <div className={'m-done' + cls} key={ev.id}>Done{bits.length ? ' · ' + bits.join(' · ') : ''}</div>;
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
  return (
    <div className="fp-row">
      <div className="fp-l"><span>{title}<em>{sub}</em></span><b>{p}%</b></div>
      <div className="bar"><div style={{ width: p + '%', background: p >= 90 ? 'var(--down)' : undefined }} /></div>
      <div className="fp-r">{resetIn(w.resetsAt)}</div>
    </div>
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
        <div className="foot-pop pop-in">
          <div className="fp-h"><b>Claude</b><ProviderIcon id="claude-code" size={13} /></div>
          {WINDOWS.map(([k, title, sub]) => (win[k]?.utilization != null ? <UsageRow key={k} title={title} sub={sub} w={win[k]} /> : null))}
          {!Object.keys(win).length && <div className="fp-empty">Shows up after your first Claude Code turn.</div>}
          <button className="btn ghost small" onClick={() => { setOpen(null); window.ike.openExternal('https://claude.ai/settings/usage'); }}><Icon name="external" size={12} />Full usage on claude.ai</button>
          {nk && (
            <>
              <div className="fp-h fp-sep"><b>Noki</b><span className="fp-tier">{nk.tier === 'free' ? 'Free' : nk.tier === 'pro' ? 'Pro' : 'Staff'}</span><ProviderIcon id="noki" size={13} /></div>
              {(nk.pools || []).filter((p) => p.key !== 'premium' || (p.limit !== 0 && nk.tier !== 'free')).map((p) => (
                p.limit < 0 ? <div className="fp-row" key={p.key}><div className="fp-l"><span>{p.label}</span><b>No limit</b></div></div>
                  : <UsageRow key={p.key} title={p.label} sub={p.used + ' of ' + p.limit + ' units'} w={{ utilization: p.limit ? Math.min(1, p.used / p.limit) : 0, resetsAt: p.resets_at ? Date.parse(p.resets_at) : null }} />
              ))}
              {nk.tier === 'free' && <button className="btn ghost small" onClick={() => { setOpen(null); window.ike.openExternal('https://nookara.cc/me#membership'); }}><Icon name="sparkle" size={12} />Get more with Nookara Pro</button>}
            </>
          )}
          {cx && (
            <>
              <div className="fp-h fp-sep"><b>Codex</b><ProviderIcon id="codex" size={13} /></div>
              {['primary', 'secondary'].map((k) => {
                const w = cxWin[k];
                if (!w || w.utilization == null) return null;
                const [title, sub] = codexWin(w);
                return <UsageRow key={k} title={title} sub={sub} w={w} />;
              })}
              {!Object.keys(cxWin).length && <div className="fp-empty">Shows up after your first Codex turn.</div>}
            </>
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

export default function Code({ settings, saveSettings, focusThread, draft, openSettings }) {
  const paneMode = settings.rightPane || 'auto'; // auto | open | closed
  const [paneHas, setPaneHas] = useState(false);
  const paneShown = paneMode === 'open' || (paneMode === 'auto' && paneHas);
  const setPane = (m) => saveSettings({ rightPane: m });
  const [threads, setThreads] = useState([]);
  const [sel, setSel] = useState(null);
  const [thread, setThread] = useState(null);
  const [providers, setProviders] = useState({});
  const [detect, setDetect] = useState({});
  const [limits, setLimits] = useState({});
  const [text, setText] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [git, setGit] = useState(null);
  const [tabReq, setTabReq] = useState(null);
  const [starting, setStarting] = useState(false); // start screen open: no thread exists until the first message is sent
  const pendingSend = useRef(null);
  const selRef = useRef(null);
  const msgsRef = useRef(null);
  const baseline = useRef(new Set()); // event ids already there when the thread was opened: those never animate in
  selRef.current = sel;

  useEffect(() => {
    window.ike.threads.list().then((l) => { setThreads(l); if (l[0]) setSel((s) => s || l[0].id); });
    window.ike.providers.list().then(setProviders);
    window.ike.providers.detect().then(setDetect);
    window.ike.rateLimits().then(setLimits);
    const offE = window.ike.onThreadEvent(({ threadId, op, ev, id, patch, chunk }) => {
      if (threadId !== selRef.current) return;
      setThread((t) => {
        if (!t || t.id !== threadId) return t;
        if (op === 'add') return { ...t, events: [...t.events, ev] };
        if (op === 'remove') return { ...t, events: t.events.filter((e) => e.id !== id) };
        return {
          ...t,
          events: t.events.map((e) => (e.id !== id ? e : op === 'append' ? { ...e, text: (e.text || '') + chunk } : { ...e, ...patch })),
        };
      });
      if (op !== 'append' && (ev?.t === 'tool' || patch?.status)) setRefreshKey((k) => k + 1);
    });
    const offM = window.ike.onThreadMeta((m) => {
      setThreads((l) => [m, ...l.filter((x) => x.id !== m.id)].sort((a, b) => b.updatedAt - a.updatedAt));
      setThread((t) => (t && t.id === m.id ? { ...t, ...m } : t));
    });
    const offR = window.ike.onRateLimit(setLimits);
    return () => { offE(); offM(); offR(); };
  }, []);

  useEffect(() => { if (focusThread?.id) { setStarting(false); setSel(focusThread.id); } }, [focusThread]);
  useEffect(() => { if (draft?.at) { setStarting(true); setSel(null); } }, [draft]);
  useEffect(() => { if (sel) window.ike.threads.open(sel).then((t) => {
    baseline.current = new Set((t?.events || []).map((e) => e.id)); setThread(t);
    const p = pendingSend.current; // first message of a thread made from the start screen
    if (p && p.id === sel) { pendingSend.current = null; window.ike.threads.send(p.id, p.msg, p.items).catch((e) => console.error(e)); }
  }); else setThread(null); }, [sel]);
  useEffect(() => { const el = msgsRef.current; if (el) el.scrollTop = el.scrollHeight; }, [thread?.events]);
  const dir = workDir(thread);
  useEffect(() => { setGit(null); }, [dir]);
  useEffect(() => { if (dir && !starting) window.ike.git(dir).then(setGit); }, [dir, refreshKey, starting]);

  const newThread = () => { setStarting(true); setSel(null); };
  const pickThread = (id) => { setStarting(false); setSel(id); };
  // Only now does the thread get created: first message sent from the start screen.
  const startThread = async (fields, msg, items = []) => {
    const t = await window.ike.threads.create(fields);
    setThreads((l) => [t, ...l.filter((x) => x.id !== t.id)]);
    pendingSend.current = { id: t.id, msg, items };
    selRef.current = t.id;
    setStarting(false);
    setSel(t.id);
  };

  const att = useAttachments();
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
      setThreads((l) => [t, ...l.filter((x) => x.id !== t.id)]); pickThread(t.id); return true;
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

  const [ctxOpen, setCtxOpen] = useState(false);
  const ccCommands = useClaudeCommands();
  const slash = useSlash({ text, setText, provider: thread?.provider, ccCommands, run: (cmd) => sendRef.current?.(cmd) });
  const patch = async (p) => { const m = await window.ike.threads.update(thread.id, p); setThread((t) => ({ ...t, ...m })); };
  const busy = thread && (thread.status === 'working' || thread.status === 'needs_you');
  const sendRef = useRef(null);
  sendRef.current = async (cmd) => { if (!(await runCommand(cmd))) { setText(''); window.ike.threads.send(thread.id, cmd, []).catch(() => setText(cmd)); } };
  const stopNow = () => { if (thread && busy) window.ike.threads.stop(thread.id); };
  // Esc stops the agent (unless a menu is open, where Esc closes the menu).
  useEffect(() => {
    if (!busy) return;
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); stopNow(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, thread?.id]);
  // Active at the top, then recently finished, then older ones folded away.
  const olderDays = Math.max(1, Number(settings.threadsOlderDays) || 3);
  const cutoff = Date.now() - olderDays * 86400000;
  const working = threads.filter((t) => t.status === 'working' || t.status === 'needs_you');
  const recent = threads.filter((t) => !working.includes(t) && (t.updatedAt || 0) >= cutoff);
  const older = threads.filter((t) => !working.includes(t) && (t.updatedAt || 0) < cutoff);
  const [olderOpen, setOlderOpen] = useState(() => localStorage.getItem('hearth.olderOpen') === '1');
  const toggleOlder = () => setOlderOpen((o) => { localStorage.setItem('hearth.olderOpen', o ? '0' : '1'); return !o; });
  const prov = thread && providers[thread.provider];
  const provOpts = Object.entries(providers).map(([id, p]) => {
    const d = detect[id];
    return { value: id, label: p.label, sub: d && !d.installed ? d.detail : p.how, icon: <ProviderIcon id={id} size={15} /> };
  });
  const modelOpts = (prov?.models || []).map((m) => ({ value: m.id, label: m.label, sub: m.sub || undefined, disabled: !!m.locked, title: m.needsPro ? 'Needs Nookara Pro' : undefined, icon: <ProviderIcon id={thread.provider} model={m.id} size={15} /> }));
  if (thread?.model && prov && !modelOpts.some((o) => o.value === thread.model)) modelOpts.unshift({ value: thread.model, label: thread.model, icon: <ProviderIcon id={thread.provider} size={15} /> });
  const claudeLimit = limits.claude;

  const Row = (t) => (
    <button key={t.id} className={'trow in' + (t.id === sel ? ' on' : '')} onClick={() => pickThread(t.id)}>
      <span className="t1"><span className={'dot ' + dotFor(t.status)} /><span>{t.title}</span></span>
      <span className="t2"><span title={workDir(t)}>{folderLabel(t)}</span><span>·</span><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ProviderIcon id={t.provider} size={12} />{providers[t.provider]?.label || t.provider}</span>
        <span className="when">{t.status === 'needs_you' ? 'needs you' : ago(t.updatedAt)}</span></span>
    </button>
  );

  return (
    <>
      <aside className="side">
        <div style={{ display: 'flex', gap: 8, padding: 12 }}>
          <button className="btn new-session" style={{ flex: 1 }} onClick={newThread} disabled={starting}><Icon name="plus" /><span>New session</span></button>
        </div>
        <div className="side-scroll">
          {working.length > 0 && <div className="kicker side-h" style={{ padding: '4px 14px 6px' }}><span className="live-dot" />Active<span className="n">{working.length}</span></div>}
          {working.map(Row)}
          {recent.length > 0 && <div className="sub-h side-h" style={{ padding: '12px 14px 6px' }}>Recent<span className="n">{recent.length}</span></div>}
          {recent.map(Row)}
          {older.length > 0 && (
            <button className={'sub-h side-h older-h' + (olderOpen ? ' open' : '')} onClick={toggleOlder} aria-expanded={olderOpen}
              title={`Threads not touched for ${olderDays} days. Change the number in Settings › General.`}>
              <Icon name="right" size={12} className={'chev' + (olderOpen ? ' open' : '')} />Older than {olderDays} {olderDays === 1 ? 'day' : 'days'}<span className="n">{older.length}</span>
            </button>
          )}
          {older.length > 0 && <div className={'collapse' + (olderOpen ? ' open' : '')} aria-hidden={!olderOpen}><div>{olderOpen && older.map(Row)}</div></div>}
          {!threads.length && <div className="empty">No threads yet. Start one and pick a project folder.</div>}
        </div>
        <SideFoot limits={limits} openSettings={openSettings} />
      </aside>

      <main className="center">
        {starting ? <StartScreen key={draft?.at || 0} settings={settings} saveSettings={saveSettings} providers={providers} recentCwd={draft?.cwd || threads[0]?.cwd} initialText={draft?.text || ''} onSend={startThread} />
          : !thread ? <div className="empty" style={{ margin: 'auto' }}>Pick a thread or start a new one.</div> : (
          <>
            <div className="thead">
              <h1 title={thread.title}>{thread.title}</h1>
              <span className="chip folder-chip" title={workDir(thread)}><Icon name="folder" size={12} />{folderLabel(thread)}
                {thread.work && <button className="chip-x" aria-label="Back to the project folder" title={'Back to ' + thread.cwd} disabled={busy} onClick={() => window.ike.threads.setWork(thread.id, '.')}><Icon name="x" size={11} /></button>}
              </span>
              <GitBar git={git} onOpen={() => { setPane('open'); setTabReq({ tab: 'diff', at: Date.now() }); }} />
              <CostChip thread={thread} onClick={() => setCtxOpen(true)} />
              {busy && <button className="btn ghost small" onClick={() => window.ike.threads.stop(thread.id)}><Icon name="stop" size={13} />Stop</button>}
              <button className={'iconbtn' + (paneShown ? ' on' : '')} aria-label={paneShown ? 'Hide side panel' : 'Show side panel'} title={paneShown ? 'Hide diff / files panel' : 'Show diff / files panel'}
                onClick={() => setPane(paneShown ? 'closed' : 'open')}><Icon name="panel" /></button>
              <button className="iconbtn" aria-label="Delete thread" title="Delete thread" onClick={async () => {
                if (!confirm('Delete this thread? Its files stay, only the chat goes.')) return;
                await window.ike.threads.remove(thread.id);
                setThreads((l) => l.filter((x) => x.id !== thread.id));
                setSel(null);
              }}><Icon name="trash" /></button>
            </div>
            <div className="msgs" ref={msgsRef}>
              <div className="msgs-in">
                {!thread.events.length && <div className="empty">Ask for anything in <code>{thread.cwd}</code></div>}
                <Events events={thread.events} baseline={baseline.current} streaming={thread.status === 'working'} />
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
                  <label htmlFor="ask" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Message</label>
                  <textarea id="ask" rows={2} value={text} placeholder={busy ? 'Working... you can type the next message' : 'Ask, or tell it what to build'}
                    onChange={(e) => setText(e.target.value)} onPaste={att.onPaste}
                    onKeyDown={(e) => { if (slash.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendNow(); } }} />
                  <div className="box-bar">
                    <AttachButton att={att} />
                    <Dropdown compact up label="Provider" value={thread.provider} options={provOpts} disabled={busy} empty="Provider"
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
          </>
        )}
      </main>
      {thread && !starting && <RightPane thread={thread} git={git} refreshKey={refreshKey} tabReq={tabReq} mode={paneMode} onHas={setPaneHas} onClose={() => setPane('closed')} />}
      <Viewer />
    </>
  );
}
