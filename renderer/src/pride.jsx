import { flagColors } from './flags.js';
import './pride.css';

// Pride background: a sheet of paper with the flag's stripes fanning in from off the bottom left
// corner, widening toward the right edge with thin paper-coloured gaps between them, plus a
// little mottle and grain so it doesn't look flat.
export function Rays({ flag }) {
  const colors = flagColors(flag);
  const n = colors.length;
  const vx = -520, vy = 1180, top = 360, bottom = 1260, right = 1700;
  const band = (bottom - top) / n, gap = band * 0.09;
  return (
    <div className="rays" aria-hidden="true">
      <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
        <defs>
          <filter id="rays-grain" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch" result="n" />
            <feColorMatrix in="n" type="saturate" values="0" result="g" />
            <feComponentTransfer in="g"><feFuncA type="table" tableValues="0 .5" /></feComponentTransfer>
            <feComposite in2="SourceGraphic" operator="in" />
          </filter>
          <filter id="rays-paper" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency=".012 .02" numOctaves="3" seed="7" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer><feFuncA type="table" tableValues="0 .22" /></feComponentTransfer>
          </filter>
        </defs>
        <rect className="rays-paper" width="1600" height="1000" />
        <rect width="1600" height="1000" filter="url(#rays-paper)" className="rays-mottle" />
        <g className="rays-bands">
          {colors.map((c, i) => {
            const y0 = top + i * band + gap / 2, y1 = top + (i + 1) * band - gap / 2;
            return <polygon key={flag + i} points={`${vx},${vy} ${right},${y0} ${right},${y1}`} fill={c} style={{ animationDelay: `${i * 70}ms` }} />;
          })}
        </g>
        <rect width="1600" height="1000" filter="url(#rays-grain)" className="rays-grain" />
      </svg>
    </div>
  );
}
