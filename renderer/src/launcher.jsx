// Quick prompt, Spotlight style: results show as you type (apps, parts of the
// app, threads, quick actions, links, maths) and Enter opens the top one.
// Claude only gets involved through the "Ask Claude" or "Delegate to Code" rows.
// Searching happens here, on data sent once per open, so typing never waits.
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Icon from './icons.jsx';
import { applyAccent } from './accent.js';
import { search } from './launcher-search.js';
import './launcher.css';

const GROUP = { calc: 'Calculator', url: 'Link', app: 'Applications', view: 'Hearth', browser: 'Hearth', thread: 'Threads', action: 'Quick actions' };
const LABEL = { calc: 'Copy', ask: 'Ask', delegate: 'Delegate', send: 'Send', web: 'Search', action: 'Run' };

const Row = memo(function Row({ it, on, armed, label, onHover, onPick }) {
  return (
    <div role="option" aria-selected={on} className={'lr' + (on ? ' on' : '') + (it.group === 'Claude' ? ' claude' : '')}
      onMouseMove={onHover} onClick={onPick}>
      <span className={'lr-ic k-' + it.kind}>{it.img ? <img src={it.img} alt="" draggable={false} /> : <Icon name={it.icon || 'app'} size={16} />}</span>
      <span className="lr-t"><b>{it.title}</b><span>{armed ? it.confirm + ' Enter again to run.' : it.sub}</span></span>
      {it.kb && <kbd>{it.kb}</kbd>}
      <span className="lr-go">{label} ↵</span>
    </div>
  );
});

function Launcher() {
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(0);
  const [armed, setArmed] = useState('');    // key of a quick action waiting for a second Enter
  const [flash, setFlash] = useState('');
  const [chat, setChat] = useState(false);   // talking to Claude
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const [hotkey, setHotkey] = useState('');
  const box = useRef();
  const input = useRef();
  const list = useRef();
  const logEnd = useRef();

  const dq = useDeferredValue(q);
  const items = useMemo(() => (chat ? [] : search(dq, data)), [dq, data, chat]);
  useEffect(() => { setSel(0); setArmed(''); }, [items]);

  // Replay the open animation each time the box is shown; it only uses
  // transform and opacity so the GPU does it without repainting.
  const play = (cls) => {
    const el = box.current;
    if (!el) return;
    el.classList.remove('opening', 'closing');
    void el.offsetWidth;
    el.classList.add(cls);
  };
  // Drop the class once it has played, so rows that appear while typing show at once.
  useEffect(() => {
    const el = box.current;
    const done = (e) => { if (e.target === el && e.animationName === 'lx-open') el.classList.remove('opening'); };
    el.addEventListener('animationend', done);
    return () => el.removeEventListener('animationend', done);
  }, []);
  useEffect(() => window.launcher.onClosing(() => play('closing')), []);
  useEffect(() => window.launcher.onShown((d) => {
    setData(d.data); setHotkey(d.key || ''); applyAccent(d.accent); setFlash('');
    play('opening');
    input.current?.focus(); input.current?.select();
  }), []);
  useEffect(() => window.launcher.onData(setData), []);
  useEffect(() => window.launcher.onReset(() => { setLog([]); setChat(false); setQ(''); }), []);
  useEffect(() => window.launcher.onEvent((e) => {
    if (e.type === 'text-start') setLog((l) => [...l, { kind: 'text', text: '' }]);
    else if (e.type === 'text') setLog((l) => { const c = [...l]; const last = c[c.length - 1]; if (last?.kind === 'text') c[c.length - 1] = { ...last, text: last.text + e.text }; else c.push({ kind: 'text', text: e.text }); return c; });
    else if (e.type === 'action') setLog((l) => [...l, { kind: 'action', text: e.text }]);
    else if (e.type === 'ask') setLog((l) => [...l, { kind: 'ask', text: e.text, id: e.id }]);
    else if (e.type === 'error') { setLog((l) => [...l, { kind: 'error', text: e.text }]); setBusy(false); }
    else if (e.type === 'done') setBusy(false);
  }), []);
  useEffect(() => { list.current?.querySelector('.lr.on')?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  useEffect(() => { logEnd.current?.scrollIntoView({ block: 'end' }); }, [log]);

  const askClaude = (text) => {
    const v = text.trim();
    if (!v || busy) return;
    setChat(true);
    setLog((l) => [...l, { kind: 'you', text: v }]);
    setBusy(true);
    window.launcher.run(v, 'auto');
    setQ('');
  };
  const run = async (item) => {
    if (!item) return;
    if (item.kind === 'ask') return askClaude(q);
    if (item.kind === 'action' && armed !== item.key) { setArmed(item.key); return; }
    try {
      const r = await window.launcher.exec(item, q);
      if (r?.message) { setFlash(r.message); setArmed(''); }
      else if (r?.hide) setQ('');
    } catch (e) { setFlash(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (busy) window.launcher.stop();
      else if (chat) { setChat(false); setQ(''); }
      else if (q) setQ('');
      else window.launcher.hide();
      return;
    }
    if (chat) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askClaude(q); }
      else if (e.key === 'Backspace' && !q && !busy) setChat(false);
      else if (e.key.toLowerCase() === 'n' && e.ctrlKey) { e.preventDefault(); window.launcher.fresh(); setLog([]); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); setArmed(''); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); setArmed(''); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      // Use the results for what is typed right now, not a deferred render.
      const now = dq === q ? items : search(q, data);
      if (e.ctrlKey) askClaude(q);
      else if (e.altKey) run(now.find((x) => x.kind === 'delegate'));
      else run(now[dq === q ? sel : 0]);
    }
  };

  // Group rows the way Spotlight does: a top hit, then by kind.
  const rows = [];
  let lastGroup = '';
  items.forEach((it, i) => {
    const g = it.group || (i === 0 && dq.trim() ? 'Top hit' : !dq.trim() ? 'Recent' : GROUP[it.kind] || 'Results');
    if (g !== lastGroup) { rows.push({ head: g }); lastGroup = g; }
    rows.push({ it, i });
  });

  return (
    // Clicking the empty, see-through part of the window closes it.
    <div className="lx-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) window.launcher.hide(); }}>
      <div className={"lx" + (busy ? " agent" : "")} ref={box}>
        <div className="lx-in">
          <span className={'lx-ic' + (chat ? ' chat' : '')}><Icon name={busy ? 'loader' : chat ? 'sparkle' : 'search'} className={busy ? 'spin' : ''} size={20} /></span>
          {chat && <button className="lx-mode" onClick={() => { setChat(false); input.current?.focus(); }} title="Back to search (Esc)">Claude<Icon name="x" size={11} /></button>}
          <input ref={input} value={q} spellCheck={false} autoComplete="off" aria-label="Search or ask"
            onChange={(e) => { setQ(e.target.value); if (flash) setFlash(''); }} onKeyDown={onKey}
            placeholder={chat ? 'Reply to Claude...' : 'Search apps, Hearth, threads...'} />
          {hotkey && !q && <kbd className="lx-key">{hotkey.replace(/Control/g, 'Ctrl').replace(/\+/g, ' ')}</kbd>}
        </div>

        {flash && <div className="lx-flash"><Icon name="check" size={13} />{flash}</div>}

        {!chat && rows.length > 0 && (
          <div className="lx-list" ref={list} role="listbox" aria-label="Results">
            {rows.map((r) => r.head ? <div className="lh" key={'h:' + r.head}>{r.head}</div> : (
              <Row key={r.it.key} it={r.it} on={r.i === sel} armed={armed === r.it.key}
                label={r.it.kind === 'action' && armed === r.it.key ? 'Enter again' : LABEL[r.it.kind] || 'Open'}
                onHover={() => { if (r.i !== sel) setSel(r.i); }} onPick={() => run(r.it)} />
            ))}
          </div>
        )}

        {chat && log.length > 0 && (
          <div className="lx-log">
            {log.map((x, i) => (
              <div key={i} className={'lx-row ' + x.kind}>
                {x.kind === 'you' && <><Icon name="right" size={13} /><span>{x.text}</span></>}
                {x.kind === 'text' && <span>{x.text}</span>}
                {x.kind === 'action' && <><Icon name="check" size={13} /><span>{x.text}</span></>}
                {x.kind === 'error' && <><Icon name="alert" size={13} /><span>{x.text}</span></>}
                {x.kind === 'ask' && (
                  <>
                    <Icon name="shield" size={13} /><span>OK to {x.text}?</span>
                    {x.done ? <em>{x.done === 'allow' ? 'Allowed' : 'Denied'}</em> : <>
                      <button className="go" onClick={() => { window.launcher.answer(x.id, 'allow'); setLog((l) => l.map((y) => (y === x ? { ...y, done: 'allow' } : y))); }}>Allow</button>
                      <button onClick={() => { window.launcher.answer(x.id, 'deny'); setLog((l) => l.map((y) => (y === x ? { ...y, done: 'deny' } : y))); }}>Deny</button></>}
                  </>
                )}
              </div>
            ))}
            <div ref={logEnd} />
          </div>
        )}

        <div className="lx-foot">
          {chat
            ? <><span><kbd>↵</kbd> send</span><span><kbd>Ctrl N</kbd> new chat</span><span><kbd>Esc</kbd> {busy ? 'stop' : 'back to search'}</span></>
            : <><span><kbd>↑↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>Ctrl ↵</kbd> Ask Claude</span><span><kbd>Alt ↵</kbd> Delegate to Code</span><span><kbd>@project</kbd> pick project</span></>}
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Launcher />);
