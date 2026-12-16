// Hearth's loader: a shape that keeps rebuilding itself (square, octagon, diamond,
// bracket) with a gradient sweeping around its outline, a prompt drawing itself
// inside, and blocks stacking up underneath like something being built.
// Plain SVG + SMIL so it also runs in index.html before any script loads.
const SHAPES = [
  'M26 26L60 26L94 26L94 60L94 94L60 94L26 94L26 60Z',
  'M46 24L74 24L96 46L96 74L74 96L46 96L24 74L24 46Z',
  'M60 20L80 40L100 60L80 80L60 100L40 80L20 60L40 40Z',
  'M40 22L60 22L60 30L36 30L36 90L60 90L60 98L40 98Z',
  'M26 26L60 26L94 26L94 60L94 94L60 94L26 94L26 60Z',
];
export function loaderSvg(size = 96) {
  const vals = SHAPES.join(';');
  const blocks = [0, 1, 2, 3].map((i) => `<rect x="${30 + i * 16}" y="110" width="12" height="6" fill="url(#hl-g)" opacity="0">
      <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.15;.85;1" dur="2.8s" begin="${i * 0.18}s" repeatCount="indefinite"/>
      <animateTransform attributeName="transform" type="translate" values="0 -14;0 0;0 0;0 0" keyTimes="0;.15;.85;1" dur="2.8s" begin="${i * 0.18}s" repeatCount="indefinite" calcMode="spline" keySplines=".2 .8 .2 1;0 0 1 1;0 0 1 1"/>
    </rect>`).join('');
  return `<svg class="hl" width="${size}" height="${size * 1.05}" viewBox="0 0 120 126" aria-label="Loading" role="img">
  <defs>
    <linearGradient id="hl-g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="var(--accent, #a78bfa)"/>
      <stop offset=".5" stop-color="#7cc4ff"/>
      <stop offset="1" stop-color="#f0a8ff"/>
      <animateTransform attributeName="gradientTransform" type="rotate" values="0 .5 .5;360 .5 .5" dur="3s" repeatCount="indefinite"/>
    </linearGradient>
    <filter id="hl-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.2"/></filter>
  </defs>
  <g>
    <animateTransform attributeName="transform" type="rotate" values="0 60 60;0 60 60;90 60 60;90 60 60;180 60 60" keyTimes="0;.2;.45;.7;1" dur="5.6s" repeatCount="indefinite" calcMode="spline" keySplines="0 0 1 1;.6 0 .2 1;0 0 1 1;.6 0 .2 1"/>
    <path d="${SHAPES[0]}" fill="none" stroke="url(#hl-g)" stroke-width="7" opacity=".55" filter="url(#hl-glow)">
      <animate attributeName="d" values="${vals}" dur="5.6s" repeatCount="indefinite" calcMode="spline" keySplines=".6 0 .2 1;.6 0 .2 1;.6 0 .2 1;.6 0 .2 1"/>
    </path>
    <path d="${SHAPES[0]}" fill="rgba(255,255,255,.03)" stroke="url(#hl-g)" stroke-width="3.5" stroke-linejoin="miter">
      <animate attributeName="d" values="${vals}" dur="5.6s" repeatCount="indefinite" calcMode="spline" keySplines=".6 0 .2 1;.6 0 .2 1;.6 0 .2 1;.6 0 .2 1"/>
    </path>
  </g>
  <path d="M48 48L62 60L48 72" fill="none" stroke="#fff" stroke-width="5" stroke-dasharray="40" stroke-dashoffset="40">
    <animate attributeName="stroke-dashoffset" values="40;0;0;40" keyTimes="0;.25;.8;1" dur="2.8s" repeatCount="indefinite"/>
  </path>
  <rect x="64" y="68" width="12" height="4.5" fill="url(#hl-g)">
    <animate attributeName="opacity" values="1;1;0;0" keyTimes="0;.5;.5;1" dur=".9s" repeatCount="indefinite"/>
  </rect>
  ${blocks}
</svg>`;
}
