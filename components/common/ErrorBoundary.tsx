import React, { Component, ErrorInfo, ReactNode } from "react";
import { captureAppError, type CapturedAppError } from "../../services/errorRecorderService";
import { ErrorReportModal } from "./ErrorReportModal";

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  capturedError: CapturedAppError | null;
  showReportModal: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    capturedError: null,
    showReportModal: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
    const captured = captureAppError(
      error,
      "react_error_boundary",
      errorInfo?.componentStack || undefined
    );
    if (captured) {
      this.setState({ capturedError: captured });
    }
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[50vh] p-6 text-center">
          <div className="bg-red-100 p-4 rounded-full mb-4">
            <i className="bi bi-exclamation-triangle-fill text-4xl text-red-600"></i>
          </div>
          <h2 className="text-xl font-bold text-gray-800 mb-2">Terjadi Kesalahan</h2>
          <p className="text-gray-600 mb-4 max-w-md">
            Maaf, terjadi kesalahan tak terduga pada halaman ini. Anda dapat memeriksa rincian error dan kejadian sebelumnya atau memuat ulang aplikasi.
          </p>
          <div className="bg-gray-100 p-3 rounded text-left text-xs font-mono text-gray-700 w-full max-w-lg overflow-auto mb-4 border border-gray-300">
            {this.state.error?.toString()}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {this.state.capturedError && (
              <button
                type="button"
                className="px-4 py-2 bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors shadow-sm text-sm font-semibold"
                onClick={() => this.setState({ showReportModal: true })}
              >
                <i className="bi bi-bug-fill mr-1.5"></i> Periksa & Kirim Laporan
              </button>
            )}
            <button
              type="button"
              className="px-4 py-2 bg-slate-200 text-slate-800 rounded-lg hover:bg-slate-300 transition-colors text-sm font-semibold"
              onClick={() =>
                this.setState({
                  hasError: false,
                  error: null,
                  capturedError: null,
                  showReportModal: false,
                })
              }
            >
              <i className="bi bi-arrow-clockwise mr-1.5"></i> Coba Buka Lagi
            </button>
            <button
              type="button"
              className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors shadow-sm text-sm font-semibold"
              onClick={() => window.location.reload()}
            >
              <i className="bi bi-arrow-repeat mr-1.5"></i> Muat Ulang Aplikasi
            </button>
          </div>
          <ErrorReportModal
            error={this.state.showReportModal ? this.state.capturedError : null}
            onClose={() => this.setState({ showReportModal: false })}
          />
        </div>
      );
    }

    return (this as any).props.children;
  }
}