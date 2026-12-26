import React, { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { formatCompactNumber } from '../utils/format';
import { PeriodBarPoint } from '../utils/statsEngine';

interface PeriodBarChartProps {
  points: PeriodBarPoint[];
  accentColor?: string;
  subtitle?: string;
  drilldownLabel?: (point: PeriodBarPoint) => string;
  onDrilldown?: (point: PeriodBarPoint) => void;
}

/**
 * 通用轻量柱状图：支持全年 12 个月对比、历年对比，点击柱条可查看精确金额并下钻
 */
export const PeriodBarChart: React.FC<PeriodBarChartProps> = ({
  points,
  accentColor = '#3B82F6',
  subtitle = '月度趋势',
  drilldownLabel,
  onDrilldown,
}) => {
  const [activeKey, setActiveKey] = useState<string | null>(null);

  useEffect(() => {
    setActiveKey(null);
  }, [points]);

  const activePoint = points.find((p) => p.key === activeKey) || null;
  const maxVal = Math.max(...points.map((p) => p.amount), 1);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 min-h-[20px]">
        <span>{subtitle}</span>
        {activePoint ? (
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
              {activePoint.fullLabel}：¥{formatCompactNumber(activePoint.amount)}
              {activePoint.count > 0 ? ` (${activePoint.count}笔)` : ''}
            </span>
            {onDrilldown && activePoint.amount > 0 && (
              <button
                type="button"
                onClick={() => onDrilldown(activePoint)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-[10px] font-semibold cursor-pointer"
              >
                <span>{drilldownLabel ? drilldownLabel(activePoint) : '查看'}</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        ) : (
          <span>点击柱条查看金额与明细</span>
        )}
      </div>

      <div className="flex items-end gap-1.5 h-28 pt-3">
        {points.map((p) => {
          const heightPct = p.amount > 0 ? Math.max(10, (p.amount / maxVal) * 100) : 4;
          const isSelected = activeKey === p.key;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => setActiveKey(isSelected ? null : p.key)}
              title={`${p.fullLabel}: ¥${formatCompactNumber(p.amount)}`}
              className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer min-w-0"
            >
              <div className="w-full flex-1 flex items-end justify-center">
                <div
                  className={`w-full max-w-[22px] rounded-t-md transition-all duration-200 ${
                    p.amount === 0
                      ? 'bg-slate-200/70 dark:bg-white/[0.06]'
                      : isSelected
                      ? 'opacity-100 ring-2 ring-offset-1 ring-slate-900/20 dark:ring-white/30'
                      : 'opacity-80 group-hover:opacity-100'
                  }`}
                  style={{
                    height: `${heightPct}%`,
                    backgroundColor: p.amount > 0 ? accentColor : undefined,
                  }}
                />
              </div>
              <span
                className={`text-[10px] tabular-nums truncate max-w-full ${
                  isSelected
                    ? 'font-bold text-slate-900 dark:text-white'
                    : 'text-slate-400'
                }`}
              >
                {p.label.replace('月', '')}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
