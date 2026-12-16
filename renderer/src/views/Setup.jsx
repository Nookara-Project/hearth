// First-run setup: account, agents, import, browser, Overview. Every step can be skipped
// and everything here is also in Settings later.
import { useEffect, useState } from 'react';
import Icon from '../icons.jsx';
import ProviderIcon from '../provider-icons.jsx';
import Mark from '../mark.jsx';
import Wallpaper from '../wallpaper.jsx';
import * as music from '../setup-music.js';
import { Loader } from '../BootLoader.jsx';

// Loaded once while the loader shows, so the steps open instantly.
const pre = { sessions: null, sources: null };

const errText = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const STEPS = [['welcome', 'Welcome'], ['account', 'Account'], ['agents', 'Agents'], ['import', 'Import'], ['browser', 'Browser'], ['overview', 'Overview']];
const KEYS = [
  { id: 'anthropic', name: 'Anthropic API', provider: 'anthropic', ph: 'sk-ant-...' },
  { id: 'openai', name: 'OpenAI API', provider: 'openai', ph: 'sk-...' },
  { id: 'openrouter', name: 'OpenRouter', provider: 'openrouter', ph: 'sk-or-...' },
];

function Account({ checks, refresh }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const a = checks?.account;
  const go = async () => {
    setBusy(true); setErr('');
    try { await window.ike.account.signIn(); } catch (e) { setErr(errText(e)); }
    setBusy(false); refresh();
  };
  return (
    <>
      <div className="kicker">Optional</div>
      <h1>Sign in with Nookara</h1>
      <p className="lead">Your Overview, personalities, memories and preferences are saved to your Nookara account, so every PC you sign in on gets the same Hearth. Your API keys and logins never leave this PC.</p>
      {a ? (
        <div className="su-who">
          {a.user.pfp_url ? <img src={a.user.pfp_url} alt="" /> : <span className="su-ava">{a.user.display_name[0]}</span>}
          <div><b>{a.user.display_name}</b><span>@{a.user.username} · signed in{a.syncedAt ? ', synced' : ', syncing...'}</span></div>
          <Icon name="check" size={18} />
        </div>
      ) : (
        busy ? (
          <div className="su-wait">
            <Icon name="loader" size={16} className="spin" />
            <div><b>Finish signing in in your browser</b><span>Nookara opened in your normal browser. Approve Hearth there, and when it asks to open Hearth, say yes.</span></div>
            <button className="btn ghost small" onClick={() => window.ike.account.cancel()}>Cancel</button>
          </div>
        ) : <button className="btn big" onClick={go}><Icon name="key" size={15} />Sign in with Nookara</button>
      )}
      {!a && <p className="su-small">Hearth works the same without an account, it just won't sync. You can sign in any time under Settings, Account.</p>}
      {err && <div className="m-error">{err}</div>}
    </>
  );
}

function Agents({ checks, refresh, settings, saveSettings }) {
  const [keys, setKeys] = useState({});
  const [msg, setMsg] = useState('');
  const c = checks?.claude, cx = checks?.codex;
  // After a sign-in window opens, look again every few seconds.
  useEffect(() => { const t = setInterval(refresh, 3000); return () => clearInterval(t); }, []);
  const saveKey = async (id) => { await window.ike.secrets.set(id, keys[id]); setKeys({ ...keys, [id]: '' }); refresh(); };
  return (
    <>
      <h1>Connect your agents</h1>
      <p className="lead">Use the subscriptions you already pay for, API keys, or both. Each thread picks its own agent and model, and agents can hand work to each other.</p>
      <div className="su-list">
        <div className="su-row">
          <ProviderIcon id="claude-code" size={22} />
          <div><b>Claude Code</b><span>{!checks?.claudeExe ? 'Not found on this PC' : c?.signedIn ? 'Signed in with your Claude account' : 'Uses your Claude Pro or Max plan'}</span></div>
          {c?.signedIn ? <span className="su-ok"><Icon name="check" size={14} />Ready</span>
            : !checks?.claudeExe ? <button className="btn small" onClick={async () => { await window.ike.claudeInstall(); setMsg('A PowerShell window opened: it installs Claude Code with Anthropic\'s installer, then asks you to sign in. Hearth notices when it\'s done.'); }}>Install Claude Code</button>
            : <button className="btn small" onClick={async () => { const r = await window.ike.setup.claudeLogin(); setMsg(r.ok ? 'A Claude window opened: sign in there (type /login if it does not ask), then close it.' : r.why); }}>Sign in to Claude</button>}
        </div>
        <div className="su-row">
          <ProviderIcon id="codex" size={22} />
          <div><b>Codex</b><span>{cx?.installed ? `Uses your ChatGPT plan · ${cx.detail}` : 'Not installed (npm i -g @openai/codex)'}</span></div>
          {cx?.installed ? <button className="btn small ghost" onClick={async () => { await window.ike.setup.codexLogin(); setMsg('A Codex window opened: finish signing in there.'); }}>Sign in to Codex</button>
            : <button className="btn small ghost" onClick={() => window.ike.openExternal('https://github.com/openai/codex')}>How to install</button>}
        </div>
        {KEYS.map((k) => (
          <div className="su-row" key={k.id}>
            <ProviderIcon id={k.provider} size={22} />
            <div><b>{k.name}</b><span>{checks?.secrets?.[k.id]?.set ? 'Key saved (encrypted on this PC)' : 'Paid per use'}</span></div>
            {checks?.secrets?.[k.id]?.set ? <span className="su-ok"><Icon name="check" size={14} />Saved</span> : (
              <span className="su-key">
                <input className="input" type="password" placeholder={k.ph} value={keys[k.id] || ''} onChange={(e) => setKeys({ ...keys, [k.id]: e.target.value })} />
                <button className="btn small ghost" disabled={!keys[k.id]} onClick={() => saveKey(k.id)}>Save</button>
              </span>
            )}
          </div>
        ))}
      </div>
      {msg && <div className="su-note">{msg}</div>}
      <label className="field su-field">New threads start with
        <select value={settings.defaultProvider} onChange={(e) => saveSettings({ defaultProvider: e.target.value })}>
          <option value="claude-code">Claude Code (your Claude plan)</option><option value="codex">Codex (your ChatGPT plan)</option>
          <option value="anthropic">Anthropic API</option><option value="openai">OpenAI API</option><option value="openrouter">OpenRouter</option>
        </select></label>
    </>
  );
}

function Import({ checks }) {
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState({});
  const [mems, setMems] = useState(null);
  useEffect(() => { if (pre.sources) setMems(pre.sources); else window.ike.importer.sources().then(setMems, () => setMems([])); }, []);
  const memFiles = (mems || []).filter((m) => m.kind === 'memory' && !m.imported).map((m) => m.file);
  const instr = (mems || []).filter((m) => m.kind === 'instructions' || m.kind === 'style');
  const sessions = async () => {
    setBusy('sessions');
    const list = (pre.sessions || await window.ike.importer.sessions()).filter((s) => !s.imported && s.cwdExists);
    let n = 0;
    for (const s of list) { try { await window.ike.importer.session(s.file); n++; } catch { /* skip that one */ } setDone((d) => ({ ...d, sessions: `${n} of ${list.length}` })); }
    setDone((d) => ({ ...d, sessions: `${n} imported` })); setBusy('');
  };
  const memories = async () => { setBusy('memories'); await window.ike.importer.memories(memFiles); setDone((d) => ({ ...d, memories: `${memFiles.length} imported` })); setBusy(''); };
  const personality = async () => { setBusy('personality'); await window.ike.importer.personality(instr.map((x) => x.file), 'From Claude Code'); setDone((d) => ({ ...d, personality: 'made' })); setBusy(''); };
  return (
    <>
      <h1>Bring your stuff</h1>
      <p className="lead">Already using Claude Code (the CLI or the Claude app's Code tab)? Your threads keep going here on the same sessions, and your memories and instructions can come along.</p>
      <div className="su-list">
        <div className="su-row">
          <Icon name="code" size={20} />
          <div><b>Claude Code sessions</b><span>{checks?.sessions ? `${checks.sessions} found on this PC` : 'None found on this PC'}</span></div>
          {done.sessions ? <span className="su-ok"><Icon name="check" size={14} />{done.sessions}</span>
            : <button className="btn small" disabled={!checks?.sessions || !!busy} onClick={sessions}>{busy === 'sessions' ? 'Importing...' : 'Import all'}</button>}
        </div>
        <div className="su-row">
          <Icon name="sparkle" size={20} />
          <div><b>Memories</b><span>{mems == null ? 'Looking...' : memFiles.length ? `${memFiles.length} Claude Code memory files` : 'Nothing new to import'}</span></div>
          {done.memories ? <span className="su-ok"><Icon name="check" size={14} />{done.memories}</span>
            : <button className="btn small" disabled={!memFiles.length || !!busy} onClick={memories}>{busy === 'memories' ? 'Importing...' : 'Import'}</button>}
        </div>
        <div className="su-row">
          <Icon name="palette" size={20} />
          <div><b>Personality</b><span>{instr.length ? `From your CLAUDE.md${instr.length > 1 ? ' and output styles' : ''}` : 'No CLAUDE.md or output styles found'}</span></div>
          {done.personality ? <span className="su-ok"><Icon name="check" size={14} />Made</span>
            : <button className="btn small" disabled={!instr.length || !!busy} onClick={personality}>{busy === 'personality' ? 'Making...' : 'Make one'}</button>}
        </div>
      </div>
      <p className="su-small">You can pick single sessions and memories later in Settings.</p>
    </>
  );
}

function Browser({ checks, settings, saveSettings }) {
  const opt = (id, title, body, disabled) => (
    <button className={'su-opt' + ' on'} disabled={disabled} onClick={() => {}}>
      <b>{title}</b><span>{body}</span>
    </button>
  );
  return (
    <>
      <h1>A browser for your agents</h1>
      <p className="lead">Agents can open pages, read them, click and type for you. They use a real browser with its own saved logins, and they never type passwords: they ask you to log in yourself.</p>
      <div className="su-opts">
        {opt('builtin', 'Hearth Browser', 'Built in. A separate window with its own logins. The Browser button at the top opens it.')}
      </div>
    </>
  );
}

function Overview({ checks }) {
  const [url, setUrl] = useState('');
  const [page, setPage] = useState('');
  const [added, setAdded] = useState([]);
  const [err, setErr] = useState('');
  const [dash, setDash] = useState(null);
  useEffect(() => { window.ike.dash.get().then(setDash); }, [added]);
  const fromAccount = checks?.account && dash && dash.layout.widgets.some((w) => w.type !== 'hero' && w.type !== 'welcome');
  const addSite = async () => {
    let u = url.trim(); if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    try {
      const name = new URL(u).hostname.replace(/^www\./, '');
      const cur = dash.layout.widgets.find((w) => w.id === 'sites');
      await window.ike.dash.put({ id: 'sites', type: 'checks', title: 'Websites', size: 'main', config: { checks: [...(cur?.config.checks || []), { name, kind: 'http', target: u }] } });
      setAdded([...added, name]); setUrl(''); setErr('');
    } catch (e) { setErr(errText(e)); }
  };
  const addPage = async () => {
    try {
      const u = page.trim();
      await window.ike.dash.put({ type: 'statuspage', title: new URL(u).hostname, size: 'main', config: { url: u } });
      setAdded([...added, 'status page']); setPage(''); setErr('');
    } catch (e) { setErr(errText(e)); }
  };
  return (
    <>
      <h1>Your Overview</h1>
      <p className="lead">The first tab is a page your agent builds and keeps up to date: websites and servers it checks itself (with popups when something goes down), status pages, your projects, and small widgets it writes. Just ask it, or start it off here.</p>
      {fromAccount && <div className="su-note"><Icon name="check" size={14} />Your Overview came along from your Nookara account.</div>}
      <div className="su-list">
        <div className="su-row">
          <Icon name="activity" size={20} />
          <div><b>Watch a website</b><span>Checked every minute</span></div>
          <span className="su-key"><input className="input" placeholder="example.com" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && url.trim() && addSite()} /><button className="btn small ghost" disabled={!url.trim()} onClick={addSite}>Add</button></span>
        </div>
        <div className="su-row">
          <Icon name="server" size={20} />
          <div><b>Add a status page</b><span>Its JSON address (Statuspage /api/v2/summary.json, or an Ike Status /api/status)</span></div>
          <span className="su-key"><input className="input" placeholder="https://status.example.com/api/v2/summary.json" value={page} onChange={(e) => setPage(e.target.value)} /><button className="btn small ghost" disabled={!/^https?:\/\//.test(page.trim())} onClick={addPage}>Add</button></span>
        </div>
      </div>
      {!!added.length && <div className="su-note"><Icon name="check" size={14} />Added {added.join(', ')}.</div>}
      {err && <div className="m-error">{err}</div>}
    </>
  );
}

export default function Setup({ settings, saveSettings, onDone }) {
  const [step, setStep] = useState(0);
  const [checks, setChecks] = useState(null);
  const refresh = () => window.ike.setup.checks().then(setChecks, () => {});
  useEffect(() => window.ike.onAccount(refresh), []);
  const [id] = STEPS[step];
  // loading (the loader, while your sessions and checks load) -> intro (plays in full) -> setup
  const [phase, setPhase] = useState('loading');
  const intro = phase !== 'setup';
  const setIntro = (on) => { if (!on) setPhase('setup'); };
  const [muted, setMutedState] = useState(false);
  const [noMusic, setNoMusic] = useState(music.isMissing());
  useEffect(() => { const f = () => setNoMusic(true); window.addEventListener('setup-music-missing', f); return () => window.removeEventListener('setup-music-missing', f); }, []);
  useEffect(() => {
    const soft = (p) => p.catch(() => null);
    Promise.all([
      soft(window.ike.setup.checks()).then((c) => c && setChecks(c)),
      soft(window.ike.importer.sessions()).then((l) => { pre.sessions = l; }),
      soft(window.ike.importer.sources()).then((l) => { pre.sources = l; }),
      new Promise((r) => setTimeout(r, 900)), // long enough that the loader doesn't just flicker
    ]).then(() => { setPhase('intro'); music.start(); });
  }, []);
  useEffect(() => {
    if (phase !== 'intro') return;
    const t = setTimeout(() => setPhase('setup'), 12000); // backstop; normally the intro ends itself (onAnimationEnd)
    return () => clearTimeout(t);
  }, [phase]);
  const toggleMute = () => { music.setMuted(!muted); setMutedState(!muted); };
  const [leaving, setLeaving] = useState(false);
  const finish = async () => { music.stop(); setLeaving(true); await window.ike.setup.done(); setTimeout(onDone, 520); };
  const props = { checks, refresh, settings, saveSettings };
  return (
    phase === 'loading' ? <div className="boot"><Loader label="Getting Hearth ready" /></div> :
    <div className={'setup' + (intro ? ' intro' : '') + (leaving ? ' leaving' : '')}>
      <Wallpaper />
      {intro && (
        <div className="su-intro" onAnimationEnd={(e) => { if (e.animationName === 'su-intro-out') setIntro(false); }}>
          <div className="su-burst" />
          <div className="su-intro-mark"><Mark size={96} /></div>
          <h1 className="su-intro-name">{'Hearth'.split('').map((c, i) => <span key={i} style={{ animationDelay: (0.75 + i * 0.07) + 's' }}>{c}</span>)}</h1>
          <p className="su-intro-tag">Your agents, your projects, one warm place.</p>
        </div>
      )}
      <header className="top su-top">
        <div className="brand"><Mark />Hearth</div>
        <div className="su-steps">{STEPS.map(([sid, label], i) => <span key={sid} className={i === step ? 'on' : i < step ? 'done' : ''}>{label}</span>)}</div>
        {!noMusic && <button className="su-mute" aria-label={muted ? 'Play music' : 'Mute music'} title={muted ? 'Play music' : 'Mute music'} onClick={toggleMute}><Icon name={muted ? 'volumeOff' : 'volume'} size={15} /></button>}
        <div className="winbtns">
          <button aria-label="Minimize" onClick={() => window.ike.win.min()}><Icon name="minus" /></button>
          <button aria-label="Maximize" onClick={() => window.ike.win.max()}><Icon name="square" /></button>
          <button aria-label="Close" className="x" onClick={() => window.ike.win.close()}><Icon name="x" /></button>
        </div>
      </header>
      <div className="su-body">
        <div className="su-card" key={id}>
          {id === 'welcome' && (
            <>
              <div className="su-hero"><Mark size={56} /></div>
              <h1>Welcome to Hearth</h1>
              <p className="lead">An AI coding app for your PC. Run Claude Code, Codex or any API model on your projects, let agents hand work to each other, give them a real browser, and keep an Overview they build for you.</p>
              <p className="su-small">Takes about a minute. Everything here can be changed later in Settings.</p>
              <p className="su-small">Hearth sends anonymous usage stats and crash reports so bugs get fixed. Nothing that says who you are. Turn them off any time in Settings, Privacy.</p>
            </>
          )}
          {id === 'account' && <Account {...props} />}
          {id === 'agents' && <Agents {...props} />}
          {id === 'import' && <Import {...props} />}
          {id === 'browser' && <Browser {...props} />}
          {id === 'overview' && <Overview {...props} />}
          <div className="su-nav">
            {step > 0 && <button className="btn ghost" onClick={() => setStep(step - 1)}><Icon name="left" size={14} />Back</button>}
            <span style={{ flex: 1 }} />
            {step > 0 && step < STEPS.length - 1 && <button className="btn ghost" onClick={() => setStep(step + 1)}>{step === 1 ? 'Skip for now' : 'Skip'}</button>}
            {step < STEPS.length - 1
              ? <button className="btn" onClick={() => setStep(step + 1)}>{step === 0 ? 'Get started' : 'Next'}<Icon name="right" size={14} /></button>
              : <button className="btn" onClick={finish}>Open Hearth<Icon name="right" size={14} /></button>}
          </div>
        </div>
      </div>
    </div>
  );
}
