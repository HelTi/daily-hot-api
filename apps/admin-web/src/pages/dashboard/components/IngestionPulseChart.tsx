import { useMemo, useState } from 'react';
import type { DashboardIngestionBucket } from '@contracts';
import { computePulseBars, formatIntegerCount } from '../dashboardHelpers';

const SVG_WIDTH = 600;
const SVG_HEIGHT = 132;
const TOP_PADDING = 14;
const BOTTOM_PADDING = 24;

/**
 * 纯 SVG 采集脉冲柱图（24h 细柱 / 7d 宽柱），零外部图表库依赖。
 */
export function IngestionPulseChart({
  buckets,
  range,
}: {
  buckets: readonly DashboardIngestionBucket[];
  range: '24h' | '7d';
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { maxCount, bars } = useMemo(
    () =>
      computePulseBars(
        buckets.map((bucket) => bucket.count),
        SVG_WIDTH,
        SVG_HEIGHT,
        { topPadding: TOP_PADDING, bottomPadding: BOTTOM_PADDING },
      ),
    [buckets],
  );

  if (buckets.length === 0) {
    return null;
  }

  const activeBucket =
    activeIndex !== null ? (buckets[activeIndex] ?? null) : null;
  const activeBar = activeIndex !== null ? (bars[activeIndex] ?? null) : null;
  const midIndex = Math.floor((buckets.length - 1) / 2);
  const lastIndex = buckets.length - 1;
  const baselineY = SVG_HEIGHT - BOTTOM_PADDING;
  const midGuideY = TOP_PADDING + (baselineY - TOP_PADDING) / 2;

  return (
    <div
      className="dashboard-pulse-chart-wrap"
      onMouseLeave={() => setActiveIndex(null)}
    >
      {activeBucket && activeBar && (
        <div
          className="dashboard-pulse-tooltip"
          style={{
            left: `${Math.min(86, Math.max(14, ((activeBar.hitX + activeBar.hitWidth / 2) / SVG_WIDTH) * 100))}%`,
          }}
        >
          <span className="dashboard-pulse-tooltip-time">
            {activeBucket.label}
            {range === '24h' ? ' 时段' : ''}
          </span>
          <strong>{formatIntegerCount(activeBucket.count)} 条</strong>
        </div>
      )}

      <svg
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        className="dashboard-pulse-svg"
        role="img"
        aria-label={
          range === '24h'
            ? '近 24 小时每小时热榜入库量柱图'
            : '近 7 天每日热榜入库量柱图'
        }
      >
        <line
          x1={0}
          x2={SVG_WIDTH}
          y1={TOP_PADDING}
          y2={TOP_PADDING}
          stroke="#eef2f7"
          strokeDasharray="3 3"
        />
        <line
          x1={0}
          x2={SVG_WIDTH}
          y1={midGuideY}
          y2={midGuideY}
          stroke="#eef2f7"
          strokeDasharray="3 3"
        />
        <line
          x1={0}
          x2={SVG_WIDTH}
          y1={baselineY}
          y2={baselineY}
          stroke="#e2e8f0"
        />

        {maxCount > 0 && (
          <text
            x={SVG_WIDTH - 2}
            y={TOP_PADDING - 3}
            textAnchor="end"
            fontSize="10"
            fill="#94a3b8"
          >
            峰值 {formatIntegerCount(maxCount)}
          </text>
        )}

        {bars.map((bar) => {
          const isActive = bar.index === activeIndex;
          const bucket = buckets[bar.index];
          const isEmpty = (bucket?.count ?? 0) === 0;
          const fill = isActive ? '#2563eb' : isEmpty ? '#e2e8f0' : '#93c5fd';

          return (
            <g key={bar.index}>
              <rect
                x={bar.x}
                y={bar.y}
                width={bar.width}
                height={bar.height}
                rx={2}
                fill={fill}
                className="dashboard-pulse-bar"
              />
              <rect
                x={bar.hitX}
                y={0}
                width={bar.hitWidth}
                height={baselineY}
                fill="transparent"
                tabIndex={0}
                aria-label={`${bucket?.label ?? ''} 入库 ${bucket?.count ?? 0} 条`}
                onMouseEnter={() => setActiveIndex(bar.index)}
                onFocus={() => setActiveIndex(bar.index)}
                onBlur={() => setActiveIndex(null)}
              />
            </g>
          );
        })}

        <text
          x={2}
          y={SVG_HEIGHT - 6}
          textAnchor="start"
          fontSize="10"
          fill="#94a3b8"
        >
          {buckets[0]?.label}
        </text>
        {midIndex > 0 && midIndex < lastIndex && (
          <text
            x={SVG_WIDTH / 2}
            y={SVG_HEIGHT - 6}
            textAnchor="middle"
            fontSize="10"
            fill="#94a3b8"
          >
            {buckets[midIndex]?.label}
          </text>
        )}
        <text
          x={SVG_WIDTH - 2}
          y={SVG_HEIGHT - 6}
          textAnchor="end"
          fontSize="10"
          fill="#94a3b8"
        >
          {buckets[lastIndex]?.label}
        </text>
      </svg>
    </div>
  );
}
