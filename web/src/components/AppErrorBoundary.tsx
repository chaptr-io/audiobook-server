import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError, tryRecoverFromChunkError } from '../lib/chunk-recovery';

interface AppErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  reloadingForUpdate: boolean;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    reloadingForUpdate: false,
  };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return {
      hasError: true,
      reloadingForUpdate: false,
    };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, reloadingForUpdate: false });
    }
  }

  componentDidCatch(error: Error, _errorInfo: ErrorInfo) {
    if (isChunkLoadError(error) && tryRecoverFromChunkError()) {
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

    if (this.state.reloadingForUpdate) {
      return (
        <div
          className="flex min-h-[100dvh] flex-col items-center justify-center px-6 text-center"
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
        className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 px-6 text-center"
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
