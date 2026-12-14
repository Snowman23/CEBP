import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  viewLabel?: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error'
    };
  }

  componentDidCatch(error: Error): void {
    // Keep console visibility for operators/devs without crashing the whole shell
    console.error('[TransitOps ErrorBoundary]', error);
  }

  handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <section className="card" role="alert">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <AlertTriangle size={20} color="var(--terracotta-text)" style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1 }}>
              <h2 style={{ fontSize: 15, marginBottom: 4 }}>
                {this.props.viewLabel ? `${this.props.viewLabel} failed to render` : 'View failed to render'}
              </h2>
              <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--text-secondary)' }}>
                An unexpected payload or runtime error occurred in this panel. Other navigation views remain unaffected.
              </p>
              <pre className="json-box" style={{ maxHeight: 110, marginBottom: 12 }}>
                {this.state.errorMessage}
              </pre>
              <button type="button" className="btn btn-primary btn-sm" onClick={this.handleReset}>
                <RotateCcw size={13} /> Reload View
              </button>
            </div>
          </div>
        </section>
      );
    }

    return this.props.children;
  }
}
