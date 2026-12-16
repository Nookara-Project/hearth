// Hearth Browser start page: search, speed dial and a status widget, over the
// same blurred wallpaper as Hearth. Everything it shows arrives in the URL.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Icon from './icons.jsx';
import { applyAccent } from './accent.js';
import { Rays } from './pride.jsx';
import './start.css';

let info = {};
try { info = JSON.parse(decodeURIComponent(location.hash.slice(1))) || {}; } catch { /* plain start */ }
if (info.accent) applyAccent(info.accent);
const pride = info.bg === 'pride';
if (pride) document.documentElement.dataset.bg = 'pride';

const DIAL = [
  ['Ember', 'https://ember.nookara.cc/app'],
  ['Nookara', 'https://nookara.cc/'],
  ['Noki', 'https://ai.nookara.cc/'],
  ['Nookara docs', 'https://docs.nookara.cc/'],
];
const host = (u) => new URL(u).host.replace(/^www\./, '');

function Tile({ name, url, i }) {
  const [bad, setBad] = useState(false);
  return (
    <a className="tile" href={url} style={{ animationDelay: 0.12 + i * 0.03 + 's' }}>
      <span className="tile-ic">{bad ? <b>{name[0]}</b> : <img src={new URL('/favicon.ico', url).href} alt="" onError={() => setBad(true)} />}</span>
      <span className="tile-n">{name}</span>
      <span className="tile-h">{host(url)}</span>
    </a>
  );
}

function Start() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10000); return () => clearInterval(t); }, []);
  const h = now.getHours();
  const hello = h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const st = info.status;
  return (
    <div className="sp">
      {pride ? <Rays flag={info.flag} /> : <div className="sp-wall" aria-hidden="true"><i className="w1" /><i className="w2" /><i className="w3" /></div>}
      <main className="sp-main">
        <div className="sp-time">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
        <div className="sp-hello">{hello} · {now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>

        <form className="sp-search" action="https://duckduckgo.com/" method="get">
          <Icon name="search" size={18} />
          <input name="q" autoFocus autoComplete="off" spellCheck={false} placeholder="Search DuckDuckGo" aria-label="Search" />
          <kbd>Enter</kbd>
        </form>

        <div className="sp-dial">{DIAL.map(([n, u], i) => <Tile key={u} name={n} url={u} i={i} />)}</div>

        <div className="sp-widgets">
          <section className="wg">
            <div className="wg-h"><Icon name="zap" size={13} />Ike Status</div>
            {st ? (
              <>
                <div className="wg-big"><span className={st.up === st.total ? 'ok' : 'bad'}>{st.up}</span><small> of {st.total} up</small></div>
                <div className="wg-bar"><i style={{ width: (st.up / Math.max(1, st.total)) * 100 + '%' }} /></div>
                {st.bad.length ? st.bad.map((c) => <div className="wg-row" key={c.cat + c.name}><span className={'dot ' + c.status} />{c.name}<em>{c.cat}</em></div>)
                  : <div className="wg-note">Everything's up.</div>}
              </>
            ) : <div className="wg-note">Status shows here once Hearth has checked it.</div>}
          </section>
          <section className="wg">
            <div className="wg-h"><Icon name="shield" size={13} />This browser</div>
            <div className="wg-note">Logins here are saved and shared with your agents, so sign in once and they can use the site too. Agents never type passwords.</div>
            <div className="wg-keys"><span><kbd>Ctrl T</kbd> new tab</span><span><kbd>Ctrl L</kbd> address</span><span><kbd>Ctrl W</kbd> close</span><span><kbd>Ctrl 1-9</kbd> switch</span></div>
          </section>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Start />);
