// Original soft wallpaper: dark base, wide blurred light sweeps in the accent colour
// and a cool blue, in the spirit of a desk phone's abstract default background.
export default function Wallpaper() {
  return (
    <div className="wallpaper" aria-hidden="true">
      <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
        <path className="w-a" d="M-120 760 C 260 560, 620 900, 980 640 S 1580 360, 1760 520" />
        <path className="w-b" d="M-80 300 C 300 120, 700 420, 1060 240 S 1500 40, 1700 160" />
        <path className="w-c" d="M200 1080 C 520 820, 900 1000, 1260 780 S 1600 700, 1800 820" />
        <ellipse className="w-d" cx="1320" cy="180" rx="380" ry="200" />
        <ellipse className="w-e" cx="180" cy="880" rx="420" ry="220" />
      </svg>
    </div>
  );
}
