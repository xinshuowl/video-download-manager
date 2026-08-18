import { useId } from 'react';

export interface AreaDatum {
  label: string;
  value: number;
}

/** 面积折线图（用于每日下载量）。 */
export function AreaChart({ data }: { data: AreaDatum[] }) {
  const gradId = useId();
  const W = 600;
  const H = 180;
  const padX = 8;
  const padTop = 12;
  const padBottom = 26;
  const max = Math.max(1, ...data.map((d) => d.value));
  const n = data.length;

  const x = (i: number) => (n <= 1 ? W / 2 : padX + (i / (n - 1)) * (W - padX * 2));
  const y = (v: number) => padTop + (1 - v / max) * (H - padTop - padBottom);

  const points = data.map((d, i) => `${x(i)},${y(d.value)}`).join(' ');
  const areaPoints = `${padX},${H - padBottom} ${points} ${W - padX},${H - padBottom}`;

  const showEvery = Math.ceil(n / 7);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="每日下载量折线图">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6366f1" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line
          key={f}
          x1={padX}
          x2={W - padX}
          y1={padTop + f * (H - padTop - padBottom)}
          y2={padTop + f * (H - padTop - padBottom)}
          stroke="currentColor"
          strokeOpacity={0.08}
        />
      ))}
      <polygon points={areaPoints} fill={`url(#${gradId})`} />
      <polyline points={points} fill="none" stroke="#6366f1" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {data.map((d, i) => {
        if (i % showEvery !== 0 && i !== n - 1) return null;
        return (
          <g key={i}>
            <circle cx={x(i)} cy={y(d.value)} r="3" fill="#6366f1" stroke="white" strokeWidth="1.5" />
            <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="currentColor" opacity="0.55">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
