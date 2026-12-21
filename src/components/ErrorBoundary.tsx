import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isPermissionError: boolean;
  isQuotaError: boolean;
  isBillingError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      isPermissionError: false,
      isQuotaError: false,
      isBillingError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = error?.message || 'An unexpected error occurred.';
    let isPermissionError = false;
    let isQuotaError = false;
    let isBillingError = false;

    const classify = (raw: string, operationType?: string, path?: string) => {
      const lower = raw.toLowerCase();
      if (lower.includes('billing')) {
        isBillingError = true;
        message =
          'Firestore access on this Firebase project is blocked because Cloud Billing was disabled or unlinked. Re-enable billing on the project or re-provision a free-tier Firebase database.';
      } else if (lower.includes('quota')) {
        isQuotaError = true;
        message = 'Firestore daily free-tier quota exceeded. Quota resets daily at midnight Pacific.';
      } else if (lower.includes('permission') || lower.includes('insufficient')) {
        isPermissionError = true;
        message = `Access denied during ${operationType ?? 'database'} operation on ${path ?? 'resource'}. Please confirm your station role with the Control Tower admin.`;
      }
    };

    try {
      const parsed = JSON.parse(message) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error;
        classify(parsed.error, parsed.operationType, parsed.path);
      } else {
        classify(message);
      }
    } catch {
      classify(message);
    }

    return { hasError: true, message, isPermissionError, isQuotaError, isBillingError };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  {this.state.isBillingError
                    ? 'Firebase Billing Required'
                    : this.state.isPermissionError
                      ? 'Station Access Restricted'
                      : this.state.isQuotaError
                        ? 'Database Quota Reached'
                        : 'Application Error'}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">{this.state.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] px-4 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
