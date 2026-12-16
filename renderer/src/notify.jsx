// The notification popup window: a stack of cards in the bottom-right corner.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Icon from './icons.jsx';
import { applyAccent } from './accent.js';
import { Ribbons, Sweep, PromptMark, Rise } from './glass.jsx';
import './notify.css';

const ICON = { bad: 'alert', warn: 'alert', good: 'check', info: 'activity' };
const SOURCE = {
  serviceDown: 'Ike Status', serviceUp: 'Ike Status', degraded: 'Ike Status', maintenance: 'Ike Status',
  codeNeedsYou: 'Code', codeDone: 'Code', codeError: 'Code',
};

// A soft two-note blip, made here so there are no sound files.
let ctx;
function ding(level) {
  try {
    ctx ||= new AudioContext();
    const notes = level === 'bad' ? [660, 440] : level === 'good' ? [523, 784] : level === 'warn' ? [587, 587] : [698];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      const t = ctx.currentTime + i * 0.13;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.07, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 0.34);
    });
  } catch { /* no audio */ }
}

function Card({ it, onGone }) {
  const [leaving, setLeaving] = useState(false);
  const [hover, setHover] = useState(false);
  const left = useRef(it.seconds * 1000);
  const started = useRef(Date.now());
  const leave = (open) => { if (leaving) return; setLeaving(true); setTimeout(() => onGone(it.id, open), 220); };
  const fix = () => { if (leaving) return; setLeaving(true); setTimeout(() => { window.notify.fix(it.id); onGone(it.id, null); }, 220); };

  useEffect(() => {
    if (hover || leaving) return;
    started.current = Date.now();
    const t = setTimeout(() => leave(false), left.current);
    return () => { clearTimeout(t); left.current -= Date.now() - started.current; };
  }, [hover, leaving]);

  const openLabel = it.kind === 'codeNeedsYou' ? 'Review' : it.tab === 'code' ? 'Open thread' : 'Open';
  return (
    <div className={'gl n ' + it.level + (leaving ? ' out' : '')} role="status"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <Ribbons /><Sweep />
      <div className="n-head">
        <span className="n-tile"><Icon name={ICON[it.level] || 'activity'} size={22} /></span>
        <span className="n-txt">
          <span className="n-src"><PromptMark size={13} />{SOURCE[it.kind] || 'Hearth'} · {new Date(it.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
          <span className="n-title"><Rise text={it.title} delay={0.2} /></span>
          {it.body && <span className="n-body">{it.body}</span>}
        </span>
        <button className="n-x" aria-label="Dismiss" onClick={() => leave(false)}><Icon name="x" size={13} /></button>
      </div>
      <span className="n-timer" style={{ animationDuration: it.seconds + 's', animationPlayState: hover ? 'paused' : 'running' }} />
      <div className="n-btns">
        {it.fix?.length > 0 && <button className="go fix" onClick={fix} title="Starts a new session with your default settings and asks it to find and fix this"><Icon name="sparkle" size={13} />Fix it</button>}
        <button className={it.fix?.length ? undefined : 'go'} onClick={() => leave(true)}>{openLabel}</button>
        <button onClick={() => leave(false)}>Dismiss</button>
      </div>
    </div>
  );
}

function Stack() {
  const [items, setItems] = useState([]);
  const ref = useRef();
  const heard = useRef(new Set());

  useEffect(() => window.notify.onItems(({ items: list, accent }) => {
    applyAccent(accent);
    for (const it of list) if (!heard.current.has(it.id)) { heard.current.add(it.id); if (it.sound) ding(it.level); }
    setItems(list);
  }), []);

  useLayoutEffect(() => {
    const el = ref.current;
    const ro = new ResizeObserver(() => window.notify.size(items.length ? el.scrollHeight : 0));
    ro.observe(el);
    window.notify.size(items.length ? el.scrollHeight : 0);
    return () => ro.disconnect();
  }, [items.length]);

  const gone = (id, open) => (open ? window.notify.open(id) : window.notify.dismiss(id));
  return <div className="stack" ref={ref}>{items.map((it) => <Card key={it.id} it={it} onGone={gone} />)}</div>;
}

createRoot(document.getElementById('root')).render(<Stack />);
