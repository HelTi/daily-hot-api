import { computeMeterPercent, resolveMeterStatus } from '../dashboardHelpers';

/** 4px 圆角细轨进度条，按阈值切换 normal / warning / danger 语义色。 */
export function HairlineMeter({
  value,
  max,
  blocked = false,
  label,
}: {
  value: number;
  max: number;
  blocked?: boolean;
  label?: string;
}) {
  const percent = computeMeterPercent(value, max);
  const status = resolveMeterStatus(percent, blocked);

  return (
    <div
      className="dashboard-meter"
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={`dashboard-meter-fill is-${status}`}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
