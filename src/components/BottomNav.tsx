import React from 'react';
import { FileUp, PieChart, Plus, ReceiptText, Settings } from 'lucide-react';
import { TabKey } from '../types/ledger';

interface BottomNavProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  onOpenQuickAdd: () => void;
  highlightImport?: boolean;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
  onOpenQuickAdd,
  highlightImport = false,
}) => {
  const navBtn = (tab: TabKey, label: string, Icon: React.ComponentType<{ className?: string }>, badge?: boolean) => {
    const active = activeTab === tab;
    return (
      <button
        type="button"
        onClick={() => onSelectTab(tab)}
        className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 flex-1 transition-colors cursor-pointer ${
          active
            ? 'text-slate-900 dark:text-white'
            : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
        }`}
      >
        <div className="relative">
          <Icon className="w-[21px] h-[21px]" />
          {badge && !active && (
            <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#131620]" />
          )}
        </div>
        <span className={`text-[11px] leading-tight ${active ? 'font-semibold' : 'font-medium'}`}>
          {label}
        </span>
      </button>
    );
  };

  return (
    <nav className="shrink-0 bg-white/95 dark:bg-[#131620]/95 backdrop-blur-xl border-t border-slate-200/80 dark:border-white/[0.08] px-2 pt-1.5 safe-pb z-20">
      <div className="flex items-center justify-between">
        {navBtn('ledger', '账单', ReceiptText)}
        {navBtn('stats', '统计', PieChart)}

        <div className="flex items-center justify-center px-2 -mt-4">
          <button
            type="button"
            onClick={onOpenQuickAdd}
            aria-label="记一笔"
            className="w-13 h-13 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-lg shadow-slate-900/20 dark:shadow-black/40 flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
          >
            <Plus className="w-6 h-6" strokeWidth={2.5} />
          </button>
        </div>

        {navBtn('import', '导入', FileUp, highlightImport)}
        {navBtn('manage', '设置', Settings)}
      </div>
    </nav>
  );
};
