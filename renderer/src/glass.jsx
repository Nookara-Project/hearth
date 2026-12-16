// Shared look of the popup notifications and the working overlay: the installer's
// drifting blurred ribbons on dark glass, an accent sweep along the top, the >_ mark.
import { useId } from 'react';

// Blurred ribbons (same shapes as the wallpaper, drawn small) behind a card.
export function Ribbons() {
  return (
    <div className="gl-rib" aria-hidden="true">
      <svg viewBox="0 0 400 220" preserveAspectRatio="xMidYMid slice">
        <path className="r-a" d="M-40 170 C 60 110, 160 200, 250 140 S 390 70, 450 110" />
        <path className="r-b" d="M-30 60 C 70 20, 170 90, 260 50 S 380 10, 440 40" />
        <path className="r-c" d="M40 250 C 130 190, 230 240, 320 190 S 420 170, 470 200" />
      </svg>
    </div>
  );
}

// The accent line along the top edge. `loop` keeps it sweeping (overlay); otherwise it runs once.
export function Sweep({ loop }) {
  return <span className={'gl-sweep' + (loop ? ' loop' : '')} aria-hidden="true" />;
}

// >_ on a square dark tile (the app icon is the only rounded thing).
export function PromptMark({ size = 14 }) {
  const id = useId();
  return (
    <svg className="gl-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <defs><radialGradient id={id} cx="0.85" cy="0.9" r="0.9"><stop offset="0" stopColor="var(--accent)" stopOpacity=".75" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></radialGradient></defs>
      <rect width="512" height="512" fill="#151517" />
      <rect width="512" height="512" fill={`url(#${id})`} />
      <path d="M138 146 L282 256 L138 366" fill="none" stroke="#fff" strokeWidth="64" strokeLinecap="square" strokeMiterlimit="10" />
      <rect x="300" y="334" width="114" height="44" fill="var(--accent)" />
    </svg>
  );
}

// Text that rises in word by word, like the startup intro's name.
export function Rise({ text, delay = 0.12, step = 0.045, className = '' }) {
  const words = String(text || '').split(/(\s+)/);
  let i = 0;
  return (
    <span className={'gl-rise ' + className}>
      {words.map((w, k) => (/^\s+$/.test(w) ? ' ' : <span key={k} style={{ animationDelay: (delay + Math.min(i++, 16) * step) + 's' }}>{w}</span>))}
    </span>
  );
}
