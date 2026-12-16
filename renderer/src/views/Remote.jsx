// Remote control: Settings section, the one-time offer after sign-in, and the header indicator.
import { useEffect, useState } from 'react';
import Icon from '../icons.jsx';
import { Switch } from './Notifications.jsx';

export function useRemote() {
  const [r, setR] = useState(null);
  useEffect(() => { window.ike.remote.get().then(setR); return window.ike.onRemote(setR); }, []);
  return r;
}

const ago = (t) => {
  if (!t) return 'never';
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString();
};

const STATE = {
  off: 'Off',
  signedout: 'Sign in with Nookara first',
  connecting: 'Connecting...',
  connected: 'Connected',
  error: 'Not connected',
};

export function RemoteSection({ settings }) {
  const r = useRemote();
  const [err, setErr] = useState('');
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);
  const set = async (on) => { setErr(''); try { await window.ike.remote.set(on); } catch (e) { setErr(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } };
  const last = r?.lastActivity || settings.remoteLastAt || 0;
  return (
    <>
      <h1 style={{ margin: 0, fontSize: 20 }}>Remote control</h1>
      <p className="lead">Lets ai.nookara.cc, signed in as you, see and run your Hearth threads on this PC.</p>
      <div className="card nrow-card">
        <div className="nrow">
          <div><b>Allow remote control</b>
            <span>{r && !r.signedIn ? 'Sign in with Nookara under Account to turn this on.' : 'Only the account signed in here can use it. You can turn it off at any time.'}</span></div>
          <Switch on={!!settings.remoteControl} onChange={set} label="Allow remote control" />
        </div>
        {settings.remoteControl && r && (
          <div className="nrow">
            <div><b className="rc-state"><span className={'dot ' + (r.state === 'connected' ? 'up' : r.state === 'error' ? 'down' : 'warn')} />{STATE[r.state] || r.state}{r.state === 'connected' && r.viewers > 0 ? ` · ${r.viewers} viewing` : ''}</b>
              <span>{r.error ? r.error + ' ' : ''}Last remote activity: {ago(last)}.</span></div>
          </div>
        )}
        {err && <div className="m-error" style={{ marginTop: 10 }}>{err}</div>}
      </div>
      <div className="card">
        <b>What the website can do</b>
        <ul className="rc-list">
          <li>See your threads and read them, live</li>
          <li>Send a message to any thread (full-access ones included), start a thread in a project you saved here, stop a turn</li>
          <li>Answer "Needs your OK" questions (allow once, or deny)</li>
        </ul>
        <b>What it can never do</b>
        <ul className="rc-list">
          <li>Change settings, see API keys, or add projects</li>
          <li>Start a thread with full access, or switch a thread to it</li>
          <li>Read files outside what a thread already shows</li>
        </ul>
      </div>
    </>
  );
}

// Offered once after signing in.
export function RemotePrompt({ settings }) {
  const r = useRemote();
  const [gone, setGone] = useState(false);
  if (gone || !r || !r.signedIn || settings.remotePrompted || settings.remoteControl || !settings.setupDone) return null;
  const close = () => { setGone(true); window.ike.remote.dismiss(); };
  return (
    <div className="rc-offer" role="dialog" aria-label="Remote control">
      <Icon name="globe" size={18} />
      <div><b>Control Hearth from ai.nookara.cc?</b>
        <span>Lets ai.nookara.cc, signed in as you, see and run your Hearth threads on this PC. You can change this any time in Settings.</span></div>
      <button className="btn small" onClick={async () => { setGone(true); try { await window.ike.remote.set(true); } catch { window.ike.remote.dismiss(); } }}>Turn on</button>
      <button className="btn ghost small" onClick={close}>Not now</button>
    </div>
  );
}

// In the header while the website is looking at this PC.
export function RemotePill({ onOpen }) {
  const r = useRemote();
  if (!r || r.state !== 'connected' || !r.viewers) return null;
  return (
    <button className="pill rc-pill" onClick={onOpen} title="ai.nookara.cc is connected to this PC. Click to manage it.">
      <span className="dot accent" />Remote session
    </button>
  );
}
