import { Component, type ReactNode } from 'react';

export class RecoveryBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main className="simple-main"><section className="simple-card" role="alert"><h1>Let’s recover your studio.</h1><p className="simple-help">The interface could not render. Your saved model files are still on your computer. Reload to reconnect and restore any available unfinished draft.</p><button className="primary-button simple-start" onClick={() => window.location.reload()}>Reload NumerAI</button></section></main>;
    return this.props.children;
  }
}
