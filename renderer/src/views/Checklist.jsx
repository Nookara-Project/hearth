// The agent's checklist (update_checklist): a compact card pinned above the composer.
import { useState } from 'react';
import Icon from '../icons.jsx';
import './checklist.css';

// live: the agent is working right now. Otherwise nothing spins: the open step is a grey dotted circle.
export default function Checklist({ items, hidden = false, live = false }) {
  const [open, setOpen] = useState(() => localStorage.getItem('hearth.checklistOpen') !== '0');
  if (hidden || !Array.isArray(items) || !items.length) return null;
  const done = items.filter((x) => x.status === 'completed').length;
  const cur = items.find((x) => x.status === 'in_progress');
  const all = done === items.length;
  const toggle = () => setOpen((o) => { localStorage.setItem('hearth.checklistOpen', o ? '0' : '1'); return !o; });
  return (
    <div className="cl-wrap">
      <section className={'cl' + (all ? ' all' : '')} aria-label="Checklist">
        <button className="cl-head" onClick={toggle} aria-expanded={open}>
          <Icon name="list" size={14} />
          <b>Checklist</b>
          {!open && <span className="cl-cur">{all ? 'All done' : cur ? cur.content : ''}</span>}
          <span className="cl-n">{done}/{items.length}</span>
          <Icon name="down" size={13} className={'cl-chev' + (open ? ' open' : '')} />
        </button>
        <div className="cl-bar"><i style={{ width: (done / items.length) * 100 + '%' }} /></div>
        {open && (
          <ul className="cl-list">
            {items.map((x, i) => (
              <li key={i} className={x.status}>
                <span className="cl-mark">
                  {x.status === 'completed' ? <Icon name="check" size={13} /> : x.status === 'in_progress' ? (live ? <Icon name="loader" size={13} className="spin" /> : <span className="idle-dot" title="Not running" />) : <span className="cl-box" />}
                </span>
                <span className="cl-txt">{x.content}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
