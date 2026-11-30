import type { CSSProperties, ReactNode } from 'react';
import clsx from 'clsx';

type Tone = 'default' | 'primary' | 'danger' | 'success' | 'warning';

interface Props {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  size?: 'lg' | 'md';
  /** Etiqueta corta a la derecha del título (p. ej. «13%», «Con IVA»). */
  tag?: string;
  tagTone?: 'primary' | 'success' | 'danger' | 'warning' | 'info';
  /** Serie para la minigráfica (se normaliza sola). */
  spark?: number[];
  sparkColor?: string;
  style?: CSSProperties;
}

/** Polilínea normalizada de 0..200 × 2..32 para la minigráfica. */
export function sparkPoints(values: number[]): string {
  if (values.length < 2) return '';
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  return values
    .map((v, i) => `${((i * 200) / (values.length - 1)).toFixed(1)},${(32 - ((v - min) / span) * 30).toFixed(1)}`)
    .join(' ');
}

export function KpiCard({ label, value, hint, tone = 'default', size = 'lg', tag, tagTone, spark, sparkColor, style }: Props) {
  const points = spark ? sparkPoints(spark) : '';
  return (
    <div className="kpi-card" style={style}>
      <div className="kpi-label">
        <span>{label}</span>
        {tag && <span className={clsx('kpi-tag', tagTone)}>{tag}</span>}
      </div>
      <div
        className={clsx('kpi-value', tone !== 'default' && tone)}
        style={size === 'md' ? { fontSize: 'var(--text-2xl)' } : undefined}
      >
        {value}
      </div>
      {points && (
        <svg className="kpi-spark" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true">
          <polyline points={points} fill="none" stroke={sparkColor ?? 'var(--brand-primary)'} strokeWidth="2"
            strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {hint && <div className="kpi-sub">{hint}</div>}
    </div>
  );
}
