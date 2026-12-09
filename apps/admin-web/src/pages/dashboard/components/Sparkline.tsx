import { useId } from 'react';
import { buildSparklinePath } from '../dashboardHelpers';

/** 64×22px 纯 SVG 趋势微折线，零外部图表依赖。 */
export function Sparkline({
  values,
  width = 64,
  height = 22,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
}) {
  const gradientId = useId();
  const { linePath, areaPath } = buildSparklinePath(values, width, height, 2);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="dashboard-sparkline"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#2563eb" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        fill="none"
        stroke="#2563eb"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
