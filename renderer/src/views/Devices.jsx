// Devices: drive Hearth on your OTHER PCs from this one (same account, same relay as ai.nookara.cc).
// Needs remote control to be on here, and on the PC you drive. Everything goes through main (window.ike.devices).
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';

const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dotFor = (s) => ({ working: 'accent', needs_you: 'warn', error: 'down' }[s] || '');
const PERM = { supervised: 'Supervised', edits: 'Auto-accept edits', full: 'Full access' };
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (!ts) return '';
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });
}
const sortThreads = (l) => [...l].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

// ---- a small markdown (code fences, paragraphs, `code`, **bold**) built as HTML so the new tail can fade in ----
function simpleMd(text) {
  const inline = (s) => esc(s).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  const parts = String(text || '').split(/```[\w-]*\n?/);
  return parts.map((p, i) => (i % 2 ? `<pre>${esc(p.replace(/\n$/, ''))}</pre>` : p.split(/\n{2,}/).filter((x) => x.trim()).map((x) => `<p>${inline(x)}</p>`).join(''))).join('');
}
// Everything past the length already shown gets wrapped in .nt (the same fade as the chat on ai.nookara.cc).
function fadeFrom(el, from) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = []; let n; while ((n = w.nextNode())) nodes.push(n);
  let off = 0;
  for (const node of nodes) {
    const s = off, e = off + node.length; off = e;
    if (e <= from || !node.length) continue;
    const cut = Math.max(0, from - s);
    const span = document.createElement('span'); span.className = 'nt'; span.textContent = node.data.slice(cut);
    const frag = document.createDocumentFragment();
    if (cut) frag.append(node.data.slice(0, cut));
    frag.append(span); node.replaceWith(frag);
  }
}
function StreamText({ text, live }) {
  const ref = useRef(null);
  const shown = useRef(live ? 0 : Infinity);
  const html = useMemo(() => simpleMd(text), [text]);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    if (live && shown.current !== Infinity) fadeFrom(el, shown.current);
    shown.current = el.textContent.length;
  }, [html, live]);
  return <div className="m-text" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

const ToolRow = memo(function ToolRow({ ev }) {
  const [open, setOpen] = useState(false);
  const ic = ev.status === 'running' ? <Icon name="loader" className="spin" size={14} />
    : ev.status === 'error' ? <Icon name="x" size={14} style={{ color: 'var(--down)' }} /> : <Icon name="check" size={14} style={{ color: 'var(--up)' }} />;
  const out = ev.output || (ev.input ? (ev.input._cut ?? JSON.stringify(ev.input, null, 2)) : '');
  return (
    <div className="tool">
      <button className="tool-row" onClick={() => setOpen(!open)} aria-expanded={open}>
        {ic}<b>{ev.name}</b><span className="s">{ev.summary}</span><Icon name="right" size={13} className={'chev' + (open ? ' open' : '')} />
      </button>
      {open && <pre className="tool-out">{String(out).slice(0, 8000)}</pre>}
    </div>
  );
});

function Approval({ ev, busy, onAnswer }) {
  const pending = ev.state === 'pending';
  const body = ev.input?.command || ev.input?.content || ev.input?.contents || ev.input?.new_string || ev.summary || (ev.input ? (ev.input._cut ?? JSON.stringify(ev.input, null, 2)) : '');
  return (
    <div className={'approval' + (pending ? ' pending' : '')}>
      <div className="kicker"><Icon name="shield" />{pending ? 'Needs your OK' : ev.state === 'allowed' ? 'Allowed' : 'Denied'} · {ev.tool}</div>
      {ev.summary && ev.summary !== body && <div style={{ fontFamily: 'var(--mono)', fontSize: 12.5, color: 'var(--muted)' }}>{ev.summary}</div>}
      <pre>{String(body).slice(0, 4000)}</pre>
      {pending && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} onClick={() => onAnswer(ev.id, 'allow')}>Allow once</button>
          <button className="btn ghost" disabled={busy} onClick={() => onAnswer(ev.id, 'deny')}>Deny</button>
        </div>
      )}
    </div>
  );
}

function Events({ events, streaming, answering, onAnswer }) {
  const out = []; let group = null;
  for (const ev of events) {
    if (ev.t === 'tool') { if (!group) { group = []; out.push({ kind: 'tools', items: group, id: ev.id }); } group.push(ev); continue; }
    group = null; out.push({ kind: ev.t, ev, id: ev.id });
  }
  const last = events[events.length - 1];
  return out.map((g) => {
    if (g.kind === 'tools') return <div className="tools" key={g.id}>{g.items.map((ev) => <ToolRow key={ev.id} ev={ev} />)}</div>;
    const ev = g.ev;
    if (ev.t === 'user') return <div className="m-user" key={ev.id}>{ev.text}</div>;
    if (ev.t === 'text') return ev.text ? <div className="m-wrap" key={ev.id}><StreamText text={ev.text} live={streaming && ev === last} /></div> : null;
    if (ev.t === 'approval') return <Approval key={ev.id} ev={ev} busy={answering.has(ev.id)} onAnswer={onAnswer} />;
    if (ev.t === 'error') return <div className="m-error" key={ev.id}>{ev.text}</div>;
    if (ev.t === 'done') {
      const bits = [];
      if (ev.ms) bits.push((ev.ms / 1000).toFixed(1) + ' s');
      if (ev.usage?.output_tokens) bits.push(ev.usage.output_tokens + ' tokens out');
      return <div className="m-done" key={ev.id}>Done{bits.length ? ' · ' + bits.join(' · ') : ''}</div>;
    }
    return null;
  });
}

export default function Devices() {
  const [up, setUp] = useState(false);
  const [devices, setDevices] = useState([]);
  const [dev, setDev] = useState(() => lsGet('hearth.devices.dev'));
  const [threads, setThreads] = useState(null);
  const [sel, setSel] = useState(null);
  const [meta, setMeta] = useState(null);
  const [events, setEvents] = useState([]);
  const [opening, setOpening] = useState(false);
  const [newMode, setNewMode] = useState(false);
  const [opts, setOpts] = useState(null);
  const [draft, setDraft] = useState({ project: '', provider: '', model: '', perm: '', newProject: '' });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');
  const [answering, setAnswering] = useState(() => new Set());
  const R = useRef({});                       // latest values for the long-lived listener
  R.current = { dev, sel, devices };
  const msgsRef = useRef(null);
  const stick = useRef(true);

  const cmd = (op, args) => window.ike.devices.cmd(R.current.dev, op, args);
  const curDev = devices.find((d) => d.id === dev);

  // pick a PC when the list changes
  const applyDevices = (list, isUp = true) => {
    setUp(isUp); setDevices(list);
    setDev((cur) => {
      if (cur && list.some((d) => d.id === cur)) return cur;
      const d = list.find((x) => x.online) || list[0];
      return d?.id || null;
    });
  };
  useEffect(() => {
    window.ike.devices.list().then((s) => applyDevices(s.devices || [], s.up));
    return window.ike.onDevices((m) => {
      if (m.t === 'devices') applyDevices(m.devices || [], m.up !== false);
      else if (m.t === 'down') { setUp(false); setDevices((l) => l.map((d) => ({ ...d, online: false }))); }
      else if (m.t === 'resync') { if (m.device === R.current.dev) loadDevice(); }
      else if (m.t === 'meta') onMeta(m);
      else if (m.t === 'ev') onEv(m);
    });
  }, []);
  useEffect(() => { if (dev) lsSet('hearth.devices.dev', dev); }, [dev]);

  const loadDevice = async () => {
    const d = R.current.dev; if (!d) return;
    const r = await window.ike.devices.cmd(d, 'threads', {});
    if (R.current.dev !== d) return;
    if (!r.ok) { setThreads([]); setErr(r.message || 'Could not read that PC'); return; }
    setErr(''); setThreads(sortThreads(r.data.threads));
    if (R.current.sel) openThread(R.current.sel, true);
  };
  // switching PC (or it coming online) loads its threads
  useEffect(() => {
    setThreads(null); setSel(null); setMeta(null); setEvents([]); setNewMode(false); setOpts(null);
    if (curDev?.online) loadDevice();
  }, [dev, curDev?.online]);

  const onMeta = (m) => {
    if (m.device !== R.current.dev) return;
    setThreads((l) => (l ? sortThreads([...l.filter((t) => t.id !== m.thread.id), { ...(l.find((t) => t.id === m.thread.id) || {}), ...m.thread }]) : l));
    if (m.thread.id === R.current.sel) setMeta((x) => ({ ...x, ...m.thread }));
  };
  const onEv = (m) => {
    if (m.device !== R.current.dev || m.thread !== R.current.sel) return;
    const e = m.ev || {};
    setEvents((evs) => {
      if (e.op === 'add' && e.ev) return evs.some((x) => x.id === e.ev.id) ? evs : [...evs, e.ev];
      if (e.op === 'update') return evs.map((x) => (x.id === e.id ? { ...x, ...e.patch } : x));
      if (e.op === 'append') return evs.map((x) => (x.id === e.id ? { ...x, text: (x.text || '') + String(e.chunk || '') } : x));
      return evs;
    });
  };

  const openThread = async (id, again = false) => {
    const prev = R.current.sel;
    if (prev && prev !== id) window.ike.devices.unsub(R.current.dev, prev);
    R.current.sel = id; setSel(id); setNewMode(false); setNotice('');
    if (!again) { setEvents([]); setText(''); }
    setMeta((m) => (again ? m : (threads || []).find((t) => t.id === id) || null));
    setOpening(true); stick.current = true;
    const r = await cmd('sub', { thread: id });
    if (R.current.sel !== id) return;
    setOpening(false);
    if (!r.ok) { setErr(r.message || 'Could not open that thread'); R.current.sel = null; setSel(null); setMeta(null); return; }
    setErr(''); setMeta((m) => ({ ...m, ...r.data.thread })); setEvents(r.data.events || []);
  };

  const running = meta?.status === 'working' || meta?.status === 'needs_you';
  const pend = events.some((e) => e.t === 'approval' && e.state === 'pending');

  useLayoutEffect(() => { const el = msgsRef.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [events, opening]);

  const send = async () => {
    const msg = text.trim(); if (!msg || busy) return;
    setBusy(true); setNotice('');
    if (newMode) {
      const fresh = draft.project === '__new';
      if (fresh && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(draft.newProject.trim())) { setBusy(false); return setErr('Name the new folder (letters, digits, - _ and . only).'); }
      const r = await cmd('start', { ...(fresh ? { newProject: draft.newProject.trim() } : { project: draft.project }), provider: draft.provider, model: draft.model, ...(draft.perm ? { perm: draft.perm } : {}), text: msg });
      setBusy(false);
      if (!r.ok) return setErr(r.message || 'Could not start the thread');
      setErr(''); setText('');
      setThreads((l) => sortThreads([...(l || []).filter((t) => t.id !== r.data.thread.id), r.data.thread]));
      return openThread(r.data.thread.id);
    }
    const r = await cmd('send', { thread: sel, text: msg });
    setBusy(false);
    if (r.ok) { setText(''); setErr(''); }
    else if (r.error === 'full_access') setNotice('That thread has full access on its PC, so it only takes messages typed there. Switch it to Supervised on that PC, then you can continue from here.');
    else setErr(r.message || 'Could not send');
  };
  const stop = async () => { const r = await cmd('stop', { thread: sel }); if (!r.ok) setErr(r.message || 'Could not stop'); };
  const answer = async (eventId, decision) => {
    setAnswering((s) => new Set(s).add(eventId));
    const r = await cmd('answer', { thread: sel, event: eventId, decision });
    setAnswering((s) => { const n = new Set(s); n.delete(eventId); return n; });
    if (!r.ok) setErr(r.error === 'not_pending' ? 'That question was already answered.' : r.message || 'Could not answer');
  };
  const startNew = async () => {
    if (sel) window.ike.devices.unsub(dev, sel);
    R.current.sel = null; setSel(null); setMeta(null); setEvents([]); setNewMode(true); setNotice(''); setText('');
    if (!opts) {
      const r = await cmd('options', {});
      if (!r.ok) return setErr(r.message || 'Could not read that PC\'s options');
      setErr(''); setOpts(r.data);
      setDraft((d) => {
        const o = r.data;
        const project = o.projects.some((p) => p.path === d.project) ? d.project : o.projects[0]?.path || (o.newProjects ? '__new' : '');
        const prov = o.providers.find((p) => p.id === d.provider && p.available) || o.providers.find((p) => p.id === o.defaults.provider && p.available) || o.providers.find((p) => p.available);
        const model = prov?.models.some((m) => m.id === d.model) ? d.model : prov?.models.find((m) => m.id === o.defaults.model)?.id ?? prov?.models[0]?.id ?? '';
        return { project, provider: prov?.id || '', model, perm: (o.perms || []).includes(o.defaults.perm) ? o.defaults.perm : '', newProject: d.newProject || '' };
      });
    }
  };
  const prov = opts?.providers.find((p) => p.id === draft.provider);
  const canType = newMode ? (!!opts?.projects.length || !!opts?.newProjects) && !!draft.provider : !!sel;

  useEffect(() => {
    if (!running) return;
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); stop(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [running, sel]);

  const none = !devices.length;
  const offline = !!dev && !curDev?.online;
  const Row = (t) => (
    <button key={t.id} className={'trow in' + (t.id === sel ? ' on' : '')} onClick={() => openThread(t.id)}>
      <span className="t1"><span className={'dot ' + dotFor(t.status)} /><span>{t.title}</span></span>
      <span className="t2"><span>{t.cwd}</span><span className="when">{t.status === 'needs_you' ? 'needs you' : t.status === 'working' ? 'working' : ago(t.updatedAt)}</span></span>
    </button>
  );

  return (
    <>
      <aside className="side">
        <div className="dv-devs">
          <div className="sub-h" style={{ padding: '0 2px 6px' }}>Your PCs</div>
          {none && <div className="dv-none">None yet</div>}
          {devices.map((d) => (
            <button key={d.id} className={'dv-dev' + (d.id === dev ? ' on' : '')} onClick={() => setDev(d.id)}>
              <span className={'dot ' + (d.online ? 'up' : '')} /><span className="n">{d.name}{d.kind === 'cloud' && <span className="dv-cloud" title="Hearth Cloud: a headless machine for agents"><Icon name="cloud" size={11} />Cloud</span>}</span><span className="st">{d.online ? 'Online' : 'Offline'}</span>
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 12px 12px' }}>
          <button className="btn" style={{ flex: 1 }} onClick={startNew} disabled={!curDev?.online}><Icon name="plus" />New session</button>
        </div>
        <div className="side-scroll">
          {curDev?.online && threads === null && <div className="empty">Loading threads...</div>}
          {curDev?.online && threads?.map(Row)}
          {curDev?.online && threads && !threads.length && <div className="empty">No threads on {curDev.name} yet.</div>}
        </div>
      </aside>

      <main className="center">
        {(none || offline || !up) ? (
          <div className="empty dv-empty">
            <Icon name={!up && !none ? 'alert' : 'app'} size={30} />
            <h2>{!up && !none ? 'Not connected' : none ? 'No other PC yet' : `${curDev?.name || 'That PC'} is offline`}</h2>
            <p>{!up ? 'Turn on Settings › Remote control here, and check your connection.' : none ? 'Open Hearth on your other PC, sign in with the same Nookara account and turn on Settings › Remote control.' : 'Open Hearth on it, signed in to the same account, with Settings › Remote control on.'}</p>
          </div>
        ) : newMode ? (
          <>
            <div className="thead"><h1>New session on {curDev.name}</h1></div>
            <div className="msgs"><div className="msgs-in dv-form">
              {!opts ? <div className="muted-line">Asking {curDev.name} what is available...</div> : (
                <>
                  <label className="dv-f"><span>Project</span>
                    <select value={draft.project} disabled={!opts.projects.length && !opts.newProjects} onChange={(e) => setDraft({ ...draft, project: e.target.value })}>
                      {opts.projects.map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
                      {opts.newProjects && <option value="__new">New folder...</option>}
                      {!opts.projects.length && !opts.newProjects && <option>No projects saved on that PC</option>}
                    </select>{draft.project === '__new'
                      ? <input className="dv-in" autoFocus placeholder="my-new-app" value={draft.newProject} spellCheck={false} onChange={(e) => setDraft({ ...draft, newProject: e.target.value })} />
                      : <em>{opts.projects.length ? draft.project : 'Add one on that PC under Settings › Projects.'}</em>}</label>
                  <div className="dv-row2">
                    <label className="dv-f"><span>Provider</span>
                      <select value={draft.provider} onChange={(e) => { const p = opts.providers.find((x) => x.id === e.target.value); setDraft({ ...draft, provider: e.target.value, model: p?.models.find((m) => m.id === opts.defaults.model)?.id ?? p?.models[0]?.id ?? '' }); }}>
                        {opts.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? '' : ' (not set up)'}</option>)}
                      </select></label>
                    <label className="dv-f"><span>Model</span>
                      <select value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })}>
                        {(prov?.models || []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                      </select></label>
                  </div>
                  {opts.perms && <label className="dv-f"><span>Permissions</span>
                    <select value={draft.perm} onChange={(e) => setDraft({ ...draft, perm: e.target.value })}>
                      {opts.perms.map((p) => <option key={p} value={p}>{({ supervised: 'Supervised: asks before edits and commands', edits: 'Edits allowed: asks before commands', full: 'Full access: never asks' })[p] || p}</option>)}
                    </select></label>}
                  <p className="dv-hint"><Icon name="shield" size={14} />{opts.kind === 'cloud' ? 'This is a Cloud machine: sessions can run in any mode, Full access included. Agents there know they have no screen and work through git, pushes and deploys.' : 'It starts with that PC\'s usual permission mode (never Full access from here). Anything that needs approval waits for you to allow it here or on that PC.'}</p>
                </>
              )}
            </div></div>
          </>
        ) : !sel ? (
          <div className="empty dv-empty"><Icon name="code" size={30} /><h2>Pick a thread</h2><p>Open one from the list, or start a new one on {curDev.name}.</p></div>
        ) : (
          <>
            <div className="thead">
              <h1 title={meta?.title}>{meta?.title || 'Thread'}</h1>
              {meta && <span className="chip"><Icon name="folder" size={12} />{meta.cwd}</span>}
              {meta && <span className="chip">{meta.model || meta.provider} · {PERM[meta.perm] || meta.perm}</span>}
              {running && <button className="btn ghost small" onClick={stop}><Icon name="stop" size={13} />Stop</button>}
            </div>
            <div className="msgs" ref={msgsRef} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140; }}>
              <div className="msgs-in">
                {opening ? <div className="muted-line"><Icon name="loader" className="spin" size={14} /> Opening...</div> : <Events events={events} streaming={running} answering={answering} onAnswer={answer} />}
              </div>
            </div>
          </>
        )}
        {!none && !offline && up && (newMode || sel) && (
          <div className="composer">
            <div className="composer-in">
              {err && <div className="m-error" style={{ marginBottom: 8 }}>{err}</div>}
              {notice && <div className="dv-notice"><Icon name="lock" size={14} /><span>{notice}</span></div>}
              <div className="box">
                <textarea rows={2} value={text} disabled={!canType} placeholder={newMode ? 'What should it build?' : running ? (pend ? 'Waiting for your OK above' : 'Working... you can type the next message') : 'Message ' + curDev.name}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!running) send(); } }} />
                <div className="box-bar">
                  <span className="muted-line">{curDev.name}{meta && !newMode ? ' · ' + (meta.model || '') : ''}</span>
                  <span style={{ flex: 1 }} />
                  {!newMode && running && !text.trim()
                    ? <button key="stop" className="btn small stop-btn swap" aria-label="Stop" title="Stop (Esc)" onClick={stop}><Icon name="stop" size={14} /></button>
                    : <button key="send" className="btn small swap" aria-label="Send" onClick={send} disabled={busy || !text.trim() || !canType || (!newMode && running)}><Icon name="up" size={14} /></button>}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
