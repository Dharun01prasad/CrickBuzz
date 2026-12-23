import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('UI crashed', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="mx-auto max-w-md px-6 py-24 text-center" role="alert">
        <p className="num text-3xl">Bad light stopped play</p>
        <p className="mt-2 text-dim">Something on this screen broke. The match is still live; reload to jump back in.</p>
        <button className="btn btn-primary mt-6" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}
