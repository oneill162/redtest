import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../actions/Button';
import { EmptyState } from '../feedback/EmptyState';

export interface ErrorBoundaryProps {
  children?: ReactNode;
  /** Changing this value (e.g. the route path) clears a previous error. */
  resetKey?: unknown;
  /** Custom fallback. */
  fallback?: (error: Error, retry: () => void) => ReactNode;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface State {
  error: Error | null;
}

/** Catches render errors below it and shows a friendly Spanish message with retry / reload. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prev: ErrorBoundaryProps) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  retry = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.retry);
    return (
      <div role="alert">
        <EmptyState
          icon="TriangleAlert"
          title="Algo salió mal en esta pantalla"
          description="Puedes intentarlo de nuevo. Si el problema sigue, recarga la página: tu progreso guardado no se pierde."
          action={
            <>
              <Button onClick={this.retry}>Reintentar</Button>
              <Button variant="secondary" onClick={() => window.location.reload()}>
                Recargar página
              </Button>
            </>
          }
        />
        {import.meta.env?.DEV && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--text-xs)', padding: 'var(--space-3)' }}>{error.message}</pre>}
      </div>
    );
  }
}
