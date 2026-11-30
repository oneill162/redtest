import { Callout, Card, DataTable, Field, KeyValue, Select, SegmentedControl, Stack, Switch, Term } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, useToolQuery } from '../shared';
import {
  BACKUP_SCHEME_INFO, RPO_RTO_DEFINITIONS, RPO_RTO_TIERS, THROUGHPUT_UNITS, compareBackupSchemes, evaluate321, evaluateRpoRto, formatBytes, formatDuration, planBackupStorage, planGfs, transferTime,
  type BackupScheme, type StorageUnit, type ThroughputUnit,
} from './logic';
import { NumField, Steps, num, pct, pickOne } from './common';
import styles from './sys.module.css';

const DEFAULTS = {
  t: 'store', size: '2', unit: 'TB', scheme: 'incremental', chg: '5', comp: '1', cyc: '7', ret: '4', gd: '6', gw: '4', gm: '12', gy: '0',
  tp: '100', tpu: 'MB/s', eff: '70', win: '8', purpose: 'backup',
  copies: '3', media: '2', off: '1', imm: '0', tested: '0',
  bi: '24', rh: '4', rpo: '24', rto: '8',
};
const MODES = [{ value: 'store', label: 'Almacenamiento' }, { value: 'window', label: 'Ventana' }, { value: 'rule', label: '3-2-1' }, { value: 'rporto', label: 'RPO / RTO' }];
const UNITS: StorageUnit[] = ['GB', 'TB', 'GiB', 'TiB'];
const SCHEME_NAME: Record<BackupScheme, string> = { full: 'Full diario', incremental: 'Incremental', differential: 'Diferencial' };

function Bars({ items, label }: { items: Array<{ key: string; value: number; kind?: string; axis: string }>; label: string }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div role="img" aria-label={label}>
      <div className={styles.chart}>
        {items.map((it) => (
          <div key={it.key} className={styles.barCol}>
            <span className={styles.barVal}>{formatBytes(it.value).text}</span>
            <div className={`${styles.bar} ${it.kind === 'full' ? styles.full : it.kind === 'differential' ? styles.diff : ''}`} style={{ height: pct((it.value / max) * 80) }} />
          </div>
        ))}
      </div>
      <div className={styles.axis}>{items.map((it) => <span key={it.key}>{it.axis}</span>)}</div>
    </div>
  );
}

export default function BackupTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = pickOne(q.t, ['store', 'window', 'rule', 'rporto', 'gfs'] as const, 'store');
  const size = num(q.size);
  const unit = pickOne(q.unit, UNITS, 'TB');
  const scheme = pickOne(q.scheme, ['full', 'incremental', 'differential', 'gfs'] as const, 'incremental');
  const common = { dataSize: size ?? 0, unit, dailyChangePercent: num(q.chg) ?? 5, compressionRatio: num(q.comp) ?? 1 };
  const plan = size !== null && scheme !== 'gfs' ? planBackupStorage({ ...common, scheme, cycleDays: num(q.cyc) ?? 7, retainCycles: num(q.ret) ?? 4 }) : null;
  const cmp = size !== null ? compareBackupSchemes({ ...common, cycleDays: num(q.cyc) ?? 7, retainCycles: num(q.ret) ?? 4 }) : null;
  const gfs = size !== null && scheme === 'gfs' ? planGfs({ ...common, dailyKept: num(q.gd) ?? 6, weeklyKept: num(q.gw) ?? 4, monthlyKept: num(q.gm) ?? 12, yearlyKept: num(q.gy) ?? 0 }) : null;
  const tp = num(q.tp);
  const tt = size !== null && tp !== null ? transferTime({ dataSize: size, unit, throughput: tp, throughputUnit: pickOne(q.tpu, THROUGHPUT_UNITS, 'MB/s') as ThroughputUnit, efficiencyPercent: num(q.eff) ?? 100, windowHours: num(q.win) ?? undefined, purpose: q.purpose === 'restore' ? 'restore' : 'backup' }) : null;
  const rule = evaluate321({ totalCopies: num(q.copies) ?? -1, mediaTypes: num(q.media) ?? -1, offsiteCopies: num(q.off) ?? -1, hasImmutableOrOffline: q.imm === '1', restoreTestedWithoutErrors: q.tested === '1' });
  const rr = evaluateRpoRto({ backupIntervalHours: num(q.bi) ?? -1, restoreHours: num(q.rh) ?? -1, rpoHours: num(q.rpo) ?? -1, rtoHours: num(q.rto) ?? -1 });

  const sizeFields = (
    <div className={styles.pair}>
      <NumField label="Datos a proteger" value={q.size} onChange={(v) => set({ size: v })} error={q.size.trim() !== '' && size === null ? 'Escribe un número.' : size !== null && size <= 0 ? 'Debe ser mayor que 0.' : undefined} />
      <Field label="Unidad"><Select value={unit} onValueChange={(v) => set({ unit: v })} options={UNITS.map((u) => ({ value: u, label: u }))} /></Field>
    </div>
  );

  return (
    <Stack gap={4}>
      <SegmentedControl fullWidth aria-label="Función" value={mode === 'gfs' ? 'store' : mode} onValueChange={(v) => set({ t: v })} options={MODES} />

      {mode === 'store' && (
        <>
          <div className={styles.cols}>
            <Card padding="md" title="Esquema y retención">
              <Stack gap={3}>
                {sizeFields}
                <Field label="Esquema" hint={scheme !== 'gfs' ? BACKUP_SCHEME_INFO[scheme].summary : 'Grandfather-father-son: diarios, semanales y mensuales con rotación.'}>
                  <Select value={scheme} onValueChange={(v) => set({ scheme: v })} options={[...(['full', 'incremental', 'differential'] as const).map((s) => ({ value: s, label: SCHEME_NAME[s] })), { value: 'gfs', label: 'GFS (abuelo-padre-hijo)' }]} />
                </Field>
                <div className={styles.pair}>
                  <NumField label="Cambio diario (%)" value={q.chg} onChange={(v) => set({ chg: v })} unit="%" />
                  <NumField label="Compresión (N:1)" value={q.comp} onChange={(v) => set({ comp: v })} hint="1 = sin compresión; 2 = a la mitad." />
                </div>
                {scheme !== 'gfs' ? (
                  <div className={styles.pair}>
                    <NumField label="Días por ciclo (un full cada…)" value={q.cyc} onChange={(v) => set({ cyc: v })} inputMode="numeric" />
                    <NumField label="Ciclos a retener" value={q.ret} onChange={(v) => set({ ret: v })} inputMode="numeric" />
                  </div>
                ) : (
                  <div className={styles.pair}>
                    <NumField label="Diarios (son)" value={q.gd} onChange={(v) => set({ gd: v })} inputMode="numeric" />
                    <NumField label="Semanales (father)" value={q.gw} onChange={(v) => set({ gw: v })} inputMode="numeric" />
                    <NumField label="Mensuales (grandfather)" value={q.gm} onChange={(v) => set({ gm: v })} inputMode="numeric" />
                    <NumField label="Anuales" value={q.gy} onChange={(v) => set({ gy: v })} inputMode="numeric" />
                  </div>
                )}
              </Stack>
            </Card>
            <div className={styles.results}>
              {plan && !plan.ok && <Callout tone="warning" live>{plan.error.message}</Callout>}
              {gfs && !gfs.ok && <Callout tone="warning" live>{gfs.error.message}</Callout>}
              {plan && plan.ok && (
                <>
                  <BigAnswer label="Espacio para guardar la retención" value={plan.value.retained.decimal} sub={`${plan.value.retained.binary} · pico durante la rotación ${plan.value.peak.decimal} · restaurar el peor día usa ${plan.value.restoreSetsWorstCase} backup${plan.value.restoreSetsWorstCase === 1 ? '' : 's'}`} />
                  <Card padding="md" title="Un ciclo, día a día" variant="sunken">
                    <Bars label="Tamaño de cada backup del ciclo" items={plan.value.cycleBackups.map((b) => ({ key: String(b.day), value: b.bytes, kind: b.kind, axis: `D${b.day}` }))} />
                    <p className={styles.faint}>Azul oscuro = full; azul claro = incremental; naranja = diferencial (acumula cambios desde el full).</p>
                  </Card>
                </>
              )}
              {gfs && gfs.ok && (
                <>
                  <BigAnswer label="Espacio total GFS" value={gfs.value.total.decimal} sub={`${gfs.value.total.binary} · ${gfs.value.restorePoints} puntos de restauración · hasta ${gfs.value.oldestRestoreDays} días atrás`} />
                  <Card padding="md" title="Por nivel" variant="sunken">
                    <Bars label="Espacio por nivel de retención" items={gfs.value.tiers.map((t) => ({ key: t.id, value: t.bytesTotal, kind: t.kind, axis: t.id === 'son' ? 'Hijo' : t.id === 'father' ? 'Padre' : t.id === 'grandfather' ? 'Abuelo' : 'Año' }))} />
                  </Card>
                  {gfs.value.notes.map((n, i) => <p key={i} className={styles.faint}>{n}</p>)}
                </>
              )}
            </div>
          </div>
          {cmp && cmp.ok && (
            <Card padding="md" title="Comparación de esquemas" description="Mismos datos, mismo ciclo y retención.">
              <DataTable caption="Comparación de esquemas de backup" dense layout="auto" rows={cmp.value} rowKey={(r) => r.scheme} columns={[
                { id: 's', header: 'Esquema', stacked: 'title', cell: (r) => SCHEME_NAME[r.scheme] },
                { id: 'r', header: 'Retenido', mono: true, cell: (r) => r.retained.decimal },
                { id: 'p', header: 'Pico', mono: true, cell: (r) => r.peak.decimal },
                { id: 'n', header: 'Backups para restaurar', align: 'end', cell: (r) => String(r.restoreSetsWorstCase) },
                { id: 'c', header: 'Contras', cell: (r) => BACKUP_SCHEME_INFO[r.scheme].cons },
              ]} />
            </Card>
          )}
          {plan && plan.ok && <><Steps steps={plan.value.steps} /><ul className={styles.notes}>{plan.value.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
          {gfs && gfs.ok && <Steps steps={gfs.value.steps} />}
        </>
      )}

      {mode === 'window' && (
        <div className={styles.cols}>
          <Card padding="md" title="¿Cabe en la ventana?">
            <Stack gap={3}>
              {sizeFields}
              <SegmentedControl fullWidth aria-label="Operación" value={q.purpose === 'restore' ? 'restore' : 'backup'} onValueChange={(v) => set({ purpose: v })} options={[{ value: 'backup', label: 'Backup' }, { value: 'restore', label: 'Restore' }]} />
              <div className={styles.pair}>
                <NumField label="Velocidad nominal" value={q.tp} onChange={(v) => set({ tp: v })} />
                <Field label="Unidad"><Select value={q.tpu} onValueChange={(v) => set({ tpu: v })} options={THROUGHPUT_UNITS.map((u) => ({ value: u, label: u }))} /></Field>
              </div>
              <NumField label="Eficiencia real (%)" value={q.eff} onChange={(v) => set({ eff: v })} unit="%" hint="Regla práctica: 60-80 % del nominal por overhead y contención." />
              <NumField label="Ventana disponible (h)" value={q.win} onChange={(v) => set({ win: v })} unit="h" />
            </Stack>
          </Card>
          <div className={styles.results}>
            {tt && !tt.ok && <Callout tone="warning" live>{tt.error.message}</Callout>}
            {tt && tt.ok && (
              <>
                <BigAnswer label={`Duración del ${q.purpose === 'restore' ? 'restore' : 'backup'}`} value={tt.value.text} />
                {tt.value.windowUsedPercent !== null && (
                  <div>
                    <div className={styles.gaugeLabel}><span>Uso de la ventana</span><b className={styles.mono}>{tt.value.windowUsedPercent.toFixed(0)} %</b></div>
                    <div className={styles.gauge} role="img" aria-label={`Usa el ${tt.value.windowUsedPercent.toFixed(0)} % de la ventana`}>
                      <div className={`${styles.gaugeFill} ${tt.value.fitsWindow ? '' : styles.danger}`} style={{ width: pct(tt.value.windowUsedPercent) }} />
                      <div className={styles.gaugeLine} style={{ left: '100%' }} />
                    </div>
                  </div>
                )}
                {tt.value.fitsWindow !== null && (
                  <div className={`${styles.verdict} ${tt.value.fitsWindow ? styles.good : styles.bad}`} role="status">
                    <strong>{tt.value.fitsWindow ? 'Cabe en la ventana' : 'No cabe en la ventana'}</strong>
                    {tt.value.requiredThroughput !== null && <span>Para que quepa necesitas ≈ {tt.value.requiredThroughput.toFixed(1)} {q.tpu} reales.</span>}
                  </div>
                )}
                <ul className={styles.notes}>{tt.value.advice.map((a, i) => <li key={i}>{a}</li>)}</ul>
                <Steps steps={tt.value.steps} />
              </>
            )}
          </div>
        </div>
      )}

      {mode === 'rule' && (
        <div className={styles.cols}>
          <Card padding="md" title={<>Regla <Term id="3-2-1">3-2-1</Term></>} description="Cuenta lo que tienes hoy.">
            <Stack gap={3}>
              <NumField label="Copias totales (producción incluida)" value={q.copies} onChange={(v) => set({ copies: v })} inputMode="numeric" />
              <NumField label="Tipos de medio distintos" value={q.media} onChange={(v) => set({ media: v })} inputMode="numeric" hint="Disco local, cinta, nube… cuentan como distintos." />
              <NumField label="Copias fuera del sitio (offsite)" value={q.off} onChange={(v) => set({ off: v })} inputMode="numeric" />
              <Switch checked={q.imm === '1'} onCheckedChange={(on) => set({ imm: on ? '1' : '0' })}>Tengo una copia inmutable u offline</Switch>
              <Switch checked={q.tested === '1'} onCheckedChange={(on) => set({ tested: on ? '1' : '0' })}>Restauré con éxito en la última prueba</Switch>
            </Stack>
          </Card>
          <div className={styles.results}>
            {!rule.ok && <Callout tone="warning" live>{rule.error.message}</Callout>}
            {rule.ok && (
              <>
                <div className={`${styles.verdict} ${rule.value.passes32110 ? styles.good : rule.value.passes321 ? styles.warn : styles.bad}`} role="status">
                  <strong>{rule.value.passes32110 ? 'Cumples 3-2-1-1-0' : rule.value.passes321 ? 'Cumples 3-2-1, falta el nivel anti-ransomware' : 'No cumples la regla 3-2-1'}</strong>
                </div>
                <ul className={styles.list} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {rule.value.items.map((it) => (
                    <li key={it.id} className={`${styles.verdict} ${it.passed ? styles.good : ''}`}>
                      <strong>{it.passed ? '✔' : '✘'} {it.label}{it.core ? '' : ' (3-2-1-1-0)'}</strong>
                      <span className={styles.muted}>{it.detail}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      )}

      {mode === 'rporto' && (
        <>
          <div className={styles.cols}>
            <Card padding="md" title="Objetivos y realidad">
              <Stack gap={3}>
                <NumField label="Cada cuántas horas haces backup / réplica" value={q.bi} onChange={(v) => set({ bi: v })} unit="h" />
                <NumField label="Cuánto tarda restaurar el servicio" value={q.rh} onChange={(v) => set({ rh: v })} unit="h" />
                <NumField label={<Term id="rpo">RPO</Term>} value={q.rpo} onChange={(v) => set({ rpo: v })} unit="h" hint="Pérdida de datos máxima aceptada." />
                <NumField label={<Term id="rto">RTO</Term>} value={q.rto} onChange={(v) => set({ rto: v })} unit="h" hint="Caída máxima aceptada." />
              </Stack>
            </Card>
            <div className={styles.results}>
              {!rr.ok && <Callout tone="warning" live>{rr.error.message}</Callout>}
              {rr.ok && (
                <>
                  <KeyValue dense items={[
                    { label: 'Pérdida de datos en el peor caso', value: formatDuration(rr.value.worstCaseDataLossHours * 3600) },
                    { label: 'Caída en el peor caso', value: formatDuration(rr.value.worstCaseDowntimeHours * 3600) },
                  ]} />
                  <div className={`${styles.verdict} ${rr.value.meetsRpo ? styles.good : styles.bad}`}><strong>{rr.value.meetsRpo ? '✔ Cumples el RPO' : '✘ No cumples el RPO'}</strong><span>{rr.value.explanation.rpo}</span></div>
                  <div className={`${styles.verdict} ${rr.value.meetsRto ? styles.good : styles.bad}`}><strong>{rr.value.meetsRto ? '✔ Cumples el RTO' : '✘ No cumples el RTO'}</strong><span>{rr.value.explanation.rto}</span></div>
                  <ul className={styles.notes}>{rr.value.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul>
                </>
              )}
            </div>
          </div>
          <Card padding="md" title="Qué significan y qué estrategia les corresponde">
            <Stack gap={3}>
              <p className={styles.muted}><b>{RPO_RTO_DEFINITIONS.rpo.term}.</b> {RPO_RTO_DEFINITIONS.rpo.meaning}</p>
              <p className={styles.muted}><b>{RPO_RTO_DEFINITIONS.rto.term}.</b> {RPO_RTO_DEFINITIONS.rto.meaning}</p>
              <DataTable caption="Estrategias por RPO y RTO" dense layout="auto" rows={RPO_RTO_TIERS} rowKey={(t) => t.strategy} columns={[
                { id: 'p', header: 'RPO hasta', cell: (t) => (t.rpoUpToHours === 0 ? '0 (sin pérdida)' : formatDuration(t.rpoUpToHours * 3600)) },
                { id: 'r', header: 'RTO hasta', cell: (t) => formatDuration(t.rtoUpToHours * 3600) },
                { id: 's', header: 'Estrategia', stacked: 'title', cell: (t) => t.strategy },
                { id: 'e', header: 'Ejemplos', cell: (t) => t.examples },
              ]} />
            </Stack>
          </Card>
        </>
      )}
    </Stack>
  );
}
