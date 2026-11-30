import { useMemo, useState } from 'react';
import { Badge, Button, Callout, Card, DataTable, Field, KeyValue, NumberInput, Select, Stack, Term } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, useToolQuery } from '../shared';
import {
  RAID_LEVELS, RAID_LEVEL_INFO, calculateRaid, compareRaidLevels, raidSurvival, uniformDisks, validSpanCounts,
  type RaidComparisonRow, type RaidLevel, type RaidResult, type StorageUnit,
} from './logic';
import { Steps, num, pickOne } from './common';
import styles from './sys.module.css';

const DEFAULTS = { level: '5', n: '4', size: '4', unit: 'TB', spares: '0', spans: '', rate: '100' };
const UNITS: StorageUnit[] = ['GB', 'TB', 'GiB', 'TiB'];
const SEG_LABEL = { data: 'D', parity: 'P', mirror: 'M', spare: 'HS', unused: '' } as const;
const SEG_NAME = { data: 'Datos', parity: 'Parity', mirror: 'Mirror (copia)', spare: 'Hot spare', unused: 'Sin usar' } as const;
const PRESETS: Array<{ label: string; patch: Partial<typeof DEFAULTS> }> = [
  { label: '4 × 4 TB en RAID 5', patch: { level: '5', n: '4', size: '4', spares: '0' } },
  { label: '6 × 8 TB en RAID 6', patch: { level: '6', n: '6', size: '8', spares: '0' } },
  { label: '4 × 2 TB en RAID 10', patch: { level: '10', n: '4', size: '2', spares: '0' } },
  { label: '8 × 4 TB RAID 5 + spare', patch: { level: '5', n: '8', size: '4', spares: '1' } },
];

export default function RaidTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const level = pickOne(q.level, RAID_LEVELS, '5') as RaidLevel;
  const unit = pickOne(q.unit, UNITS, 'TB');
  const n = Math.max(0, Math.min(48, Math.floor(num(q.n) ?? 0)));
  const size = num(q.size);
  const spares = Math.max(0, Math.floor(num(q.spares) ?? 0));
  const spans = num(q.spans);
  const rate = num(q.rate) ?? 100;
  const diskSizes = useMemo(() => (size !== null && n > 0 ? uniformDisks(n, size) : []), [n, size]);

  const res = useMemo(
    () => (diskSizes.length > 0 ? calculateRaid({ level, diskSizes, unit, hotSpares: spares, ...(spans ? { spans } : {}), rebuildRateMBps: rate }) : null),
    [level, diskSizes, unit, spares, spans, rate],
  );
  const cmp = useMemo(() => (diskSizes.length > 0 ? compareRaidLevels({ diskSizes, unit, hotSpares: spares, rebuildRateMBps: rate }) : null), [diskSizes, unit, spares, rate]);
  const r: RaidResult | null = res && res.ok ? res.value : null;
  const err = res && !res.ok ? res.error.message : size === null || n === 0 ? 'Escribe cuántos disks tienes y el tamaño de cada uno.' : null;
  const survival = r ? raidSurvival(level, r.layout, failed) : null;
  const spanOptions = level === '50' || level === '60' ? validSpanCounts(level, Math.max(0, n - spares)) : [];

  const toggle = (i: number) => setFailed((prev) => { const next = new Set(prev); if (next.has(i)) next.delete(i); else next.add(i); return next; });
  const change = (patch: Partial<typeof DEFAULTS>) => { setFailed(new Set()); set(patch); };

  return (
    <Stack gap={4}>
      <div className={styles.cols}>
        <Card padding="md" title="Tu array">
          <Stack gap={3}>
            <Field label={<><Term id="raid">RAID</Term> nivel</>}>
              <Select value={level} onValueChange={(v) => change({ level: v, spans: '' })} options={RAID_LEVELS.map((l) => ({ value: l, label: `${RAID_LEVEL_INFO[l].name} · ${RAID_LEVEL_INFO[l].technique}` }))} />
            </Field>
            <div className={styles.pair}>
              <Field label="Cantidad de disks (con spares)">
                <NumberInput value={n || null} min={1} max={48} step={1} onValueChange={(v) => change({ n: v === null ? '' : String(v) })} />
              </Field>
              <Field label={<><Term id="hot-spare">Hot spares</Term></>}>
                <NumberInput value={spares} min={0} max={8} step={1} onValueChange={(v) => change({ spares: String(v ?? 0) })} />
              </Field>
            </div>
            <div className={styles.pair}>
              <Field label="Tamaño de cada disk" error={size === null ? 'Escribe un número.' : undefined}>
                <NumberInput value={size} min={0} step={1} onValueChange={(v) => change({ size: v === null ? '' : String(v) })} hideSteppers />
              </Field>
              <Field label="Unidad">
                <Select value={unit} onValueChange={(v) => change({ unit: v })} options={UNITS.map((u) => ({ value: u, label: u }))} />
              </Field>
            </div>
            {spanOptions.length > 0 && (
              <Field label="Spans (grupos)" hint="RAID 50 son varios RAID 5 en stripe; RAID 60, varios RAID 6.">
                <Select value={q.spans || String(spanOptions[0])} onValueChange={(v) => change({ spans: v })} options={spanOptions.map((s) => ({ value: String(s), label: `${s} grupos de ${(n - spares) / s} disks` }))} />
              </Field>
            )}
            <Field label="Velocidad de rebuild (MB/s)" hint="Solo para estimar el tiempo de reconstrucción.">
              <NumberInput value={rate} min={10} max={2000} step={10} onValueChange={(v) => set({ rate: String(v ?? 100) })} unit="MB/s" />
            </Field>
            <div className={styles.chips}>
              {PRESETS.map((p) => <button key={p.label} type="button" className={styles.chip} onClick={() => change({ ...DEFAULTS, ...p.patch })}>{p.label}</button>)}
            </div>
          </Stack>
        </Card>

        <div className={styles.results}>
          {err && <Callout tone="warning" live>{err}</Callout>}
          {r && (
            <>
              <BigAnswer label="Capacidad utilizable" value={r.usable.decimal.text} sub={`${r.usable.binary.text} como lo ve el sistema operativo · ${r.efficiencyPercent.toFixed(0)} % de ${r.raw.decimal.text} brutos`} />
              <KeyValue dense items={[
                { label: 'Fallas toleradas (garantizado)', value: String(r.faultTolerance.guaranteed) },
                { label: 'Fallas en el mejor caso', value: String(r.faultTolerance.bestCase) },
                { label: 'Overhead (redundancia + spares)', value: r.overhead.decimal.text },
                { label: 'Write penalty', value: `${r.performance.writePenalty} I/O por escritura` },
                { label: 'Rebuild de un disk', value: `≈ ${r.rebuild.canRebuild ? `${r.rebuild.estimatedHours.toFixed(1)} h` : 'no aplica'}` },
                { label: 'Riesgo durante rebuild', value: <Badge tone={r.rebuild.risk === 'low' ? 'success' : r.rebuild.risk === 'medium' ? 'warning' : 'danger'}>{r.rebuild.riskLabel}</Badge> },
              ]} />
              {r.warnings.map((w, i) => <Callout key={i} tone="warning">{w}</Callout>)}
            </>
          )}
        </div>
      </div>

      {r && survival && (
        <Card padding="md" title="Falla este disk" description="Toca un disk para marcarlo como fallado y mira si el array sobrevive.">
          <Stack gap={3}>
            <div className={styles.disks} role="group" aria-label="Disks del array">
              {r.layout.map((d) => (
                <button key={d.index} type="button" className={styles.disk} aria-pressed={failed.has(d.index)} aria-label={`${d.label}: ${d.roleText}${failed.has(d.index) ? ' (fallado)' : ''}`} onClick={() => toggle(d.index)}>
                  <span className={styles.diskHead}>{d.label.replace('Disk ', 'D')}</span>
                  <span className={styles.diskBody}>
                    {d.segments.filter((s) => s.fraction > 0).map((s, i) => (
                      <span key={i} className={`${styles.seg} ${styles[s.kind]}`} style={{ flexGrow: s.fraction, flexBasis: 0 }}>{SEG_LABEL[s.kind]}</span>
                    ))}
                  </span>
                  <span className={styles.diskFoot}>{d.role === 'spare' ? 'spare' : d.group !== null ? `grupo ${d.group + 1}` : failed.has(d.index) ? 'fallado' : 'ok'}</span>
                  {failed.has(d.index) && <span className={styles.diskFailed} aria-hidden>✕</span>}
                </button>
              ))}
            </div>
            <div className={styles.legend}>
              {(['data', 'parity', 'mirror', 'spare'] as const).map((k) => <span key={k}><span className={`${styles.swatch} ${styles[k]}`} />{SEG_LABEL[k]} = {SEG_NAME[k]}</span>)}
            </div>
            <div className={`${styles.verdict} ${survival.status === 'lost' ? styles.bad : survival.status === 'degraded' || survival.status === 'partial' ? styles.warn : styles.good}`} role="status">
              <strong>{survival.status === 'lost' ? 'Datos perdidos' : survival.status === 'degraded' ? 'Degradado, datos a salvo' : survival.status === 'partial' ? 'Pérdida parcial' : 'Óptimo'}</strong>
              <span>{survival.text}</span>
            </div>
            <div className={styles.chips}>
              <Button size="sm" variant="secondary" disabled={failed.size === 0} onClick={() => setFailed(new Set())}>Reemplazar todos los disks</Button>
            </div>
            <p className={styles.muted}>{r.faultTolerance.explanation}</p>
          </Stack>
        </Card>
      )}

      {r && (
        <Card padding="md" title="Cómo se reparten los bloques" description="Cada fila es un stripe; cada columna, un disk.">
          <div className={styles.tableScroll}>
            <div className={styles.stripe} style={{ gridTemplateColumns: `3rem repeat(${r.layout.length}, minmax(3rem, 1fr))` }}>
              <span />
              {r.layout.map((d) => <span key={d.index} className={styles.cell}>{d.label.replace('Disk ', 'D')}</span>)}
              {r.stripes.map((row) => (
                <div key={row.stripe} style={{ display: 'contents' }}>
                  <span className={styles.cell}>{row.stripe}</span>
                  {row.cells.map((c, i) => <span key={i} className={`${styles.cell} ${styles.seg} ${styles[c.kind]}`}>{c.label}</span>)}
                </div>
              ))}
            </div>
          </div>
          <p className={styles.muted}>{r.info.summary}</p>
        </Card>
      )}

      {r && (
        <Card padding="md" title="Rendimiento y rebuild">
          <Stack gap={2}>
            <p className={styles.muted}>{r.performance.readNote}</p>
            <p className={styles.muted}>{r.performance.writeNote}</p>
            <p className={styles.muted}>{r.rebuild.note}</p>
            <p className={styles.faint}>{r.performance.disclaimer}</p>
            {r.rebuild.caveats.map((c, i) => <p key={i} className={styles.faint}>{c}</p>)}
          </Stack>
        </Card>
      )}

      {cmp && cmp.ok && (
        <Card padding="md" title="Comparación entre niveles" description="Con los mismos disks. Toca una fila para verla arriba.">
          <DataTable<RaidComparisonRow>
            caption="Comparación de niveles RAID"
            dense
            layout="auto"
            rows={cmp.value.rows}
            rowKey={(row) => row.level}
            onRowClick={(row) => row.valid && change({ level: row.level, spans: '' })}
            selectedKey={level}
            columns={[
              { id: 'name', header: 'Nivel', stacked: 'title', cell: (row) => row.name },
              { id: 'usable', header: 'Utilizable', mono: true, cell: (row) => (row.valid ? row.result.usable.decimal.text : '—') },
              { id: 'eff', header: 'Eficiencia', mono: true, cell: (row) => (row.valid ? `${row.result.efficiencyPercent.toFixed(0)} %` : '—') },
              { id: 'tol', header: 'Fallas', cell: (row) => (row.valid ? `${row.result.faultTolerance.guaranteed}${row.result.faultTolerance.bestCase > row.result.faultTolerance.guaranteed ? ` (hasta ${row.result.faultTolerance.bestCase})` : ''}` : '—') },
              { id: 'wr', header: 'Escritura', cell: (row) => (row.valid ? `penalty ${row.result.performance.writePenalty}` : '—') },
              { id: 'note', header: 'Nota', cell: (row) => (row.valid ? (cmp.value.highlights.mostCapacityWithRedundancy === row.level ? 'Más capacidad con redundancia' : cmp.value.highlights.mostFaultTolerant === row.level ? 'Más tolerancia' : '') : row.reason), stacked: 'hidden' },
            ]}
          />
        </Card>
      )}

      {r && <Steps steps={r.steps} />}
    </Stack>
  );
}
