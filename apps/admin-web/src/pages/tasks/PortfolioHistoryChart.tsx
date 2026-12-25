import { useMemo, useState } from 'react';
import { Card, Flex, Segmented, Space, Typography } from 'antd';
import type { CustomTaskPortfolioHistoryPoint } from '@contracts';
import { formatCurrencyYuan, formatSignedPercent } from './customTaskHelpers';

type ChartMetric = 'asset' | 'pnl' | 'pnlPercent';

export interface PortfolioHistoryChartProps {
  points: CustomTaskPortfolioHistoryPoint[];
}

const CHART_WIDTH = 720;
const CHART_HEIGHT = 190;
const PAD_LEFT = 64;
const PAD_RIGHT = 20;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;

function getMetricValue(
  point: CustomTaskPortfolioHistoryPoint,
  metric: ChartMetric,
): number | undefined {
  if (metric === 'asset') return point.totalAssetValue;
  if (metric === 'pnl') return point.totalPnl;
  return point.totalPnlPercent;
}

function formatMetricLabel(
  val: number | undefined,
  metric: ChartMetric,
): string {
  if (val === undefined) return '—';
  if (metric === 'asset') return formatCurrencyYuan(val);
  if (metric === 'pnl') return formatCurrencyYuan(val, true);
  return formatSignedPercent(val);
}

function formatAxisTick(val: number, metric: ChartMetric): string {
  if (metric === 'pnlPercent') return `${val.toFixed(1)}%`;
  const abs = Math.abs(val);
  if (abs >= 10000) return `${(val / 10000).toFixed(1)}万`;
  return val.toFixed(0);
}

function pnlColor(value: number | undefined): string | undefined {
  if (value === undefined || value === 0) return undefined;
  return value > 0 ? '#cf1322' : '#15803d';
}

export function PortfolioHistoryChart({ points }: PortfolioHistoryChartProps) {
  const [metric, setMetric] = useState<ChartMetric>('asset');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const validPoints = useMemo(
    () => points.filter((point) => getMetricValue(point, metric) !== undefined),
    [metric, points],
  );

  const chartData = useMemo(() => {
    if (validPoints.length < 2) return null;
    const values = validPoints.map((p) => getMetricValue(p, metric)!);
    let minVal = Math.min(...values);
    let maxVal = Math.max(...values);
    if (metric !== 'asset') {
      minVal = Math.min(minVal, 0);
      maxVal = Math.max(maxVal, 0);
    }
    const span = maxVal - minVal || Math.max(Math.abs(maxVal) * 0.1, 1);
    const pad = span * 0.12;
    const domainMin = minVal - pad;
    const domainMax = maxVal + pad;
    const domainSpan = domainMax - domainMin;

    const plotW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
    const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const coords = validPoints.map((point, idx) => {
      const value = getMetricValue(point, metric)!;
      const x =
        PAD_LEFT +
        (validPoints.length === 1
          ? plotW / 2
          : (idx / (validPoints.length - 1)) * plotW);
      const y = PAD_TOP + plotH - ((value - domainMin) / domainSpan) * plotH;
      return { x, y, point, value };
    });

    const linePath = coords
      .map(
        (c, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`,
      )
      .join(' ');
    const areaPath =
      `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(PAD_TOP + plotH).toFixed(1)} ` +
      `L ${coords[0].x.toFixed(1)} ${(PAD_TOP + plotH).toFixed(1)} Z`;

    const ticks = [domainMax, (domainMax + domainMin) / 2, domainMin].map(
      (value) => ({
        value,
        y: PAD_TOP + plotH - ((value - domainMin) / domainSpan) * plotH,
      }),
    );

    const zeroY =
      metric !== 'asset' && domainMin < 0 && domainMax > 0
        ? PAD_TOP + plotH - ((0 - domainMin) / domainSpan) * plotH
        : null;

    const latest = values[values.length - 1];
    const strokeColor =
      metric === 'asset' ? '#2563eb' : latest >= 0 ? '#cf1322' : '#15803d';

    return { coords, linePath, areaPath, ticks, zeroY, strokeColor };
  }, [metric, validPoints]);

  if (points.length === 0) return null;

  const latestPoint = points[points.length - 1];
  const activePoint =
    hoverIdx !== null && chartData?.coords[hoverIdx]
      ? chartData.coords[hoverIdx].point
      : latestPoint;

  return (
    <Card
      size="small"
      title={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <span>组合净值与盈亏趋势（近 {points.length} 个记录日）</span>
          <Segmented<ChartMetric>
            size="small"
            value={metric}
            onChange={(val) => {
              setMetric(val);
              setHoverIdx(null);
            }}
            options={[
              { value: 'asset', label: '总资产' },
              { value: 'pnl', label: '累计盈亏' },
              { value: 'pnlPercent', label: '收益率%' },
            ]}
          />
        </Flex>
      }
    >
      <Flex vertical gap={8}>
        <Space wrap size={16} style={{ fontSize: 12 }}>
          <Typography.Text type="secondary">
            日期：<Typography.Text strong>{activePoint.date}</Typography.Text>
          </Typography.Text>
          <Typography.Text type="secondary">
            总资产：
            <Typography.Text strong>
              {formatCurrencyYuan(activePoint.totalAssetValue)}
            </Typography.Text>
          </Typography.Text>
          <Typography.Text type="secondary">
            当日盈亏：
            <Typography.Text
              strong
              style={{ color: pnlColor(activePoint.totalDayPnl) }}
            >
              {activePoint.totalDayPnl !== undefined
                ? `${formatCurrencyYuan(activePoint.totalDayPnl, true)} (${formatSignedPercent(activePoint.totalDayPnlPercent)})`
                : '—'}
            </Typography.Text>
          </Typography.Text>
          <Typography.Text type="secondary">
            累计盈亏：
            <Typography.Text
              strong
              style={{ color: pnlColor(activePoint.totalPnl) }}
            >
              {activePoint.totalPnl !== undefined
                ? `${formatCurrencyYuan(activePoint.totalPnl, true)} (${formatSignedPercent(activePoint.totalPnlPercent)})`
                : '—'}
            </Typography.Text>
          </Typography.Text>
          {activePoint.hs300ChangePercent !== undefined && (
            <Typography.Text type="secondary">
              沪深300：
              <Typography.Text
                strong
                style={{ color: pnlColor(activePoint.hs300ChangePercent) }}
              >
                {formatSignedPercent(activePoint.hs300ChangePercent)}
              </Typography.Text>
            </Typography.Text>
          )}
        </Space>

        {!chartData ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            当前已有 {validPoints.length} 条记录，积累 2 个交易日后将自动绘制{' '}
            {metric === 'asset'
              ? '总资产'
              : metric === 'pnl'
                ? '累计盈亏'
                : '收益率'}{' '}
            趋势曲线（当前值：
            {formatMetricLabel(
              validPoints[0]
                ? getMetricValue(validPoints[0], metric)
                : undefined,
              metric,
            )}
            ）。
          </Typography.Text>
        ) : (
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            style={{ width: '100%', height: 'auto', display: 'block' }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {chartData.ticks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={PAD_LEFT}
                  x2={CHART_WIDTH - PAD_RIGHT}
                  y1={tick.y}
                  y2={tick.y}
                  stroke="#e5e7eb"
                  strokeDasharray="3 3"
                />
                <text
                  x={PAD_LEFT - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="#64748b"
                >
                  {formatAxisTick(tick.value, metric)}
                </text>
              </g>
            ))}

            {chartData.zeroY !== null && (
              <line
                x1={PAD_LEFT}
                x2={CHART_WIDTH - PAD_RIGHT}
                y1={chartData.zeroY}
                y2={chartData.zeroY}
                stroke="#94a3b8"
                strokeWidth="1"
              />
            )}

            <path
              d={chartData.areaPath}
              fill={chartData.strokeColor}
              opacity="0.08"
            />
            <path
              d={chartData.linePath}
              fill="none"
              stroke={chartData.strokeColor}
              strokeWidth="2"
              strokeLinejoin="round"
            />

            {chartData.coords.map((c, idx) => {
              const isHovered = hoverIdx === idx;
              return (
                <g key={c.point.runId}>
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isHovered ? 5 : 3}
                    fill={chartData.strokeColor}
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={12}
                    fill="transparent"
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoverIdx(idx)}
                  />
                </g>
              );
            })}

            <text
              x={PAD_LEFT}
              y={CHART_HEIGHT - 6}
              fontSize="11"
              fill="#64748b"
            >
              {validPoints[0].date}
            </text>
            <text
              x={CHART_WIDTH - PAD_RIGHT}
              y={CHART_HEIGHT - 6}
              textAnchor="end"
              fontSize="11"
              fill="#64748b"
            >
              {validPoints[validPoints.length - 1].date}
            </text>
          </svg>
        )}
      </Flex>
    </Card>
  );
}
