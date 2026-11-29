import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let displayMessage = error.message || 'Unexpected application error.';
    try {
      const parsed = JSON.parse(displayMessage) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string') {
        displayMessage = `Database ${parsed.operationType ?? 'operation'} failed (${parsed.path ?? 'unknown'}): ${parsed.error}`;
      }
    } catch {
      // Not JSON-formatted FirestoreErrorInfo
    }
    return {
      hasError: true,
      message: displayMessage,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('CampusPool ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] p-6 text-[#141413]">
          <div className="gold-card w-full max-w-md overflow-hidden border-red-300">
            <div className="bg-[#141413] px-6 py-4 text-[#FAF9F6]">
              <div className="eyebrow !text-[#A8A29E]">System Recovery</div>
              <h1 className="mt-1 font-display text-base font-bold">Dispatch Error</h1>
            </div>
            <div className="space-y-4 p-6">
              <p className="text-xs leading-relaxed text-[#57534E]">{this.state.message}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="gold-btn bg-[#EA580C] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#C2410C]"
              >
                Reload Dispatch Board
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
