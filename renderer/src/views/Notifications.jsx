// Settings > Notifications: what pops up, when, and for which services.
import { useState } from 'react';
import Icon from '../icons.jsx';

export function Switch({ on, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} className={'switch' + (on ? ' on' : '')} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

const GROUPS = [
  { name: 'Status checks and pages', kinds: [
    ['serviceDown', 'A service goes down', 'Batched when several go down at once.'],
    ['serviceUp', 'A service comes back up'],
    ['degraded', 'A service is slow or having trouble'],
    ['maintenance', 'Maintenance starts or ends'],
  ] },
  { name: 'Code', kinds: [
    ['codeNeedsYou', 'An agent needs your OK'],
    ['codeDone', 'An agent finishes its turn'],
    ['codeError', 'An agent hits an error'],
  ] },
];
const TESTS = [['serviceDown', 'Down'], ['serviceUp', 'Back up'], ['codeNeedsYou', 'Needs you']];

export default function Notifications({ settings, saveSettings, status }) {
  const n = settings.notify;
  const [openCat, setOpenCat] = useState({});
  const save = (patch) => saveSettings({ notify: { ...n, ...patch } });
  const setKind = (k, v) => save({ kinds: { ...n.kinds, [k]: v } });
  const muted = new Set(n.mutedServices);
  const toggleMute = (id) => save({ mutedServices: muted.has(id) ? n.mutedServices.filter((x) => x !== id) : [...n.mutedServices, id] });
  const paused = n.pausedUntil > Date.now();

  return (
    <>
      <h1 style={{ margin: 0, fontSize: 20 }}>Notifications</h1>
      <div className="card nrow-card">
        <div className="nrow"><div><b>Show popups</b><span>Little cards in the bottom-right corner of your screen.</span></div><Switch on={n.enabled} onChange={(v) => save({ enabled: v })} label="Show popups" /></div>
        <div className="nrow"><div><b>Play a sound</b><span>A soft blip, lower when something breaks.</span></div><Switch on={n.sound} onChange={(v) => save({ sound: v })} label="Play a sound" /></div>
        <div className="nrow"><div><b>Also while Hearth is in front</b><span>Code popups never show while you're looking at the app.</span></div><Switch on={n.whenFocused} onChange={(v) => save({ whenFocused: v })} label="Also while in front" /></div>
        <div className="nrow"><div><b>Keep running in the tray</b><span>Closing the window hides it so popups keep coming. Quit from the tray icon.</span></div><Switch on={settings.closeToTray} onChange={(v) => saveSettings({ closeToTray: v })} label="Keep running in the tray" /></div>
        <div className="nrow"><div><b>Stay on screen for</b><span>Hovering a popup pauses it.</span></div>
          <select className="input" value={n.seconds} onChange={(e) => save({ seconds: Number(e.target.value) })} style={{ width: 110 }}>
            {[5, 8, 12, 20, 30].map((s) => <option key={s} value={s}>{s} seconds</option>)}
          </select></div>
        <div className="nrow"><div><b>{paused ? `Paused until ${new Date(n.pausedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Pause for a while'}</b><span>Also in the tray icon's menu.</span></div>
          {paused ? <button className="btn ghost small" onClick={() => save({ pausedUntil: 0 })}>Resume</button>
            : <div style={{ display: 'flex', gap: 6 }}>{[[1, '1 h'], [4, '4 h'], [12, '12 h']].map(([h, l]) => <button key={h} className="btn ghost small" onClick={() => save({ pausedUntil: Date.now() + h * 3600000 })}>{l}</button>)}</div>}
        </div>
      </div>

      <div className="card nrow-card">
        <div className="kicker" style={{ marginBottom: 4 }}>Working overlay</div>
        <div className="nrow"><div><b>Corner of the screen</b><span>A small card for each agent that is working or needs you. It fades away when none are.</span></div>
          <select className="input" value={settings.overlayCorner || 'bottom-right'} onChange={(e) => saveSettings({ overlayCorner: e.target.value })} style={{ width: 140 }}>
            {[['off', 'Off'], ['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></div>
        <div className="nrow"><div><b>Hide while Hearth is in front</b><span>You can already see the work in the app.</span></div><Switch on={settings.overlayHideFocused !== false} onChange={(v) => saveSettings({ overlayHideFocused: v })} label="Hide while Hearth is in front" /></div>
      </div>

      <div className="card nrow-card">
        <div className="nrow"><div><b>Quiet hours</b><span>No popups in this window each day.</span></div><Switch on={n.quiet.on} onChange={(v) => save({ quiet: { ...n.quiet, on: v } })} label="Quiet hours" /></div>
        {n.quiet.on && (
          <div className="nrow reveal" style={{ gap: 14, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <label className="field">From<input type="time" value={n.quiet.from} onChange={(e) => save({ quiet: { ...n.quiet, from: e.target.value } })} /></label>
            <label className="field">To<input type="time" value={n.quiet.to} onChange={(e) => save({ quiet: { ...n.quiet, to: e.target.value } })} /></label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
              <Switch on={n.quiet.letDownThrough} onChange={(v) => save({ quiet: { ...n.quiet, letDownThrough: v } })} label="Still tell me when something goes down" />
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>Still tell me when something goes down</span></label>
          </div>
        )}
      </div>

      {GROUPS.map((g) => (
        <div className="card nrow-card" key={g.name}>
          <div className="kicker" style={{ marginBottom: 4 }}>{g.name}</div>
          {g.kinds.map(([k, label, hint]) => (
            <div className="nrow" key={k}><div><b>{label}</b>{hint && <span>{hint}</span>}</div><Switch on={n.kinds[k]} onChange={(v) => setKind(k, v)} label={label} /></div>
          ))}
        </div>
      ))}

      <div className="card nrow-card">
        <div className="kicker" style={{ marginBottom: 4 }}>Services to hear about</div>
        <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 6 }}>Switch one off to never get popups for it. {muted.size ? `${muted.size} muted.` : ''}</div>
        {!status && <div style={{ color: 'var(--dim)' }}>Loading services...</div>}
        {status?.categories.map((cat) => {
          const off = cat.components.filter((c) => muted.has(c.id)).length;
          return (
            <div key={cat.id} className="ncat">
              <button className="ncat-h" aria-expanded={!!openCat[cat.id]} onClick={() => setOpenCat({ ...openCat, [cat.id]: !openCat[cat.id] })}>
                <Icon name="right" size={13} className={openCat[cat.id] ? 'turned' : ''} />{cat.name}
                <span>{off ? `${off} muted` : 'all on'}</span>
              </button>
              {openCat[cat.id] && (
                <div className="reveal">
                  {cat.components.map((c) => (
                    <div className="nrow small" key={c.id}><div><b>{c.name}</b></div><Switch on={!muted.has(c.id)} onChange={() => toggleMute(c.id)} label={c.name} /></div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="kicker" style={{ marginBottom: 10 }}>Try one</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {TESTS.map(([k, l]) => <button key={k} className="btn ghost small" onClick={() => window.ike.testNotify(k)}><Icon name="zap" size={13} />{l}</button>)}
        </div>
      </div>
    </>
  );
}
