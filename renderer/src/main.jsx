import { Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Last line of defence: if anything outside a tab's own guard throws, show what
// happened and a way back instead of a blank window (and report it, if allowed).
class RootGuard extends Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { window.ike?.reportCrash?.({ name: 'renderer', message: String(err?.message || err), stack: String(err?.stack || '') + '\n' + (info?.componentStack || '') }); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="root-crash">
        <div className="kicker">Something broke</div>
        <h1>Hearth hit a bug.</h1>
        <p>It's been noted. Reloading usually gets you going again.</p>
        <pre>{String(this.state.err?.message || this.state.err)}</pre>
        <button className="btn" onClick={() => location.reload()}>Reload Hearth</button>
      </div>
    );
  }
}

window.addEventListener('error', (e) => window.ike?.reportCrash?.({ name: 'renderer-error', message: String(e.message || e.error), stack: String(e.error?.stack || '') }));
window.addEventListener('unhandledrejection', (e) => window.ike?.reportCrash?.({ name: 'renderer-rejection', message: String(e.reason?.message || e.reason), stack: String(e.reason?.stack || '') }));

createRoot(document.getElementById('root')).render(<RootGuard><App /></RootGuard>);
