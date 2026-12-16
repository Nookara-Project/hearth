// The working overlay: one glass card per agent that is working or needs you, stacked in a corner.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Icon from './icons.jsx';
import { applyAccent } from './accent.js';
import { Ribbons, Sweep, PromptMark } from './glass.jsx';
import './overlay.css';

const FADE = 420;

function Card({ c }) {
  const det = c.pct != null;
  return (
    <div className={'gl ov' + (c.needs ? ' warn needs' : '') + (c.leaving ? ' leaving' : '')} role="button" tabIndex={-1}
      title="Open this thread in Hearth" onClick={() => window.overlay.open(c.id)}>
      <Ribbons /><Sweep loop />
      <div className="ov-in">
        <div className="ov-top">
          <span className="ov-tile"><Icon name={c.needs ? 'alert' : 'loader'} size={17} className={c.needs ? '' : 'spin'} /></span>
          <span className="ov-txt">
            <span className="ov-proj"><PromptMark size={12} />{c.project || 'Hearth'}</span>
            <span className="ov-title">{c.title}</span>
          </span>
          {c.total > 0 && <span className="ov-count">{c.done}/{c.total}</span>}
        </div>
        <div className={'ov-bar' + (det ? '' : ' ind')} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={det ? c.pct : undefined}>
          <i style={det ? { '--p': Math.max(c.pct, 4) + '%' } : undefined} />
        </div>
        {c.needs ? (
          <div className="ov-step needs-line gl-up" key="needs">
            <b><Icon name="alert" size={12} />Needs your OK</b>
            {c.ask && <span>{c.ask}</span>}
          </div>
        ) : (
          <div className="ov-step gl-up" key={c.step}>{c.step || 'Working...'}</div>
        )}
      </div>
    </div>
  );
}

function Stack() {
  const [cards, setCards] = useState([]);
  const ref = useRef();
  const timers = useRef(new Map());

  useEffect(() => window.overlay.onState(({ threads, accent }) => {
    applyAccent(accent);
    setCards((prev) => {
      const now = new Map(threads.map((t) => [t.id, t]));
      const out = prev.map((c) => (now.has(c.id) ? { ...now.get(c.id) } : { ...c, leaving: true }));
      for (const t of threads) if (!prev.some((c) => c.id === t.id)) out.push({ ...t });
      return out;
    });
  }), []);

  // cards that left fade out, then go
  useEffect(() => {
    for (const c of cards) {
      if (c.leaving && !timers.current.has(c.id)) {
        timers.current.set(c.id, setTimeout(() => {
          timers.current.delete(c.id);
          setCards((p) => p.filter((x) => !(x.id === c.id && x.leaving)));
        }, FADE));
      } else if (!c.leaving && timers.current.has(c.id)) { clearTimeout(timers.current.get(c.id)); timers.current.delete(c.id); }
    }
  }, [cards]);

  useLayoutEffect(() => {
    const el = ref.current;
    const send = () => window.overlay.size(cards.length ? Math.ceil(el.getBoundingClientRect().height) : 0);
    const ro = new ResizeObserver(send);
    ro.observe(el);
    send();
    return () => ro.disconnect();
  }, [cards.length]);

  // click-through everywhere except over a card
  useEffect(() => {
    const move = (e) => window.overlay.hit(!!e.target.closest?.('.ov'));
    const leave = () => window.overlay.hit(false);
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseleave', leave);
    return () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseleave', leave); };
  }, []);

  return <div className="ov-stack" ref={ref}>{cards.map((c) => <Card key={c.id} c={c} />)}</div>;
}

createRoot(document.getElementById('root')).render(<Stack />);
