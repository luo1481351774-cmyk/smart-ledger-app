import React from 'react';
import { formatCompactNumber } from '../utils/format';

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color: string;
  percent: number;
}

interface DonutChartProps {
  slices: DonutSlice[];
  total: number;
  centerLabel: string;
  selectedId: string | null;
  privacyHidden?: boolean;
  onSelect: (id: string | null) => void;
}

export const DonutChart: React.FC<DonutChartProps> = ({
  slices,
  total,
  centerLabel,
  selectedId,
  privacyHidden = false,
  onSelect,
}) => {
  const size = 188;
  const strokeWidth = 24;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const selectedSlice = slices.find((s) => s.id === selectedId);
  let cumulative = 0;

  return (
    <div className="relative flex items-center justify-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        {/* 背景底环 */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-100 dark:text-white/[0.06]"
        />

        {slices.map((slice) => {
          const ratio = total > 0 ? slice.value / total : 0;
          const dashLength = Math.max(0, ratio * circumference - (slices.length > 1 ? 2.5 : 0));
          const dashOffset = -cumulative * circumference;
          cumulative += ratio;

          const isSelected = selectedId === slice.id;
          const isDimmed = selectedId !== null && !isSelected;

          return (
            <circle
              key={slice.id}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={slice.color}
              strokeWidth={isSelected ? strokeWidth + 4 : strokeWidth}
              strokeDasharray={`${dashLength} ${circumference}`}
              strokeDashoffset={dashOffset}
              strokeLinecap="butt"
              opacity={isDimmed ? 0.35 : 1}
              className="transition-all duration-300 cursor-pointer"
              onClick={() => onSelect(isSelected ? null : slice.id)}
            />
          );
        })}
      </svg>

      {/* 中心汇总文字 */}
      <button
        type="button"
        onClick={() => onSelect(null)}
        className="absolute inset-0 m-auto w-[112px] h-[112px] rounded-full flex flex-col items-center justify-center text-center cursor-pointer"
      >
        <span className="text-[11px] font-medium text-slate-400 dark:text-slate-400 truncate max-w-[96px]">
          {selectedSlice ? `${selectedSlice.label} · ${selectedSlice.percent.toFixed(1)}%` : centerLabel}
        </span>
        <span className="text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-white mt-0.5">
          {privacyHidden
            ? '¥••••'
            : `¥${formatCompactNumber(selectedSlice ? selectedSlice.value : total)}`}
        </span>
      </button>
    </div>
  );
};
