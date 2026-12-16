// The Overview: a page of widgets that agents (or you) put together. The layout and the
// live data come from main/dashboard.js; this file only draws them.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';

const LABEL = { up: 'All good', degraded: 'Degraded', down: 'Down', maintenance: 'Maintenance' };
const errText = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function dayClass(pct) {
  if (pct == null) return 'none';
  if (pct >= 99.5) return '';
  if (pct >= 90) return 'part';
  return 'bad';
}
function catDays(cat, n = 30) {
  const byDay = new Map();
  for (const c of cat.components) for (const d of c.days || []) {
    if (!d || !d.d || d.pct == null) continue;
    const prev = byDay.get(d.d);
    byDay.set(d.d, prev == null ? d.pct : Math.min(prev, d.pct));
  }
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-n);
}
function catUptime(cat) {
  const days = catDays(cat);
  return days.length ? days.reduce((a, [, p]) => a + p, 0) / days.length : null;
}
function since(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min';
  if (m < 2880) return Math.round(m / 60) + ' h';
  return Math.round(m / 1440) + ' days';
}
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

// ---------- widgets ----------
function Hero({ dash }) {
  const now = useNow();
  const comps = dash.data.components || [];
  const notUp = comps.filter((c) => c.status !== 'up' && c.status !== 'maintenance');
  const down = notUp.filter((c) => c.status === 'down');
  const timed = comps.filter((c) => c.ms);
  const avg = timed.length ? timed.reduce((a, c) => a + c.ms, 0) / timed.length : 0;
  const lastAt = Math.max(0, ...Object.values(dash.data.checks || {}).map((c) => c.at || 0), ...Object.values(dash.data.pages || {}).map((p) => p.at || 0));
  const ok = !notUp.length;
  const up = comps.length - notUp.length;
  const incidents = Object.values(dash.data.pages || {}).flatMap((p) => p.data?.incidents || []);
  const open = incidents.filter((i) => !i.end);
  return (
    <section className={'hero ' + (!comps.length || ok ? 'ok' : down.length ? 'bad' : 'warn')}>
      <div className="hero-main">
        <div className="hero-kicker">{greeting()}, {dash.name} · {new Date(now).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <h1 className="hero-h">
          {!comps.length ? <>Your <em>Overview</em></> : ok ? <>Everything's <em>up</em></> : <><em>{notUp.length}</em> {notUp.length === 1 ? 'thing needs' : 'things need'} you</>}
        </h1>
        <div className="hero-sub">
          {!comps.length ? 'Nothing is being watched yet. Ask your agent to add the sites, servers and projects you care about.'
            : ok ? `All ${comps.length} checks are passing.` : notUp.map((c) => `${c.name}${c.msg ? ' (' + c.msg + ')' : ''}`).join(' · ')}
        </div>
      </div>
      {!!comps.length && (
        <div className="hero-ring" aria-label={`${up} of ${comps.length} up`}>
          <svg viewBox="0 0 120 120">
            <rect x="10" y="10" width="100" height="100" className="track" />
            <rect x="10" y="10" width="100" height="100" className="fill" pathLength="100" style={{ strokeDasharray: `${(up / comps.length) * 100} 100` }} />
          </svg>
          <div><b>{up}</b><span>of {comps.length}</span></div>
        </div>
      )}
      {!!comps.length && (
        <div className="hero-stats">
          <div><span>Open incidents</span><b>{open.length}</b><small>{incidents.length} in total</small></div>
          <div><span>Avg response</span><b>{Math.round(avg)}<i>ms</i></b><small>every timed check</small></div>
          <div><span>Last check</span><b>{lastAt ? Math.max(0, Math.round((now - lastAt) / 1000)) : '-'}<i>s ago</i></b><small>checks run on their own</small></div>
        </div>
      )}
    </section>
  );
}

function Welcome({ onDraft }) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  const add = async () => {
    let u = url.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    try {
      const name = new URL(u).hostname.replace(/^www\./, '');
      await window.ike.dash.put({ id: 'sites', type: 'checks', title: 'Websites', size: 'main', config: { checks: [{ id: name.replace(/\W/g, '-'), name, kind: 'http', target: u }] } });
      setUrl(''); setErr('');
    } catch (e) { setErr(errText(e)); }
  };
  return (
    <section className="card welcome">
      <div className="kicker"><Icon name="sparkle" />Make it yours</div>
      <h2>Your agent builds this page.</h2>
      <p>Ask for whatever you want to keep an eye on and it adds it here, then keeps it up to date as you work: websites and servers it checks itself, status pages, your projects with their git state and last thread, or small custom widgets.</p>
      <div className="welcome-row">
        <button className="btn" onClick={() => onDraft({ text: 'Set up my Hearth Overview. Ask me what I want to keep an eye on (websites, servers, status pages, projects), then add it with the overview tools and run overview_check_now to make sure it works.' })}><Icon name="sparkle" size={14} />Set it up with my agent</button>
        <span className="welcome-or">or watch a website now</span>
        <input className="input" placeholder="example.com" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn ghost" onClick={add} disabled={!url.trim()}><Icon name="plus" size={14} />Add</button>
      </div>
      {err && <div className="m-error">{err}</div>}
    </section>
  );
}

function Spark({ values }) {
  if (!values || values.length < 2) return <span className="spark" />;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 60},${18 - (v / max) * 16}`).join(' ');
  return <svg className="spark" viewBox="0 0 60 20" preserveAspectRatio="none"><polyline points={pts} /></svg>;
}
function Checks({ w, dash }) {
  useNow(15000); // keeps "x min ago" fresh
  return (
    <div className="checks">
      {w.config.checks.map((k) => {
        const s = dash.data.checks?.[`${w.id}:${k.id}`] || {};
        const days = Object.entries(s.days || {}).sort().slice(-30);
        const pct = days.length ? days.reduce((a, [, [ok, n]]) => a + ok / n, 0) / days.length * 100 : null;
        return (
          <div className={'chk ' + (s.status || 'pending')} key={k.id} title={s.msg || ''}>
            <span className={'dot ' + (s.status || '')} />
            <div className="chk-name"><b>{k.name}</b><span>{k.kind === 'http' ? k.target.replace(/^https?:\/\//, '') : `${k.kind} ${k.target}`}</span></div>
            <Spark values={s.recent} />
            <div className="chk-ms">{s.status ? (s.status === 'down' ? s.msg || 'down' : s.ms + ' ms') : 'checking...'}</div>
            <div className="chk-up">{pct == null ? '' : pct.toFixed(pct >= 99.95 ? 0 : 1) + '%'}<small>{s.since && s.status !== 'up' ? (since(s.since) === 'just now' ? 'just now' : 'for ' + since(s.since)) : s.at ? (since(s.at) === 'just now' ? 'just now' : since(s.at) + ' ago') : ''}</small></div>
            <div className="days mini">{days.map(([d, [ok, n]]) => <span key={d} className={dayClass((ok / n) * 100)} title={`${d}: ${((ok / n) * 100).toFixed(1)}%`} />)}</div>
          </div>
        );
      })}
      {!w.config.checks.length && <div className="muted-line">No checks yet</div>}
    </div>
  );
}

function StatusPage({ w, dash }) {
  const [open, setOpen] = useState({});
  const p = dash.data.pages?.[w.config.url];
  if (!p) return <div className="muted-line">Loading the status page...</div>;
  if (!p.data) return <div className="m-error">Couldn't load it: {p.error}</div>;
  return (
    <>
      {p.error && <div className="muted-line warn">Last refresh failed ({p.error}), showing the one before.</div>}
      <div className="cats">
        {p.data.categories.map((cat, ci) => {
          const bad = cat.components.filter((c) => c.status !== 'up');
          const upt = catUptime(cat);
          const days = catDays(cat);
          return (
            <div className={'cat ' + cat.status + (open[cat.id] ? ' open' : '')} key={cat.id} style={{ animationDelay: ci * 40 + 'ms' }}>
              <button className="cat-h" onClick={() => setOpen({ ...open, [cat.id]: !open[cat.id] })} aria-expanded={!!open[cat.id]}>
                <span className={'dot ' + cat.status} />
                <span className="cat-name">{cat.name}</span>
                <span className="cat-up">{upt == null ? '' : upt.toFixed(upt >= 99.95 ? 0 : 2) + '%'}</span>
                <Icon name="right" size={13} className={open[cat.id] ? 'turned' : ''} />
              </button>
              {!!days.length && <div className="days">{days.map(([d, pct]) => <span key={d} className={dayClass(pct)} title={`${d}: ${pct}%`} />)}</div>}
              <div className={'cat-foot' + (bad.length ? ' warn' : '')}>
                {bad.length ? bad.map((c) => `${c.name}: ${c.msg || LABEL[c.status] || c.status}`).join(' · ') : `${cat.components.length} checks · ${LABEL.up}`}
              </div>
              {open[cat.id] && (
                <div className="cat-list reveal">
                  {cat.components.map((c) => (
                    <div className="comp" key={c.id} title={c.msg}>
                      <span className={'dot ' + c.status} />{c.name}
                      <span className="ms">{c.ms ? c.ms + ' ms' : ''}{c.uptime != null ? ' · ' + c.uptime.toFixed(2) + '%' : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Incidents({ w, dash }) {
  const list = (dash.data.pages?.[w.config.url]?.data?.incidents || []).slice(0, 6);
  if (!list.length) return <div className="muted-line">None lately</div>;
  return (
    <div className="timeline">
      {list.map((i) => (
        <div key={i.id} className={'tl ' + (i.end ? 'done' : 'live')}>
          <span className="tl-mark" />
          <div className="tl-body">
            <div className="tl-top"><b>{i.name}</b><span>{i.end ? since(i.start) + ' ago' : 'ongoing'}</span></div>
            <div className="tl-sub">{[i.category, i.msg].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Project({ w, onDraft, onThread }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => window.ike.dash.project(w.config.path).then((i) => alive && setInfo(i), () => {});
    load();
    const t = setInterval(load, 60000);
    return () => { alive = false; clearInterval(t); };
  }, [w.config.path]);
  if (info?.missing) return <div className="m-error">That folder isn't here any more: {w.config.path}</div>;
  return (
    <div className="proj">
      <div className="proj-path" title={w.config.path}><Icon name="folder" size={13} />{w.config.path}</div>
      {info?.git && (
        <div className="proj-git">
          <span><Icon name="branch" size={13} />{info.branch}</span>
          <span className={info.changes ? 'warn' : ''}>{info.changes ? `${info.changes} changed` : 'clean'}</span>
          {info.lastCommit && <span className="proj-commit" title={info.lastCommit.subject}>{info.lastCommit.subject} · {since(info.lastCommit.at)} ago</span>}
        </div>
      )}
      {info?.lastThread && (
        <button className="proj-thread" onClick={() => onThread(info.lastThread.id)}>
          <span className={'dot ' + (info.lastThread.status === 'working' ? 'degraded' : info.lastThread.status === 'error' ? 'down' : 'up')} />
          <span>{info.lastThread.title}</span><small>{info.threads} thread{info.threads === 1 ? '' : 's'}</small>
        </button>
      )}
      <div className="proj-btns">
        <button className="btn small" onClick={() => onDraft({ text: '', cwd: w.config.path, open: true })}><Icon name="plus" size={13} />New thread</button>
        <button className="btn small ghost" onClick={() => window.ike.openPath(w.config.path)}><Icon name="folder" size={13} />Folder</button>
        {w.config.link && <button className="btn small ghost" onClick={() => window.ike.openExternal(w.config.link)}><Icon name="globe" size={13} />Site</button>}
        {info?.remote && /^https:\/\//.test(info.remote) && <button className="btn small ghost" onClick={() => window.ike.openExternal(info.remote)}><Icon name="code" size={13} />Repo</button>}
      </div>
    </div>
  );
}

// Agent-written widgets run in a sandboxed frame served from ikewidget://<id>/ with their own
// CSP: scripts yes, network and storage no. Data comes in by postMessage.
function Custom({ w, dash, onDraft }) {
  const ref = useRef(null);
  const data = dash.data.custom?.[w.id];
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const src = useMemo(() => {
    let h = 0; for (const ch of w.config.html) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return `ikewidget://${w.id.toLowerCase()}/?v=${(h >>> 0).toString(36)}`;
  }, [w.id, w.config.html]);
  const post = () => ref.current?.contentWindow?.postMessage({ type: 'data', data: data || {}, accent }, '*');
  useEffect(post, [data, accent]);
  useEffect(() => {
    const on = (e) => {
      if (e.source !== ref.current?.contentWindow || !e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'thread' && typeof e.data.prompt === 'string') onDraft({ text: e.data.prompt.slice(0, 4000) });
      if (e.data.type === 'open' && /^https:\/\//i.test(e.data.url || '')) window.ike.openExternal(e.data.url);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [onDraft]);
  return <iframe ref={ref} className="custom-w" title={w.title || 'Widget'} sandbox="allow-scripts" src={src} style={{ height: w.config.height }} onLoad={post} />;
}

// ---------- frame around each widget ----------
const ICON = { checks: 'activity', statuspage: 'server', incidents: 'alert', project: 'code', note: 'list', custom: 'grid' };
function Widget({ w, i, count, dash, toast, onDraft, onThread }) {
  const [confirm, setConfirm] = useState(false);
  const move = (d) => window.ike.dash.move(w.id, i + d);
  const tools = (
    <div className="w-tools">
      {i > 0 && <button title="Move up" onClick={() => move(-1)}><Icon name="up" size={12} /></button>}
      {i < count - 1 && <button title="Move down" onClick={() => move(1)}><Icon name="down" size={12} /></button>}
      <button className={confirm ? 'sure' : ''} title={confirm ? 'Click again to remove' : 'Remove'} onMouseLeave={() => setConfirm(false)}
        onClick={() => (confirm ? window.ike.dash.remove(w.id).catch((e) => toast(errText(e))) : setConfirm(true))}>{confirm ? 'Remove?' : <Icon name="x" size={12} />}</button>
    </div>
  );
  if (w.type === 'hero') return <div className="w w-hero" style={{ '--i': i }}>{tools}<Hero dash={dash} /></div>;
  if (w.type === 'welcome') return <div className="w" style={{ '--i': i }}>{tools}<Welcome onDraft={onDraft} /></div>;
  const link = w.type === 'statuspage' ? w.config.link : null;
  return (
    <section className={'card w w-' + w.type} style={{ '--i': i }}>
      {tools}
      <div className="card-h">
        <div className="kicker"><Icon name={ICON[w.type] || 'grid'} />{w.title || (w.type === 'project' ? w.config.path.split(/[\\/]/).pop() : w.type)}</div>
        {link && <a className="card-link" onClick={() => window.ike.openExternal(link)}>Status page <Icon name="right" size={12} /></a>}
      </div>
      {w.type === 'checks' && <Checks w={w} dash={dash} />}
      {w.type === 'statuspage' && <StatusPage w={w} dash={dash} />}
      {w.type === 'incidents' && <Incidents w={w} dash={dash} />}
      {w.type === 'project' && <Project w={w} onDraft={onDraft} onThread={onThread} />}
      {w.type === 'note' && <div className="note">{w.config.text}</div>}
      {w.type === 'custom' && <Custom w={w} dash={dash} onDraft={onDraft} />}
    </section>
  );
}

// "full" widgets span the page; runs of main/side widgets share a two-column block.
function rows(widgets) {
  const out = [];
  widgets.forEach((w, i) => {
    if (w.size === 'full') { out.push({ full: { w, i } }); return; }
    let last = out.at(-1);
    if (!last || last.full) out.push(last = { main: [], side: [] });
    (w.size === 'side' ? last.side : last.main).push({ w, i });
  });
  return out;
}

export default function Overview({ dash, toast, onDraft, onThread }) {
  const [ask, setAsk] = useState('');
  if (!dash) return <div className="page"><div className="empty">Loading...</div></div>;
  const ws = dash.layout.widgets;
  const props = { count: ws.length, dash, toast, onDraft, onThread };
  return (
    <div className="page dash">
      <div className="page-in">
        {rows(ws).map((r, ri) => (r.full
          ? <Widget key={r.full.w.id} w={r.full.w} i={r.full.i} {...props} />
          : (
            <div className={'dash-grid' + (!r.side.length ? ' no-side' : !r.main.length ? ' only-side' : '')} key={'r' + ri}>
              {!!r.main.length && <div className="dash-main">{r.main.map(({ w, i }) => <Widget key={w.id} w={w} i={i} {...props} />)}</div>}
              {!!r.side.length && <div className="dash-side">{r.side.map(({ w, i }) => <Widget key={w.id} w={w} i={i} {...props} />)}</div>}
            </div>
          )))}
        {!ws.length && <div className="empty">This page is empty. Ask your agent to add something below.</div>}
        <form className="dash-ask" onSubmit={(e) => { e.preventDefault(); if (ask.trim()) { onDraft({ text: `Change my Hearth Overview: ${ask.trim()}` }); setAsk(''); } }}>
          <Icon name="sparkle" size={15} />
          <input placeholder="Ask your agent to change this page: add a check for my site, show my projects, a chart of..." value={ask} onChange={(e) => setAsk(e.target.value)} />
          <button className="btn small" disabled={!ask.trim()}><Icon name="send" size={13} />Ask</button>
        </form>
      </div>
    </div>
  );
}
