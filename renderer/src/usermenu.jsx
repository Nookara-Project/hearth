import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';

// Who is using Hearth: the Nookara account if signed in, else just "Not signed in".
export function useMe() {
  const [acct, setAcct] = useState(null);
  useEffect(() => {
    window.ike.account.get().then(setAcct);
    return window.ike.onAccount(setAcct);
  }, []);
  const u = acct?.user;
  return { user: u, name: u ? (u.display_name || u.username) : 'Not signed in' };
}

export function Avatar({ me, size = 26 }) {
  return me.user?.pfp_url
    ? <img className="u-ava" src={me.user.pfp_url} alt="" style={{ width: size, height: size }} />
    : me.user ? <span className="u-ava u-ini" style={{ width: size, height: size, fontSize: size * 0.48 }}>{me.name[0]?.toUpperCase()}</span>
      : <span className="u-ava u-anon" style={{ width: size, height: size }}><Icon name="user" size={Math.round(size * 0.58)} /></span>;
}

// The user menu: where Settings lives now.
export function UserMenuItems({ me, openSettings, close }) {
  const go = (section) => { close(); openSettings(section); };
  return (
    <>
      <div className="um-who"><Avatar me={me} size={30} /><div><b>{me.name}</b><span>{me.user ? '@' + me.user.username : 'Sign in to sync across PCs'}</span></div></div>
      <button onClick={() => go('settings')}><Icon name="settings" size={14} />Settings<kbd>Ctrl ,</kbd></button>
      <button onClick={() => go('account')}><Icon name="user" size={14} />{me.user ? 'Nookara account' : 'Sign in with Nookara'}</button>
      <button onClick={() => go('providers')}><Icon name="key" size={14} />Providers and keys</button>
      <button onClick={() => go('brain')}><Icon name="sparkle" size={14} />Memory and personality</button>
      <button onClick={() => go('privacy')}><Icon name="shield" size={14} />Privacy</button>
      <div className="um-sep" />
      <UpdateItem />
    </>
  );
}

// Update state from the updater, and a check that waits for its answer.
export function useUpdate() {
  const [u, setU] = useState(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => { window.ike.update.get().then(setU); return window.ike.onUpdate(setU); }, []);
  const check = async () => { setAsked(true); const r = await window.ike.update.check().catch(() => null); if (r) setU(r); };
  return { u, asked, check };
}
const hhmm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export function updateText(u) {
  if (!u) return '';
  if (u.dev) return 'Only in the installed app';
  if (u.status === 'ready') return `${u.version} is ready: restart to update`;
  if (u.status === 'downloading') return `Downloading ${u.version || 'update'}... ${u.percent || 0}%`;
  if (u.status === 'checking') return 'Checking...';
  if (u.result === 'error') return "Couldn't check" + (u.lastCheck ? ' (' + hhmm(u.lastCheck) + ')' : '');
  if (u.result === 'uptodate') return 'Up to date · checked ' + hhmm(u.lastCheck);
  return 'Version ' + u.current;
}
function UpdateItem() {
  const { u, check } = useUpdate();
  const ready = u?.status === 'ready';
  const busy = u?.status === 'checking' || u?.status === 'downloading';
  return (
    <button className="um-upd" onClick={(e) => { e.stopPropagation(); if (ready) window.ike.update.install(); else if (!busy) check(); }}>
      <Icon name={ready ? 'download' : 'refresh'} size={14} className={busy ? 'spin' : ''} />
      <span className="um-upd-t">{ready ? 'Restart to update' : 'Check for updates'}<em>{updateText(u)}</em></span>
    </button>
  );
}

// Closes a popup on outside click or Escape.
export function useDismiss(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(null); };
    const esc = (e) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('mousedown', close); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', esc); };
  }, [open]);
  return ref;
}

// Small avatar button for the title bar (every tab), opening the same menu.
export function HeaderUser({ openSettings }) {
  const me = useMe();
  const [open, setOpen] = useState(null);
  const ref = useDismiss(open, setOpen);
  return (
    <div className="hu" ref={ref}>
      <button className={'hu-btn' + (open ? ' on' : '')} onClick={() => setOpen(open ? null : 'menu')} title={me.name}><Avatar me={me} size={22} /></button>
      {open && <div className="foot-pop menu hu-pop pop-in"><UserMenuItems me={me} openSettings={openSettings} close={() => setOpen(null)} /></div>}
    </div>
  );
}
