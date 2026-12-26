import React from 'react';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || '页面渲染出现意外异常',
    };
  }

  handleEmergencyExport = () => {
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        transactions: JSON.parse(localStorage.getItem('smart_ledger_transactions_v1') || '[]'),
        categories: JSON.parse(localStorage.getItem('smart_ledger_categories_v1') || '[]'),
        customRules: JSON.parse(localStorage.getItem('smart_ledger_rules_v1') || '[]'),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `轻账紧急备份_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-dvh w-full flex items-center justify-center p-6 bg-[#F6F7F9] dark:bg-[#090B10]">
        <div className="w-full max-w-[360px] bg-white dark:bg-[#131620] rounded-[28px] p-6 border border-slate-200/80 dark:border-white/[0.08] shadow-xl text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              页面遇到了一点小问题
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              你的本地账单数据安然无恙。可以尝试刷新恢复，或先导出紧急备份。
            </p>
            {this.state.errorMessage && (
              <div className="text-[11px] text-slate-400 bg-slate-50 dark:bg-white/[0.04] rounded-xl px-3 py-1.5 mt-2 break-all">
                {this.state.errorMessage}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>刷新恢复页面</span>
            </button>
            <button
              type="button"
              onClick={this.handleEmergencyExport}
              className="w-full h-10 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>导出紧急备份 (JSON)</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
