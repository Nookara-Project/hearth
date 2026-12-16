// Hearth Browser's frame: Vivaldi-style tabs in the title bar (active tab in the
// accent), toolbar with the address bar, and a status bar with zoom and a clock.
// The web page itself is a separate view laid over the framed area.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Icon from './icons.jsx';
import { applyAccent } from './accent.js';
import './styles.css';
import './browser.css';

const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } };

function Favicon({ tab }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [tab.favicon]);
  if (tab.loading) return <span className="bt-spin" />;
  if (tab.start) return <Icon name="grid" size={14} />;
  if (tab.favicon && !bad) return <img src={tab.favicon} alt="" onError={() => setBad(true)} draggable={false} />;
  return <Icon name="globe" size={14} />;
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);
  return <span className="bs-clock">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>;
}

function Chrome() {
  const [s, setS] = useState({ tabs: [], active: null, url: '', loading: false, canBack: false, canForward: false, zoom: 1, agent: false });
  const [addr, setAddr] = useState('');
  const editing = useRef(false);
  const addrRef = useRef();

  useEffect(() => window.bar.onState((st) => {
    setS(st);
    if (st.accent) applyAccent(st.accent);
    if (!editing.current) setAddr(st.url);
  }), []);
  useEffect(() => window.bar.onFocusAddress(() => { addrRef.current?.focus(); addrRef.current?.select(); }), []);

  const secure = /^https:/.test(s.url);
  const zoomPct = Math.round(s.zoom * 100);

  return (
    <div className={'bw' + (s.fullscreen ? ' full' : '') + (s.agent ? ' agent' : '')}>
      {/* tab strip, which is also the title bar */}
      <div className="btabs">
        <span className="bt-logo"><Icon name="globe" size={15} /></span>
        <div className="bt-list">
          {s.tabs.map((t) => (
            <div key={t.id} className={'bt' + (t.id === s.active ? ' on' : '')} title={t.title + (t.url ? '\n' + t.url : '')}
              onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); window.bar.cmd('close', t.id); } else if (e.button === 0) window.bar.cmd('select', t.id); }}>
              <span className="bt-ic"><Favicon tab={t} /></span>
              <span className="bt-t">{t.title || 'New tab'}</span>
              {t.agent && <span className="bt-agent" title="An agent is using this tab"><Icon name="sparkle" size={11} /></span>}
              <button className="bt-x" aria-label="Close tab" onMouseDown={(e) => e.stopPropagation()} onClick={() => window.bar.cmd('close', t.id)}><Icon name="x" size={12} /></button>
            </div>
          ))}
          <button className="bt-new" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => window.bar.cmd('new')}><Icon name="plus" size={15} /></button>
        </div>
      </div>

      {/* toolbar */}
      <div className="bbar">
        <button className="bb" disabled={!s.canBack} aria-label="Back" title="Back (Alt+Left)" onClick={() => window.bar.cmd('back')}><Icon name="left" /></button>
        <button className="bb" disabled={!s.canForward} aria-label="Forward" title="Forward (Alt+Right)" onClick={() => window.bar.cmd('forward')}><Icon name="right" /></button>
        <button className="bb" aria-label={s.loading ? 'Stop' : 'Reload'} title={s.loading ? 'Stop' : 'Reload (Ctrl+R)'} onClick={() => window.bar.cmd(s.loading ? 'stop' : 'reload')}><Icon name={s.loading ? 'x' : 'refresh'} /></button>
        <button className="bb" aria-label="Start page" title="Start page" onClick={() => window.bar.cmd('home')}><Icon name="home" /></button>
        <form className="baddr" onSubmit={(e) => { e.preventDefault(); editing.current = false; window.bar.go(addr); addrRef.current.blur(); window.bar.cmd('focus-page'); }}>
          <span className={'ba-ic' + (secure ? ' secure' : '')}><Icon name={editing.current || !s.url ? 'search' : secure ? 'lock' : 'globe'} size={14} /></span>
          <input ref={addrRef} value={addr} spellCheck={false} aria-label="Address"
            onFocus={(e) => { editing.current = true; e.target.select(); }} onBlur={() => { editing.current = false; setAddr(s.url); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { editing.current = false; setAddr(s.url); e.target.blur(); window.bar.cmd('focus-page'); } }}
            onChange={(e) => setAddr(e.target.value)} placeholder="Search DuckDuckGo or enter an address" />
          {!editing.current && s.url && <span className="ba-host">{host(s.url)}</span>}
          {s.loading && <span className="ba-load" />}
        </form>
        <span className="bbadge" title="Cookies and logins in this browser are saved and shared with your agents"><Icon name="shield" size={13} />Saved session</span>
      </div>

      {/* frame the page sits in */}
      <div className="bframe" />

      {/* status bar */}
      <div className="bstatus">
        {s.agent
          ? <span className="bs-agent"><Icon name="sparkle" size={12} />An agent is using this tab</span>
          : <span className="bs-url">{s.loading ? 'Loading ' + host(s.url) + '...' : s.url ? host(s.url) : 'Start Page'}</span>}
        <span className="bs-grow" />
        <button className="bs-btn" onClick={() => window.bar.cmd('zoom', 1)} disabled={zoomPct === 100}>Reset</button>
        <input className="bs-zoom" type="range" min="30" max="300" step="10" value={zoomPct} aria-label="Zoom"
          onChange={(e) => window.bar.cmd('zoom', Number(e.target.value) / 100)} />
        <span className="bs-pct">{zoomPct} %</span>
        <Clock />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Chrome />);
