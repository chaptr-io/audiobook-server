import { useId, useMemo, useState } from 'react';
import { formatDurationLong } from '../../../lib/format';
import type { DailyListeningPoint, TrendGranularity } from '../../../types/api';

interface TrendChartProps {
  points: DailyListeningPoint[];
  granularity: TrendGranularity;
  dailyGoalMinutes?: number | null;
  onSelectPoint?: (point: DailyListeningPoint) => void;
}

const CHART_WIDTH = 640;
const CHART_HEIGHT = 210;
const PAD_LEFT = 42;
const PAD_RIGHT = 16;
const PAD_TOP = 18;
const PAD_BOTTOM = 30;

function computeNiceMax(rawMax: number): number {
  if (rawMax <= 10) return 10;
  if (rawMax <= 30) return Math.ceil(rawMax / 10) * 10;
  if (rawMax <= 120) return Math.ceil(rawMax / 20) * 20;
  if (rawMax <= 600) return Math.ceil(rawMax / 60) * 60;
  return Math.ceil(rawMax / 120) * 120;
}

function formatYAxisMinutes(mins: number): string {
  if (mins === 0) return '0';
  if (mins >= 120 && mins % 60 === 0) return `${mins / 60}h`;
  return `${mins}m`;
}

export function TrendChart({
  points,
  granularity,
  dailyGoalMinutes,
  onSelectPoint,
}: TrendChartProps) {
  const gradientId = useId();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const showGoalLine =
    granularity === 'daily' && typeof dailyGoalMinutes === 'number' && dailyGoalMinutes > 0;

  const { yMax, yTicks, coords, areaPath, linePath, barWidth } = useMemo(() => {
    const maxDataMin = points.reduce((acc, p) => Math.max(acc, p.seconds / 60), 0);
    const goalMin = showGoalLine ? dailyGoalMinutes! : 0;
    const niceMax = computeNiceMax(Math.max(maxDataMin, goalMin, 10));
    const ticks = [0, Math.round(niceMax / 2), niceMax];

    const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
    const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
    const count = Math.max(points.length, 1);

    const computed = points.map((p, idx) => {
      const x = count === 1 ? PAD_LEFT + plotW / 2 : PAD_LEFT + (idx / (count - 1)) * plotW;
      const mins = p.seconds / 60;
      const y = PAD_TOP + plotH - (Math.min(mins, niceMax) / niceMax) * plotH;
      return { x, y, point: p };
    });

    const line = computed
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const baseY = (PAD_TOP + plotH).toFixed(1);
    const area =
      computed.length > 0
        ? `${line} L ${computed[computed.length - 1]!.x.toFixed(1)} ${baseY} L ${computed[0]!.x.toFixed(1)} ${baseY} Z`
        : '';

    const bw = Math.max(3, Math.min(24, plotW / Math.max(count * 1.6, 1)));

    return {
      yMax: niceMax,
      yTicks: ticks,
      coords: computed,
      areaPath: area,
      linePath: line,
      barWidth: bw,
    };
  }, [dailyGoalMinutes, points, showGoalLine]);

  if (points.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-stone-500">
        No listening data for this timeframe.
      </div>
    );
  }

  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const baseY = PAD_TOP + plotH;
  const goalY = showGoalLine
    ? PAD_TOP + plotH - (Math.min(dailyGoalMinutes!, yMax) / yMax) * plotH
    : null;

  // Choose evenly spaced x-axis labels (~6 max)
  const labelStep = Math.max(1, Math.ceil(points.length / 6));
  const useBars = points.length <= 31;
  const activeCoord = hoveredIdx !== null ? (coords[hoveredIdx] ?? null) : null;

  return (
    <div className="relative select-none">
      {/* Interactive Tooltip Header */}
      <div className="mb-1.5 flex min-h-[20px] items-center justify-between gap-2 text-xs">
        {activeCoord ? (
          <div className="flex items-center gap-2 text-stone-200">
            <span className="font-semibold text-amber-300">{activeCoord.point.label}</span>
            <span className="text-stone-500">•</span>
            <span className="font-medium">
              {activeCoord.point.seconds > 0
                ? formatDurationLong(activeCoord.point.seconds)
                : '0 min'}
            </span>
            {granularity === 'daily' && onSelectPoint && activeCoord.point.seconds > 0 && (
              <span className="hidden text-[11px] text-stone-500 sm:inline">
                (click to view sessions)
              </span>
            )}
          </div>
        ) : (
          <span className="text-[11px] text-stone-500">
            {granularity === 'daily'
              ? 'Hover or tap a day to inspect'
              : granularity === 'weekly'
                ? 'Weekly totals'
                : 'Monthly totals'}
          </span>
        )}
        {showGoalLine && (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-emerald-400" />
            Goal {dailyGoalMinutes}m
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label="Listening trend chart"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--theme-accent, #fbbf24)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--theme-accent, #fbbf24)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines + Y-axis labels */}
        {yTicks.map((tick) => {
          const y = PAD_TOP + plotH - (tick / yMax) * plotH;
          return (
            <g key={tick}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={CHART_WIDTH - PAD_RIGHT}
                y2={y}
                stroke="currentColor"
                strokeOpacity="0.12"
                className="text-stone-400"
              />
              <text
                x={PAD_LEFT - 8}
                y={y + 3.5}
                textAnchor="end"
                className="fill-stone-500 text-[10px]"
              >
                {formatYAxisMinutes(tick)}
              </text>
            </g>
          );
        })}

        {/* Daily goal reference line */}
        {goalY !== null && (
          <line
            x1={PAD_LEFT}
            y1={goalY}
            x2={CHART_WIDTH - PAD_RIGHT}
            y2={goalY}
            stroke="var(--color-emerald-400, #34d399)"
            strokeWidth="1.25"
            strokeDasharray="4 4"
            strokeOpacity="0.75"
          />
        )}

        {/* Area + Line or Bars */}
        {useBars ? (
          coords.map((c, idx) => {
            const h = Math.max(c.point.seconds > 0 ? 3 : 0, baseY - c.y);
            const isHovered = hoveredIdx === idx;
            const hitGoal = showGoalLine && c.point.seconds / 60 >= dailyGoalMinutes!;
            return (
              <rect
                key={c.point.date}
                x={c.x - barWidth / 2}
                y={baseY - h}
                width={barWidth}
                height={h}
                rx={Math.min(4, barWidth / 2)}
                className={`transition-opacity ${
                  hitGoal
                    ? isHovered
                      ? 'fill-emerald-300'
                      : 'fill-emerald-400/85'
                    : isHovered
                      ? 'fill-amber-300'
                      : 'fill-amber-500/85'
                }`}
              />
            );
          })
        ) : (
          <>
            {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
            {linePath && (
              <path
                d={linePath}
                fill="none"
                stroke="var(--theme-accent, #fbbf24)"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {/* Active hover indicator */}
        {activeCoord && (
          <g className="pointer-events-none">
            <line
              x1={activeCoord.x}
              y1={PAD_TOP}
              x2={activeCoord.x}
              y2={baseY}
              stroke="var(--theme-accent, #fbbf24)"
              strokeOpacity="0.35"
              strokeDasharray="2 3"
            />
            {!useBars && (
              <circle
                cx={activeCoord.x}
                cy={activeCoord.y}
                r="4"
                className="fill-amber-400 stroke-stone-950"
                strokeWidth="2"
              />
            )}
          </g>
        )}

        {/* X-axis labels */}
        {coords.map((c, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === coords.length - 1;
          if (!isFirst && !isLast && idx % labelStep !== 0) return null;
          if (!isLast && coords.length - 1 - idx < Math.max(1, Math.floor(labelStep / 2))) {
            return null;
          }
          return (
            <text
              key={`lbl-${c.point.date}`}
              x={c.x}
              y={CHART_HEIGHT - 8}
              textAnchor={isFirst ? 'start' : isLast ? 'end' : 'middle'}
              className="fill-stone-500 text-[10px]"
            >
              {c.point.label}
            </text>
          );
        })}

        {/* Invisible interactive hit columns */}
        {coords.map((c, idx) => {
          const prevX = idx > 0 ? (coords[idx - 1]!.x + c.x) / 2 : PAD_LEFT;
          const nextX =
            idx < coords.length - 1 ? (c.x + coords[idx + 1]!.x) / 2 : CHART_WIDTH - PAD_RIGHT;
          const clickable =
            granularity === 'daily' && Boolean(onSelectPoint) && c.point.seconds > 0;
          return (
            <rect
              key={`hit-${c.point.date}`}
              x={prevX}
              y={PAD_TOP}
              width={Math.max(4, nextX - prevX)}
              height={plotH}
              fill="transparent"
              className={clickable ? 'cursor-pointer' : ''}
              onMouseEnter={() => setHoveredIdx(idx)}
              onClick={() => {
                setHoveredIdx(idx);
                if (clickable && onSelectPoint) {
                  onSelectPoint(c.point);
                }
              }}
            />
          );
        })}
      </svg>
    </div>
  );
}
