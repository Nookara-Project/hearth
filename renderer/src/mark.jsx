// Hearth's mark: a terminal prompt (>_) on a dark rounded tile with a little accent glow.
export default function Mark({ size = 22, className = '' }) {
  return (
    <svg className={'hmark ' + className} width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <defs>
        <radialGradient id="hm-glow" cx="0.85" cy="0.9" r="0.9"><stop offset="0" stopColor="var(--accent)" stopOpacity=".75" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="512" height="512" rx="108" fill="#151517" />
      <rect width="512" height="512" rx="108" fill="url(#hm-glow)" />
      <path d="M138 146 L282 256 L138 366" fill="none" stroke="#fff" strokeWidth="64" strokeLinecap="square" strokeMiterlimit="10" />
      <rect x="300" y="334" width="114" height="44" fill="var(--accent)" />
    </svg>
  );
}
