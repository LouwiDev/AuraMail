import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Icon } from '../coolicons';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: 24,
            borderRadius: 12,
            background: 'var(--theme-surface, #ffffff)',
            border: '1px solid var(--theme-border, #e2e8f0)',
            margin: '20px auto',
            maxWidth: 600,
            textAlign: 'center',
            boxShadow: '0 8px 24px rgba(0,0,0,0.06)',
          }}
        >
          <div style={{ marginBottom: 12, color: 'var(--theme-muted)' }}><Icon name="circle-help" size={36} /></div>
          <h3 style={{ margin: '0 0 8px', fontSize: 16, color: 'var(--theme-text, #1e293b)' }}>
            {this.props.fallbackTitle || 'Un problème inattendu est survenu dans cet onglet'}
          </h3>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--theme-muted, #64748b)' }}>
            {this.state.error?.message || 'Erreur d’affichage'}
          </p>
          <button
            type="button"
            className="settings-secondary-action"
            onClick={() => {
              this.setState({ hasError: false, error: null });
              this.props.onReset?.();
            }}
            style={{
              padding: '8px 18px',
              borderRadius: 8,
              background: 'var(--accent, #7161df)',
              color: '#ffffff',
              border: 'none',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            Réessayer
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
