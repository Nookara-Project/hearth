import { useEffect, useState } from 'react';
import Icon from '../icons.jsx';
import { useUpdate, updateText } from '../usermenu.jsx';
import ProviderIcon from '../provider-icons.jsx';
import { PERMS } from '../dropdown.jsx';
import { LEVELS } from '../composer-extras.jsx';
import Notifications, { Switch } from './Notifications.jsx';
import { FLAGS } from '../flags.js';
import { ImportSection, BrainSection } from './Brain.jsx';
import { RemoteSection } from './Remote.jsx';

const KEYS = [
  { id: 'anthropic', name: 'Anthropic API', detail: 'Pay per token. Fallback when the Claude sub runs out.', ph: 'sk-ant-...' },
  { id: 'openai', name: 'OpenAI API', detail: 'GPT models without Codex.', ph: 'sk-...' },
  { id: 'openrouter', name: 'OpenRouter', detail: 'One key for lots of models.', ph: 'sk-or-...' },
  { id: 'nkai', name: 'Ollama', detail: 'Your own Ollama, or any OpenAI-compatible server (address below). A key only if it needs one.', ph: 'optional' },
];


function ClearCookies() {
  const [armed, setArmed] = useState(false);
  return <button className={'btn ghost small' + (armed ? ' warn' : '')} onClick={async () => {
    if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
    setArmed(false); await window.ike.clearBrowser();
  }}><Icon name="trash" size={13} />{armed ? 'Sign out of everything?' : 'Clear logins'}</button>;
}

// Click, then press the shortcut you want.
function HotkeyInput({ value, onSave }) {
  const [rec, setRec] = useState(false);
  const [err, setErr] = useState('');
  const show = (v) => (v || 'Off').replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ');
  return (
    <>
      <button type="button" className={'input hotkey' + (rec ? ' rec' : '')} onClick={() => { setRec(true); setErr(''); }} onBlur={() => setRec(false)}
        onKeyDown={async (e) => {
          if (!rec) return;
          e.preventDefault();
          if (e.key === 'Escape') { setRec(false); return; }
          if (e.key === 'Backspace') { setRec(false); await onSave(''); return; }
          if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
          const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
          if (!mods.length) { setErr('Use at least one of Ctrl, Alt or Shift'); return; }
          const k = e.code === 'Space' ? 'Space' : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : /^F\d+$/.test(e.key) ? e.key : e.key.length === 1 ? e.key.toUpperCase() : e.key;
          setRec(false);
          const r = await onSave([...mods, k].join('+'));
          if (r && !r.ok) setErr(r.error);
        }}>{rec ? 'Press keys... (Backspace = off)' : show(value)}</button>
      {err && <span style={{ color: 'var(--down)', fontSize: 12 }}>{err}</span>}
    </>
  );
}

function KeyRow({ k, status, onSave }) {
  const [val, setVal] = useState('');
  const [editing, setEditing] = useState(false);
  const s = status[k.id] || {};
  return (
    <div className="krow">
      <ProviderIcon id={k.id} size={18} /><div style={{ flex: 1, minWidth: 200 }}><div style={{ fontWeight: 600 }}>{k.name}</div><div style={{ fontSize: 12, color: 'var(--muted)' }}>{k.detail}</div></div>
      {editing ? (
        <>
          <input className="input" type="password" autoFocus value={val} placeholder={k.ph} aria-label={k.name + ' key'} onChange={(e) => setVal(e.target.value)} style={{ width: 260 }} />
          <button className="btn small" disabled={!val} onClick={async () => { await onSave(k.id, val.trim()); setVal(''); setEditing(false); }}>Save</button>
          <button className="btn ghost small" onClick={() => { setVal(''); setEditing(false); }}>Cancel</button>
        </>
      ) : (
        <>
          <span style={{ font: '12px var(--mono)', color: 'var(--muted)', minWidth: 140 }}>{s.set ? s.hint : 'not set'}</span>
          <button className="btn ghost small" onClick={() => setEditing(true)}><Icon name="key" size={13} />{s.set ? 'Replace' : 'Add key'}</button>
          {s.set && <button className="btn ghost small" onClick={() => onSave(k.id, '')}>Remove</button>}
        </>
      )}
    </div>
  );
}

// Nookara account: what syncs, and a way back into setup.
function AccountSection({ saveSettings }) {
  const [a, setA] = useState(undefined);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { window.ike.account.get().then(setA); return window.ike.onAccount(setA); }, []);
  const run = async (what, fn) => { setBusy(what); setErr(''); try { await fn(); } catch (e) { setErr(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } setBusy(''); };
  return (
    <>
      <h1 style={{ margin: 0, fontSize: 20 }}>Account</h1>
      <p className="lead">Signing in with Nookara saves your Overview, personalities, memories and preferences to your account, so every PC you sign in on gets the same Hearth. API keys and logins stay on this PC.</p>
      <div className="card">
        {a === undefined ? <div className="muted-line">Loading...</div> : a ? (
          <div className="su-who" style={{ margin: 0 }}>
            {a.user.pfp_url ? <img src={a.user.pfp_url} alt="" /> : <span className="su-ava">{a.user.display_name[0]}</span>}
            <div><b>{a.user.display_name}</b><span>@{a.user.username} · {a.syncError ? 'sync failed: ' + a.syncError : a.syncedAt ? 'synced ' + new Date(a.syncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'syncing...'}</span></div>
            <button className="btn small ghost" disabled={!!busy} onClick={() => run('sync', () => window.ike.account.sync())}><Icon name="refresh" size={13} />{busy === 'sync' ? 'Syncing...' : 'Sync now'}</button>
            <button className="btn small ghost" disabled={!!busy} onClick={() => run('out', () => window.ike.account.signOut())}>Sign out</button>
          </div>
        ) : (
          busy === 'in' ? (
            <div className="su-wait">
              <Icon name="loader" size={16} className="spin" />
              <div><b>Finish signing in in your browser</b><span>Approve Hearth on Nookara, and when your browser asks to open Hearth, say yes.</span></div>
              <button className="btn ghost small" onClick={() => window.ike.account.cancel()}>Cancel</button>
            </div>
          ) : <button className="btn" disabled={!!busy} onClick={() => run('in', () => window.ike.account.signIn())}><Icon name="key" size={14} />Sign in with Nookara</button>
        )}
        {err && <div className="m-error" style={{ marginTop: 10 }}>{err}</div>}
      </div>
      <div className="card nrow-card">
        <div className="nrow"><div><b>Run setup again</b><span>Sign in, connect agents, import from Claude Code, pick a browser.</span></div>
          <button className="btn small ghost" onClick={() => saveSettings({ setupDone: false })}>Open setup</button></div>
      </div>
    </>
  );
}

// Anonymous usage stats and crash reports: on by default, both can be turned off here.
function PrivacySection({ settings, saveSettings }) {
  const [info, setInfo] = useState(null);
  useEffect(() => { window.ike.telemetry.info().then(setInfo); }, []);
  return (
    <>
      <h1 style={{ margin: 0, fontSize: 20 }}>Privacy</h1>
      <p className="lead" style={{ margin: '4px 0 0', color: 'var(--muted)' }}>Hearth sends a little anonymous information back so bugs get found and fixed. Nothing in it says who you are.</p>
      <div className="card nrow-card">
        <div className="nrow"><div><b>Usage stats</b><span>Which parts of Hearth get used: opening the app, starting threads, which provider and model ran them, how long a turn took. Never what you type, file names, folders, links or keys.</span></div>
          <Switch on={settings.analytics !== false} onChange={(v) => saveSettings({ analytics: v })} label="Usage stats" /></div>
        <div className="nrow"><div><b>Crash reports</b><span>When something breaks: the error and where in Hearth's code it happened, with your user folder blanked out.</span></div>
          <Switch on={settings.crashReports !== false} onChange={(v) => saveSettings({ crashReports: v })} label="Crash reports" /></div>
      </div>
      <div className="card nrow-card">
        <div className="nrow"><div><b>Anonymous install id</b><span>A random number made on this PC so stats can tell installs apart. It isn't linked to your Nookara or Claude account. Making a new one starts you fresh.</span>
          {info && <code style={{ marginTop: 6, display: 'inline-block' }}>{info.installId}</code>}</div>
          <button className="btn ghost small" onClick={async () => setInfo(await window.ike.telemetry.reset())}><Icon name="refresh" size={13} />New id</button></div>
      </div>
      <p style={{ color: 'var(--dim)', fontSize: 12.5 }}>Also sent with each report: the Hearth version, Windows version and your language setting. Reports go to ikelene.net and nowhere else. The server notes which country a report came from, nothing more precise, and never keeps your IP address.</p>
    </>
  );
}

export default function Settings({ settings, saveSettings, status, focusSection }) {
  const [section, setSection] = useState('providers');
  useEffect(() => { if (focusSection?.id) setSection(focusSection.id); }, [focusSection]);
  useEffect(() => { window.ike.track?.('settings_section', { section }); }, [section]);
  const [detect, setDetect] = useState({});
  const [secrets, setSecrets] = useState({});
  const [providers, setProviders] = useState({});
  useEffect(() => {
    const load = () => { window.ike.providers.detect().then(setDetect); window.ike.secrets.status().then(setSecrets); window.ike.providers.list().then(setProviders); };
    load();
    const t = setInterval(() => window.ike.providers.detect().then(setDetect), 4000); // notices an install or sign-in in another window
    return () => clearInterval(t);
  }, []);
  const saveKey = async (id, v) => setSecrets(await window.ike.secrets.set(id, v));
  const cc = detect['claude-code'] || {};
  const cx = detect.codex || {};
  const defProv = providers[settings.defaultProvider];

  return (
    <>
      <nav className="settings-nav">
        {[['account', 'Account'], ['remote', 'Remote control'], ['providers', 'Providers'], ['brain', 'Memory & personality'], ['import', 'Import from Claude Code'], ['notifications', 'Notifications'], ['appearance', 'Appearance'], ['projects', 'Projects'], ['privacy', 'Privacy'], ['general', 'General']].map(([id, l]) => (
          <button key={id} className={section === id ? 'on' : ''} onClick={() => setSection(id)}>{l}</button>
        ))}
      </nav>
      <div className="page">
        <div className="page-in" style={{ maxWidth: 960, margin: 0, padding: '24px 28px 40px' }}>
          {section === 'account' && <AccountSection saveSettings={saveSettings} />}
          {section === 'remote' && <RemoteSection settings={settings} />}
          {section === 'privacy' && <PrivacySection settings={settings} saveSettings={saveSettings} />}
          {section === 'providers' && (
            <>
              <div style={{ paddingBottom: 12, borderBottom: '1px solid var(--line)' }}>
                <h1 style={{ margin: 0, fontSize: 20 }}>Providers</h1>
                <p style={{ margin: '4px 0 0', color: 'var(--muted)' }}>Hearth doesn't run models itself. It drives the coding CLIs you're signed in to, or calls an API with your own key.</p>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>What new sessions start with (provider, model, permissions, effort, folder) is in <a href="#" onClick={(e) => { e.preventDefault(); setSection('general'); }}>General</a>.</p>

              <div className="kicker" style={{ marginTop: 6 }}>Coding agents · through their CLI</div>
              <div className="card prov">
                <span className="av"><ProviderIcon id="claude-code" size={20} /></span>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 650, fontSize: 14.5 }}>Claude Code
                    <span className={'chip ' + (cc.signedIn ? 'ok' : 'bad')}>{cc.installed === false ? 'Not installed' : cc.signedIn ? 'Signed in' : 'Not signed in'}</span></div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Uses your Claude subscription through the Claude Agent SDK, with your CLAUDE.md, settings and MCP servers. Every tool call can stop for your OK.</div>
                </div>
                {cc.installed === false ? <button className="btn small" onClick={() => window.ike.claudeInstall()}><Icon name="download" size={13} />Install Claude Code</button>
                  : !cc.signedIn ? <button className="btn small" onClick={() => window.ike.claudeLogin()}><Icon name="user" size={13} />Sign in</button> : null}
              </div>
              <div className="card prov">
                <span className="av"><ProviderIcon id="codex" size={20} /></span>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 650, fontSize: 14.5 }}>Codex
                    <span className={'chip ' + (cx.installed ? 'ok' : 'bad')}>{cx.installed ? 'Installed' : 'Not installed'}</span></div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Uses your ChatGPT subscription after <code>codex login</code>. It can't stop mid-run to ask, so permissions pick its sandbox: Supervised is read-only, Auto-accept edits can write in the project, Full access has no sandbox.</div>
                  <div style={{ font: '12px var(--mono)', color: 'var(--dim)', marginTop: 3 }}>{cx.detail}</div>
                </div>
              </div>

              <div className="kicker" style={{ marginTop: 6 }}>API keys and local models · the built-in agent</div>
              <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
                {KEYS.map((k) => <KeyRow key={k.id} k={k} status={secrets} onSave={saveKey} />)}
                <label className="field" style={{ padding: '10px 0 6px' }}>Ollama address
                  <input value={settings.ollamaUrl || ''} placeholder="http://localhost:11434/v1" onChange={(e) => saveSettings({ ollamaUrl: e.target.value })} /></label>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--dim)' }}>Keys are encrypted with Windows (DPAPI) and stay on this PC. The window never sees them.</p>
            </>
          )}

          {section === 'import' && <ImportSection />}
          {section === 'brain' && <BrainSection />}
          {section === 'notifications' && <Notifications settings={settings} saveSettings={saveSettings} status={status} />}

          {section === 'appearance' && (
            <>
              <h1 style={{ margin: 0, fontSize: 20 }}>Appearance</h1>
              <div className="card nrow-card">
                <div className="nrow"><div><b>Follow my Nookara accent</b><span>{settings.nookaraUser
                    ? <>The profile colour of @{settings.nookaraUser}, checked every 5 minutes.{settings.liveAccent ? ' Right now: ' + settings.liveAccent : ''}</>
                    : 'Sign in under Account to use your Nookara profile colour.'}</span></div>
                  {settings.nookaraUser
                    ? <Switch on={settings.accentSource === 'nookara'} onChange={(v) => { saveSettings({ accentSource: v ? 'nookara' : 'custom' }).then(() => v && window.ike.refreshAccent()); }} label="Follow my Nookara accent" />
                    : <button className="btn small ghost" onClick={() => window.ike.account.signIn()}>Sign in</button>}</div>
                {settings.accentSource === 'nookara' && settings.nookaraUser ? null : (
                  <div className="nrow reveal"><div><b>Accent colour</b></div>
                    <input type="color" value={settings.accent} onChange={(e) => saveSettings({ accent: e.target.value })} style={{ padding: 2, width: 80, height: 32, background: 'none', border: '1px solid var(--line-2)' }} /></div>
                )}
                <div className="nrow"><div><b>Background</b><span>Pride switches the whole app to a light palette on paper with flag stripes.</span></div>
                  <div className="seg" role="radiogroup" aria-label="Background">
                    {[['ribbons', 'Blurred ribbons'], ['pride', 'Pride'], ['none', 'Plain']].map(([id, label]) => {
                      const cur = settings.wallpaper === false ? 'none' : settings.wallpaperStyle === 'pride' ? 'pride' : 'ribbons';
                      return <button key={id} role="radio" aria-checked={cur === id} className={cur === id ? 'on' : ''}
                        onClick={() => saveSettings(id === 'none' ? { wallpaper: false } : { wallpaper: true, wallpaperStyle: id })}>{label}</button>;
                    })}
                  </div></div>
                {settings.wallpaper !== false && settings.wallpaperStyle === 'pride' && (
                  <div className="nrow reveal"><div><b>Flag</b><span>{FLAGS[settings.prideFlag]?.name || FLAGS.soft.name}</span></div>
                    <div className="flags">
                      {Object.entries(FLAGS).map(([id, f]) => (
                        <button key={id} title={f.name} aria-label={f.name} aria-pressed={settings.prideFlag === id} className={settings.prideFlag === id ? 'on' : ''}
                          onClick={() => saveSettings({ prideFlag: id })}>
                          {f.colors.map((c, i) => <i key={i} style={{ background: c }} />)}
                        </button>
                      ))}
                    </div></div>
                )}
              </div>
            </>
          )}

          {section === 'projects' && (
            <>
              <h1 style={{ margin: 0, fontSize: 20 }}>Projects</h1>
              <div className="card">
                {!settings.projects.length && <div style={{ color: 'var(--dim)' }}>No projects yet. Starting a thread adds its folder here.</div>}
                {settings.projects.map((p) => (
                  <div className="krow" key={p.path}>
                    <Icon name="folder" /><div style={{ flex: 1 }}><div style={{ fontWeight: 600 }}>{p.name}</div><div style={{ font: '12px var(--mono)', color: 'var(--dim)' }}>{p.path}</div></div>
                    <button className="btn ghost small" onClick={() => saveSettings({ projects: settings.projects.filter((x) => x.path !== p.path) })}>Remove</button>
                  </div>
                ))}
                <button className="btn ghost small" style={{ marginTop: 10 }} onClick={async () => {
                  const f = await window.ike.pickFolder();
                  if (f && !settings.projects.some((p) => p.path === f)) saveSettings({ projects: [...settings.projects, { path: f, name: f.split(/[\\/]/).pop() }] });
                }}><Icon name="plus" size={13} />Add project</button>
              </div>
            </>
          )}

          {section === 'general' && (
            <>
              <h1 style={{ margin: 0, fontSize: 20 }}>General</h1>
              <UpdatesCard />
              <div className="kicker" style={{ marginTop: 6 }}>New sessions start with</div>
              <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                <label className="field">Provider
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ProviderIcon id={settings.defaultProvider} size={16} />
                  <select style={{ flex: 1 }} value={settings.defaultProvider} onChange={(e) => saveSettings({ defaultProvider: e.target.value, defaultModel: (providers[e.target.value]?.models.find((m) => !m.locked) || providers[e.target.value]?.models[0])?.id || '' })}>
                    {Object.entries(providers).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
                  </select></span></label>
                <label className="field">Model
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ProviderIcon id={settings.defaultProvider} model={settings.defaultModel} size={16} />
                  <select style={{ flex: 1 }} value={settings.defaultModel} onChange={(e) => saveSettings({ defaultModel: e.target.value })}>
                    {(defProv?.models || []).map((m) => <option key={m.id} value={m.id} disabled={!!m.locked}>{m.label}{m.locked ? ' (' + (m.sub || 'locked') + ')' : ''}</option>)}
                  </select></span></label>
                <label className="field">Permissions
                  <select value={settings.defaultPerm} onChange={(e) => saveSettings({ defaultPerm: e.target.value })}>
                    {PERMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select></label>
                <label className="field">Effort
                  <select value={settings.defaultEffort || 'high'} onChange={(e) => saveSettings({ defaultEffort: e.target.value })}>
                    {LEVELS.map((l) => <option key={l[0]} value={l[0]}>{l[1]}{l[0] === 'ultracode' ? ' (Claude Code only)' : ''}</option>)}
                  </select></label>
                <label className="field">Folder
                  <select value={settings.defaultFolder || ''} onChange={(e) => saveSettings({ defaultFolder: e.target.value })}>
                    <option value="">The one you used last</option>
                    {(settings.projects || []).map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
                  </select></label>
                <label className="field">Compact the conversation at
                  <select value={String(settings.autoCompactAt || 0)} onChange={(e) => saveSettings({ autoCompactAt: Number(e.target.value) })}>
                    <option value="0">When the provider decides</option>
                    {[100, 200, 300, 400, 600, 800].map((k) => <option key={k} value={k * 1000}>{k}K tokens</option>)}
                    <option value="1000000">1M tokens</option>
                  </select></label>
              </div>
              <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
                <label className="field">Fold threads into "Older" after
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="number" min={1} max={365} style={{ width: 80 }} value={settings.threadsOlderDays ?? 3}
                      onChange={(e) => saveSettings({ threadsOlderDays: Math.min(365, Math.max(1, Number(e.target.value) || 3)) })} />days without changes</span></label>
                <label className="field">Quick prompt hotkey
                  <HotkeyInput value={settings.launcherKey} onSave={async (k) => { await saveSettings({ launcherKey: k }); return window.ike.setHotkey(); }} /></label>
                <label className="field">Quick prompt model
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ProviderIcon model={settings.launcherModel} size={16} />
                  <select style={{ flex: 1 }} value={settings.launcherModel} onChange={(e) => saveSettings({ launcherModel: e.target.value })}>
                    <option value="claude-haiku-5-5">Haiku 5.5 (fastest)</option><option value="claude-sonnet-5-5">Sonnet 5.5</option><option value="claude-opus-5-5">Opus 5.5</option>
                  </select></span></label>
              </div>
              <div className="card nrow-card">
                <div className="nrow"><div><b>Hearth Browser</b><span>The browser your agents drive. Log in to sites there yourself; cookies are saved and shared with the agents.</span></div>
                  <div style={{ display: 'flex', gap: 6 }}><button className="btn ghost small" onClick={() => window.ike.openBrowser()}><Icon name="globe" size={13} />Open</button>
                    <ClearCookies /></div></div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// Hearth's version, where updates stand, and a button to look right now.
function UpdatesCard() {
  const { u, check } = useUpdate();
  const busy = u?.status === 'checking' || u?.status === 'downloading';
  return (
    <div className="card upd-card">
      <div><b>Updates</b><span>Hearth {u?.current || ''} · looks for updates every 30 minutes, and downloads them quietly. {updateText(u)}</span></div>
      {u?.status === 'ready'
        ? <button className="btn" onClick={() => window.ike.update.install()}><Icon name="download" size={14} />Restart to update</button>
        : <button className="btn ghost" disabled={busy || u?.dev} onClick={check}><Icon name="refresh" size={14} className={busy ? 'spin' : ''} />Check for updates</button>}
    </div>
  );
}
