import { loaderSvg } from './loader.js';

export function Loader({ size = 96, label }) {
  return (
    <div className="hl-wrap">
      <div dangerouslySetInnerHTML={{ __html: loaderSvg(size) }} />
      {label && <div className="hl-label">{label}</div>}
    </div>
  );
}
export default function BootLoader() {
  return <div className="boot"><Loader label="Warming up Hearth" /></div>;
}
