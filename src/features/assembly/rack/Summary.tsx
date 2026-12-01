/** Always-visible summary strip: rack units, power, heat, weight, worst PDU and finding counts. */
import { Icon } from '@/ui';
import type { Finding, RackStats } from './logic';
import { formatNumber } from './util';
import styles from './Rack.module.css';

export function Summary({ stats, findings, onOpenReview }: { stats: RackStats; findings: Finding[]; onOpenReview: () => void }) {
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warns = findings.filter((f) => f.severity === 'warn').length;
  const worst = stats.pdus.reduce((m, p) => Math.max(m, p.peakRatio), 0);
  const overWeight = stats.weightKg > stats.weightCapacityKg;
  const cells: { label: string; value: string; bad?: boolean; title: string }[] = [
    { label: 'Unidades', value: `${stats.usedU}/${stats.heightU} U`, title: `${stats.usedU} unidades usadas de ${stats.heightU}` },
    { label: 'Consumo', value: `${formatNumber(stats.typical.watts)} W`, title: `Típico ${formatNumber(stats.typical.watts)} W, pico ${formatNumber(stats.peak.watts)} W` },
    { label: 'Calor', value: `${formatNumber(stats.btuPerHourTypical)} BTU/h`, title: `${formatNumber(stats.coolingTonsTypical, 2)} toneladas de enfriamiento` },
    { label: 'Peso', value: `${formatNumber(stats.weightKg, 0)} kg`, bad: overWeight, title: `Capacidad del rack: ${stats.weightCapacityKg} kg` },
    { label: 'PDU máx.', value: stats.pdus.length ? `${formatNumber(worst * 100)} %` : '—', bad: worst > 0.8, title: 'Carga pico del PDU más cargado sobre su corriente nominal (límite recomendado 80 %)' },
  ];
  return (
    <div className={styles.summary} role="region" aria-label="Resumen del rack">
      {cells.map((c) => (
        <div key={c.label} className={`${styles.sumCell} ${c.bad ? styles.sumBad : ''}`} title={c.title}>
          <span className={styles.sumLabel}>{c.label}</span>
          <span className={styles.sumValue}>
            {c.bad ? '⚠ ' : ''}
            {c.value}
          </span>
        </div>
      ))}
      <button type="button" className={styles.sumFindings} onClick={onOpenReview} aria-label={`Revisión: ${errors} errores, ${warns} avisos`}>
        <Icon name={errors ? 'CircleX' : warns ? 'TriangleAlert' : 'CircleCheck'} size="sm" />
        <span>
          {errors}✕ {warns}!
        </span>
      </button>
    </div>
  );
}
