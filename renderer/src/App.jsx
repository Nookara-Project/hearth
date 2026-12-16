import { Component, useEffect, useState } from 'react';
import Mark from './mark.jsx';
import Icon from './icons.jsx';
import Code from './views/Code.jsx';
import Overview from './views/Overview.jsx';
import Settings from './views/Settings.jsx';
import Setup from './views/Setup.jsx';
import { applyAccent, effectiveAccent } from './accent.js';
import { Rays } from './pride.jsx';
import { HeaderUser } from './usermenu.jsx';
import BootLoader from './BootLoader.jsx';
import Wallpaper from './wallpaper.jsx';
import { RemotePill, RemotePrompt, useRemote } from './views/Remote.jsx';
import Devices from './views/Devices.jsx';
import { CloudMemoriesAsk } from './cloud-memories.jsx';

const TABS = [
  { id: 'overview', label: 'Overview', icon: 'dashboard' },
  { id: 'code', label: 'Code', icon: 'code' },
  // (Devices is gone: other devices' and Cloud sessions are in the Code tab now, under their device)
];

// Settings as a popup over the app (opened from the user menu or Ctrl+,).
function SettingsModal({ onClose, children }) {
  const [closing, setClosing] = useState(false);
  const close = () => { setClosing(true); setTimeout(onClose, 160); };
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.foot-pop, .hu-pop')) close(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className={'sm-back' + (closing ? ' closing' : '')} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sm" role="dialog" aria-label="Settings">
        <div className="sm-h"><b>Settings</b><button className="sm-x" onClick={close} aria-label="Close settings"><Icon name="x" size={16} /></button></div>
        <div className="sm-body"><Guard tab="settings">{children}</Guard></div>
      </div>
    </div>
  );
}

// Keeps one broken tab from blanking the whole window.
class Guard extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(err, info) { window.ike?.reportCrash?.({ name: 'tab:' + this.props.tab, message: String(err?.message || err), stack: String(err?.stack || '') + '\n' + (info?.componentStack || '') }); }
  componentDidUpdate(prev) { if (prev.tab !== this.props.tab && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><div className="page-in"><div className="card m-error">This tab hit a bug: {String(this.state.error.message || this.state.error)}
      <div><button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => this.setState({ error: null })}>Try again</button></div></div></div></div>;
  }
}

// The Overview's layout and live data, kept fresh by main.
export function useDash() {
  const [dash, setDash] = useState(null);
  useEffect(() => {
    window.ike.dash.get().then(setDash);
    const offL = window.ike.onDashLayout((layout) => setDash((d) => (d ? { ...d, layout } : d)));
    const offD = window.ike.onDashData((data) => setDash((d) => (d ? { ...d, data } : d)));
    const offA = window.ike.onAccount(() => window.ike.dash.get().then(setDash));
    return () => { offL(); offD(); offA(); };
  }, []);
  return dash;
}
// Services grouped like a status page, for the Notifications settings list.
function asStatus(dash) {
  if (!dash) return null;
  const cats = new Map();
  for (const c of dash.data.components || []) {
    if (!cats.has(c.cat)) cats.set(c.cat, { id: c.cat, name: c.cat, components: [] });
    cats.get(c.cat).components.push(c);
  }
  return { categories: [...cats.values()] };
}

// ?shot=overview: just the Overview, drawn off-screen so an agent can see its own layout.
const SHOT = new URLSearchParams(location.search).get('shot');

export default function App() {
  const [tab, setTab] = useState('overview');
  const [focusThread, setFocusThread] = useState(null);
  const [focusSection, setFocusSection] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = (section) => { window.ike.track?.('settings_open', { section: section || 'settings' }); if (section && section !== 'settings') setFocusSection({ id: section, at: Date.now() }); setSettingsOpen(true); };
  useEffect(() => {
    const key = (e) => { if (e.ctrlKey && e.key === ',') { e.preventDefault(); setSettingsOpen(true); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const [settings, setSettings] = useState(null);
  const remote = useRemote();
  const showDevices = !!settings?.remoteControl && !!remote?.signedIn;
  useEffect(() => { if (tab === 'devices') setTab('code'); }, [tab]);
  const [toast, setToast] = useState('');
  const dash = useDash();
  const [draft, setDraft] = useState(null);
  const [update, setUpdate] = useState(null);
  useEffect(() => { window.ike.update.get().then(setUpdate); return window.ike.onUpdate(setUpdate); }, []);
  const onDraft = (d) => { setDraft({ ...d, at: Date.now() }); setTab('code'); };
  const onThread = (id) => { setFocusThread({ id, at: Date.now() }); setTab('code'); };

  useEffect(() => { window.ike.settings.get().then(setSettings); }, []);
  useEffect(() => window.ike.onToast((m) => { setToast(m); setTimeout(() => setToast(''), 7000); }), []);
  const accent = effectiveAccent(settings);
  useEffect(() => { if (settings) applyAccent(accent); }, [accent, !!settings]);
  const pride = !!settings && settings.wallpaper !== false && settings.wallpaperStyle === 'pride';
  useEffect(() => { if (pride) document.documentElement.dataset.bg = 'pride'; else delete document.documentElement.dataset.bg; }, [pride]);
  useEffect(() => window.ike.onSettings(setSettings), []);
  useEffect(() => window.ike.onNavigate((nav) => {
    if (nav?.tab === 'settings' || (nav?.section && !nav?.tab)) { openSettings(nav.section); return; }
    if (nav?.tab) setTab(nav.tab);
    if (nav?.threadId) setFocusThread({ id: nav.threadId, at: Date.now() });
  }), []);

  const saveSettings = async (patch) => setSettings(await window.ike.settings.set(patch));
  const comps = dash?.data.components || [];
  const bad = comps.filter((c) => c.status !== 'up' && c.status !== 'maintenance').length;
  const overall = !comps.length ? '' : comps.some((c) => c.status === 'down') ? 'down' : bad ? 'degraded' : 'up';
  if (!settings) return <BootLoader />;
  if (SHOT === 'overview') return (
    <div className={'app shot' + (!settings.wallpaper ? ' no-wall' : '')}>
      {pride ? <Rays flag={settings.prideFlag} /> : settings.wallpaper !== false && <Wallpaper />}
      <div className="body"><div className="view"><Overview dash={dash} onDraft={() => {}} onThread={() => {}} toast={() => {}} /></div></div>
    </div>
  );
  if (settings && !settings.setupDone) return <Setup settings={settings} saveSettings={saveSettings} onDone={() => setSettings({ ...settings, setupDone: true })} />;

  return (
    <div className={'app' + (settings && !settings.wallpaper ? ' no-wall' : '')}>
      {pride ? <Rays flag={settings.prideFlag} /> : settings?.wallpaper !== false && <Wallpaper />}
      <header className="top">
        <div className="brand"><Mark />Hearth</div>
        <nav className="nav">
          {TABS.filter((t) => !t.remote || showDevices).map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} />{t.label}
            </button>
          ))}
        </nav>
        <button className="topbtn" onClick={() => window.ike.openLauncher()} title="Quick prompt"><Icon name="sparkle" size={14} /><span>Ask</span><kbd>{(settings?.launcherKey || '').replace(/Control/g, 'Ctrl').replace(/\+/g, ' ')}</kbd></button>
        <button className="topbtn" onClick={() => window.ike.openBrowser()} title="Hearth Browser, the built-in browser (its logins are saved)"><Icon name="globe" size={14} /><span>Browser</span></button>
        {update?.status === 'ready' && <button className="pill upd" onClick={() => window.ike.update.install()} title={`Version ${update.version} is downloaded. Restart to use it.`}><Icon name="download" size={13} />Restart to update</button>}
        {!!comps.length && (
          <button className="pill" onClick={() => setTab('overview')}>
            <span className={'dot ' + overall} />
            {bad ? `${bad} of ${comps.length} not up` : `${comps.length} services up`}
          </button>
        )}
        <RemotePill onOpen={() => openSettings('remote')} />
        <HeaderUser openSettings={openSettings} />
        <div className="winbtns">
          <button aria-label="Minimize" onClick={() => window.ike.win.min()}><Icon name="minus" /></button>
          <button aria-label="Maximize" onClick={() => window.ike.win.max()}><Icon name="square" /></button>
          <button aria-label="Close" className="x" onClick={() => window.ike.win.close()}><Icon name="x" /></button>
        </div>
      </header>
      <div className="body"><Guard tab={tab}>
        <div className="view" key={tab}>
        {settings && tab === 'code' && <Code settings={settings} saveSettings={saveSettings} focusThread={focusThread} draft={draft} openSettings={openSettings} />}
        {settings && tab === 'devices' && showDevices && <Devices />}
        {tab === 'overview' && <Overview dash={dash} onDraft={onDraft} onThread={onThread} toast={(m) => { setToast(m); setTimeout(() => setToast(''), 7000); }} />}
        </div>
      </Guard></div>
      {settings && settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)}><Settings settings={settings} saveSettings={saveSettings} status={asStatus(dash)} focusSection={focusSection} /></SettingsModal>}
      <RemotePrompt settings={settings} />
      <CloudMemoriesAsk settings={settings} />
      {toast && <div className="toast" role="alert">{toast}</div>}
    </div>
  );
}
