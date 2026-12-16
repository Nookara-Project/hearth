import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';

export const PERMS = [
  { id: 'supervised', label: 'Supervised', sub: 'Asks before it changes files or runs commands' },
  { id: 'edits', label: 'Auto-accept edits', sub: 'Edits files on its own, asks before commands' },
  { id: 'full', label: 'Full access', sub: 'Never asks. Only for folders you trust' },
];
export const permOptions = () => PERMS.map((p) => ({ value: p.id, label: p.label, sub: p.sub, icon: <Icon name="shield" size={15} style={p.id === 'full' ? { color: 'var(--warn)' } : undefined} /> }));

// Square-cornered dropdown that can hold SVG icons (a native <select> cannot).
// compact: a small chip with no label above it (composer). up: the list opens above the button.
export default function Dropdown({ label, icon, value, options, onPick, footer, disabled, empty, compact = false, up = false, title }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); } };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const cur = options.find((o) => o.value === value);
  return (
    <div className={'dd' + (compact ? ' dd-compact' : '') + (up ? ' dd-up' : '')} ref={ref}>
      {!compact && <div className="dd-label">{label}</div>}
      <button type="button" className={'dd-btn' + (open ? ' open' : '')} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)} title={title || cur?.title || label}>
        {cur?.icon || icon}
        <span className="dd-val">{cur ? cur.label : empty}</span>
        <Icon name="down" size={13} className="dd-chev" />
      </button>
      {open && (
        <div className="dd-menu" role="listbox">
          {options.map((o) => (
            <button type="button" key={o.value} role="option" aria-selected={o.value === value} className={'dd-item' + (o.value === value ? ' on' : '') + (o.disabled ? ' locked' : '')}
              title={o.title} disabled={o.disabled} onClick={() => { if (o.disabled) return; setOpen(false); onPick(o.value); }}>
              {o.icon}
              <span className="dd-item-t"><span>{o.label}</span>{o.sub && <span className="dd-sub">{o.sub}</span>}</span>
              {o.disabled && <Icon name="lock" size={13} className="dd-lock" />}
            </button>
          ))}
          {!options.length && <div className="dd-none">{empty}</div>}
          {footer && <button type="button" className="dd-item dd-foot" onClick={() => { setOpen(false); footer.onClick(); }}><Icon name="plus" size={14} /><span>{footer.label}</span></button>}
        </div>
      )}
    </div>
  );
}

