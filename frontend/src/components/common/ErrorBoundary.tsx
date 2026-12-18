import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "界面渲染异常" };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen seed-canvas flex items-center justify-center p-6">
          <div className="max-w-sm w-full seed-panel rounded-2xl p-6 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
            <h2 className="text-sm font-semibold text-slate-900">界面遇到意外状态</h2>
            <p className="text-xs text-slate-500 font-mono break-all">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="seed-btn px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重新加载
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
