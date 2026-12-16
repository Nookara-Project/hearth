// Cloud Memories: memories + personalities kept in the Nookara account and synced to every device.
// A popup asks once (after signing in); Settings > Memory has the same switch.
import { useEffect, useState } from 'react';
import Icon from './icons.jsx';

function useAccount() {
  const [a, setA] = useState(null);
  useEffect(() => { window.ike.account.get().then(setA).catch(() => {}); return window.ike.onAccount(setA); }, []);
  return a;
}

async function setCloud(on) {
  const r = await window.ike.cloudMemories.set(on);
  return on
    ? `Cloud Memories is on: ${r.memories} memories and ${r.personalities} personalities are in your Nookara account now.`
    : r.added ? `Cloud Memories is off. ${r.added} item${r.added === 1 ? ' was' : 's were'} copied to this device first, so nothing was lost.` : 'Cloud Memories is off. Everything stays on this device.';
}

export function CloudMemoriesAsk({ settings }) {
  const a = useAccount();
  const [busy, setBusy] = useState(''), [done, setDone] = useState(''), [err, setErr] = useState(''), [closing, setClosing] = useState(false);
  if (!settings?.setupDone || !a || (settings.cloudMemories != null && !done)) return null;
  const pick = async (on) => {
    setBusy(on ? 'on' : 'off'); setErr('');
    try { setDone(await setCloud(on)); } catch (e) { setErr(String(e.message || e)); }
    setBusy('');
  };
  const close = () => { setClosing(true); setTimeout(() => setDone(''), 160); };
  return (
    <div className={'sm-back' + (closing ? ' closing' : '')}>
      <div className="sm cmem" role="dialog" aria-label="Cloud Memories">
        <div className="cm-in">
          <div className="cm-ico"><Icon name="cloud" size={26} /></div>
          {done ? (
            <>
              <h2>All set</h2>
              <p>{done}</p>
              <div className="cm-btns"><button className="btn" onClick={close}>Done</button></div>
            </>
          ) : (
            <>
              <h2>Keep your memories in your Nookara account?</h2>
              <p>With <b>Cloud Memories</b>, your memories and personalities are saved to <b>{a.user?.username}</b> and synced to every device you use Hearth on, Cloud machines included. What Claude Code remembers on each device is shared too, so agents everywhere know the same things.</p>
              <p className="cm-sub">Turning it on copies everything on this device to your account. Turning it off later copies the account's copy back here first, so you never lose anything. You can change it any time in Settings › Memory.</p>
              {err && <p className="cm-err">{err}</p>}
              <div className="cm-btns">
                <button className="btn new-session on" disabled={!!busy} onClick={() => pick(true)}><Icon name="cloud" /><span>{busy === 'on' ? 'Copying to your account...' : 'Turn on Cloud Memories'}</span></button>
                <button className="btn ghost" disabled={!!busy} onClick={() => pick(false)}>{busy === 'off' ? 'One moment...' : 'Keep them on this device'}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// The switch in Settings > Memory.
export function CloudMemoriesRow({ Switch }) {
  const a = useAccount();
  const [s, setS] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  useEffect(() => { window.ike.settings.get().then(setS); return window.ike.onSettings(setS); }, []);
  if (!s) return null;
  const flip = async (on) => {
    setBusy(true); setNote('');
    try { setNote(await setCloud(on)); } catch (e) { setNote(String(e.message || e)); }
    setBusy(false);
  };
  return (
    <>
      <div className="nrow"><div><b>Cloud Memories</b><span>{a ? `Memories and personalities are saved to ${a.user?.username} and synced to all your devices, along with what Claude Code remembers on each one.` : 'Sign in to Nookara to sync memories and personalities across your devices.'}</span></div>
        <Switch on={s.cloudMemories === true} onChange={(v) => !busy && (a || !v) && flip(v)} label="Cloud Memories" /></div>
      {s.cloudMemories === true && <div className="nrow"><div><b>Share Claude Code's memories too</b><span>Uploads the memory files Claude Code keeps on this device, so agents on your other devices can use them.</span></div>
        <Switch on={s.cloudClaudeMemories !== false} onChange={(v) => window.ike.settings.set({ cloudClaudeMemories: v }).then(() => window.ike.account.sync().catch(() => {}))} label="Share Claude Code's memories" /></div>}
      {note && <div className="nrow small"><div><span>{busy ? 'Working...' : note}</span></div></div>}
    </>
  );
}
