import React from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { translate, isSupportedLanguage, SupportedLanguage } from '../core/i18n/i18n';
import { AccessibleButton } from '../shared/components/AccessibleButton';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

function getCurrentLanguage(): SupportedLanguage {
  try {
    const stored = window.localStorage.getItem('medivault.language');
    if (isSupportedLanguage(stored)) return stored;
  } catch {
    // Fallback to English if storage is blocked.
  }
  return 'en';
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(_error: Error): void {
    // Intentionally avoid logging sensitive state or user inputs.
  }

  private handleReload = () => {
    this.setState({ hasError: false });
    if (this.props.onReset) {
      this.props.onReset();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  override render() {
    if (this.state.hasError) {
      const lang = getCurrentLanguage();
      return (
        <main className="mv-page" role="alert">
          <div className="mv-container">
            <section className="mv-card">
              <div className="mv-brand" style={{ marginBottom: '0.75rem' }}>
                <span className="mv-brand-badge" aria-hidden="true">
                  <ShieldAlert size={22} />
                </span>
                <h1 className="mv-title">{translate(lang, 'error.title')}</h1>
              </div>
              <p className="mv-help-text">{translate(lang, 'error.message')}</p>
              <AccessibleButton
                variant="primary"
                icon={<RefreshCw size={18} />}
                label={translate(lang, 'error.reload')}
                onClick={this.handleReload}
              />
            </section>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
