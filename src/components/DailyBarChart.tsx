import React, { useState } from 'react';
import { formatCompactNumber } from '../utils/format';

export interface DailyPoint {
  day: number;
  date: string;
  amount: number;
}

interface DailyBarChartProps {
  points: DailyPoint[];
  accentColor?: string;
}

export const DailyBarChart: React.FC<DailyBarChartProps> = ({
  points,
  accentColor = '#0F172A',
}) => {
  const [activeDay, setActiveDay] = useState<DailyPoint | null>(null);
  const maxVal = Math.max(...points.map((p) => p.amount), 1);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-slate-400 h-4">
        <span>每日趋势</span>
        {activeDay ? (
          <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
            {activeDay.date}：¥{formatCompactNumber(activeDay.amount)}
          </span>
        ) : (
          <span>点击柱条查看当日金额</span>
        )}
      </div>

      <div className="flex items-end gap-[3px] h-24 pt-2">
        {points.map((p) => {
          const heightPct = p.amount > 0 ? Math.max(8, (p.amount / maxVal) * 100) : 3;
          const isSelected = activeDay?.date === p.date;
          return (
            <button
              key={p.date}
              type="button"
              onClick={() => setActiveDay(isSelected ? null : p)}
              title={`${p.date}: ¥${formatCompactNumber(p.amount)}`}
              className="flex-1 h-full flex items-end justify-center group cursor-pointer"
            >
              <div
                className={`w-full rounded-t-[3px] transition-all duration-200 ${
                  p.amount === 0
                    ? 'bg-slate-200/70 dark:bg-white/[0.06]'
                    : isSelected
                    ? 'opacity-100 scale-x-110'
                    : 'opacity-75 group-hover:opacity-100'
                }`}
                style={{
                  height: `${heightPct}%`,
                  backgroundColor: p.amount > 0 ? accentColor : undefined,
                }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] text-slate-400 tabular-nums px-0.5">
        <span>1日</span>
        <span>10日</span>
        <span>20日</span>
        <span>{points.length}日</span>
      </div>
    </div>
  );
};
