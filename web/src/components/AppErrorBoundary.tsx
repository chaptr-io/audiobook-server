import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError, tryRecoverFromChunkError } from '../lib/chunk-recovery';

interface AppErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  fallback?: ReactNode;
  suppressReload?: boolean;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  reloadingForUpdate: boolean;
  errorMessage: string | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    reloadingForUpdate: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    const message = error?.message
      ? `${error.name ? `${error.name}: ` : ''}${error.message}`
      : String(error || '');
    return {
      hasError: true,
      reloadingForUpdate: false,
      errorMessage: message || null,
    };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      // oxlint-disable-next-line react/no-did-update-set-state -- reset boundary on route/key change
      this.setState({ hasError: false, reloadingForUpdate: false, errorMessage: null });
    }
  }

  componentDidCatch(error: Error, _errorInfo: ErrorInfo) {
    if (!this.props.suppressReload && isChunkLoadError(error) && tryRecoverFromChunkError()) {
      this.setState({ reloadingForUpdate: true });
    }
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    if (this.state.reloadingForUpdate) {
      return (
        <div
          className="flex flex-col items-center px-6 py-16 text-center"
          style={{
            backgroundColor: 'var(--theme-bg, #0c0a09)',
            color: 'var(--theme-fg, #f5f5f4)',
          }}
        >
          <p className="text-sm font-medium opacity-80">Updating app…</p>
        </div>
      );
    }

    return (
      <div
        className="flex flex-col items-center gap-4 px-6 py-16 text-center"
        style={{
          backgroundColor: 'var(--theme-bg, #0c0a09)',
          color: 'var(--theme-fg, #f5f5f4)',
        }}
      >
        <div className="max-w-sm space-y-2">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-sm opacity-75">
            The app may have been updated in the background or lost connection while loading this
            view.
          </p>
          {this.state.errorMessage && (
            <pre className="mt-2 max-h-32 overflow-auto rounded-lg border border-stone-800 bg-stone-900/80 px-3 py-2 text-left font-mono text-xs whitespace-pre-wrap break-words text-stone-300">
              {this.state.errorMessage}
            </pre>
          )}
        </div>
        <button
          type="button"
          onClick={this.handleReload}
          className="rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 active:opacity-85"
        >
          Reload App
        </button>
      </div>
    );
  }
}
