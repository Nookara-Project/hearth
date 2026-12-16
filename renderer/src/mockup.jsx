// A mockup an agent made with show_mockup: a live preview card in the chat.
// The page comes from ikemockup://m/<thread>/<event> (main/mockup.js) into an
// <iframe sandbox="allow-scripts">: opaque origin, no network (CSP), no Hearth APIs.
// It can only post two messages, checked against that frame: resize and send.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';

const MIN_H = 120, MAX_H = 900;
// Hearth's CSS variables -> the names the mockup gets (see THEME_KEYS in main/mockup.js).
const VARS = { bg: '--base', surface: '--surface', 'surface-2': '--surface-2', text: '--ink', muted: '--muted', accent: '--accent', 'on-accent': '--on-accent', line: '--line', up: '--up', warn: '--warn', down: '--down', font: '--font', mono: '--mono' };
export function mockupTheme() {
  const cs = getComputedStyle(document.documentElement);
  const t = { scheme: document.documentElement.dataset.bg === 'pride' ? 'light' : 'dark' };
  for (const [k, v] of Object.entries(VARS)) { const x = cs.getPropertyValue(v).trim(); if (x) t[k] = x; }
  return t;
}
const b64url = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Puts text in this session's message box (ThreadPane listens).
export const draftInto = (threadId, text) => window.dispatchEvent(new CustomEvent('hearth:draft', { detail: { threadId, text } }));

// Listens to one frame only; anything else posting to the window is ignored.
function useFrameMessages(ref, { onResize, onSend }) {
  const h = useRef({ onResize, onSend });
  h.current = { onResize, onSend };
  useEffect(() => {
    const on = (e) => {
      const w = ref.current?.contentWindow;
      if (!w || e.source !== w) return;
      const d = e.data;
      if (!d || typeof d !== 'object' || d.__hearth !== 1) return;
      if (d.type === 'resize' && Number.isFinite(d.height)) h.current.onResize?.(d.height);
      // Only after the user clicked or typed in this frame (it has focus), so a page can't overwrite
      // what they're typing on its own. The frame runs in its own process, so its focus can reach
      // this page a moment after its message does: wait a little for it.
      else if (d.type === 'send' && typeof d.text === 'string' && d.text.trim()) {
        const text = d.text.slice(0, 4000);
        let tries = 0;
        const go = () => { if (document.activeElement === ref.current) h.current.onSend?.(text); else if (tries++ < 8) setTimeout(go, 40); };
        go();
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [ref]);
}

function Frame({ src, title, height, onResize, onSend, className }) {
  const ref = useRef(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => { setLoading(true); }, [src]);
  useFrameMessages(ref, { onResize, onSend });
  return <iframe ref={ref} className={className + (loading ? ' loading' : '')} title={title} sandbox="allow-scripts" src={src}
    style={height ? { height } : undefined} onLoad={() => setLoading(false)} />;
}

// Big view over the whole window; Esc or the x closes it.
function FullSize({ src, title, onSend, onClose }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return createPortal(
    <div className="mk-full" role="dialog" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mk-full-in">
        <div className="mk-bar">
          <Icon name="layout" size={14} /><span className="mk-title">{title}</span><span style={{ flex: 1 }} />
          <button className="iconbtn" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="x" /></button>
        </div>
        <Frame className="mk-frame-full" src={src} title={title} onSend={(t) => { onClose(); onSend(t); }} />
      </div>
    </div>,
    document.body,
  );
}

const baseName = (p) => String(p || '').split(/[\\/]/).pop();

export const Mockup = memo(function Mockup({ ev, threadId, enter }) {
  const [height, setHeight] = useState(260);
  const [full, setFull] = useState(false);
  const [code, setCode] = useState(false);
  const [flash, setFlash] = useState('');
  const [err, setErr] = useState('');
  const theme = mockupTheme();
  const themeKey = JSON.stringify(theme);
  const src = useMemo(() => `ikemockup://m/${threadId}/${ev.id}?v=${ev.v || 1}&t=${b64url(themeKey)}`, [threadId, ev.id, ev.v, themeKey]);
  useEffect(() => { if (!flash) return undefined; const t = setTimeout(() => setFlash(''), 1600); return () => clearTimeout(t); }, [flash]);
  const send = (text) => draftInto(threadId, text);
  const copy = async () => { try { await navigator.clipboard.writeText(ev.html || ''); setFlash('copied'); } catch { setErr('Could not copy to the clipboard'); } };
  const save = async () => {
    setErr('');
    try { await window.ike.mockupSave(threadId, ev.id, theme); setFlash('saved'); }
    catch (e) { setErr(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };
  const saved = ev.saved?.length ? ev.saved[ev.saved.length - 1] : null;
  return (
    <div className={'mockup' + (enter ? ' enter' : '')}>
      <div className="mk-bar">
        <Icon name="layout" size={14} />
        <span className="mk-title" title={ev.title}>{ev.title || 'Mockup'}</span>
        {(ev.v || 1) > 1 && <span className="mk-v" title={`Updated ${ev.v - 1} time${ev.v === 2 ? '' : 's'}`}>v{ev.v}</span>}
        <span style={{ flex: 1 }} />
        <button className="btn ghost small" onClick={() => setFull(true)} title="Open full size"><Icon name="maximize" size={13} />Full size</button>
        <button className="btn ghost small" onClick={save} title="Save a standalone .html into this session's folder"><Icon name="download" size={13} />{flash === 'saved' ? 'Saved' : 'Save'}</button>
        <button className="btn ghost small" onClick={copy} title="Copy the HTML"><Icon name={flash === 'copied' ? 'check' : 'copy'} size={13} />{flash === 'copied' ? 'Copied' : 'Copy'}</button>
        <button className={'btn ghost small' + (code ? ' on' : '')} onClick={() => setCode(!code)} aria-pressed={code} title={code ? 'Hide the code' : 'Show the code'}><Icon name="code" size={13} />Code</button>
      </div>
      <div className="mk-stage">
        <Frame className="mk-frame" src={src} title={ev.title || 'Mockup'} height={height}
          onResize={(h) => setHeight(Math.max(MIN_H, Math.min(MAX_H, Math.ceil(h))))} onSend={send} />
      </div>
      {code && <pre className="mk-code">{ev.html}</pre>}
      {(saved || err) && (
        <div className="mk-foot">
          {err ? <span className="mk-err">{err}</span> : <>
            <Icon name="file" size={13} /><span className="mk-saved" title={saved}>Saved as {baseName(saved)}</span><span style={{ flex: 1 }} />
            <button className="btn ghost small" onClick={() => window.ike.fileOpen(saved).catch((e) => setErr(String(e?.message || e)))}>Open</button>
            <button className="btn ghost small" onClick={() => window.ike.fileReveal(saved).catch((e) => setErr(String(e?.message || e)))}>Show in folder</button>
          </>}
        </div>
      )}
      {full && <FullSize src={src} title={ev.title || 'Mockup'} onSend={send} onClose={() => setFull(false)} />}
    </div>
  );
});
