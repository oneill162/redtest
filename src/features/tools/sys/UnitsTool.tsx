import { useMemo } from 'react';
import { Callout, Card, DataTable, Field, SegmentedControl, Select, Stack, Term } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, useToolQuery } from '../shared';
import {
  DECIMAL_UNITS, DECIMAL_VS_BINARY_GAP, FILESYSTEM_PROFILES, STORAGE_UNITS, convertStorage, estimateFilesystemOverhead, explainAdvertisedCapacity,
  type DecimalUnit, type FilesystemId, type StorageConversionRow, type StorageUnit,
} from './logic';
import { NumField, Steps, num, pickOne } from './common';
import styles from './sys.module.css';

const DEFAULTS = { v: '500', from: 'GB', to: 'GiB', dv: '4', du: 'TB', fs: 'ext4' };
const UNIT_IDS = STORAGE_UNITS.map((u) => u.unit);
const unitOptions = STORAGE_UNITS.map((u) => ({ value: u.unit, label: `${u.unit} · ${u.system === 'binary' ? 'binario (×1024)' : u.system === 'decimal' ? 'decimal (×1000)' : 'base'}` }));
const PRESETS: Array<{ label: string; patch: Partial<typeof DEFAULTS> }> = [
  { label: '500 GB → GiB', patch: { v: '500', from: 'GB', to: 'GiB' } },
  { label: '1 TB → GiB', patch: { v: '1', from: 'TB', to: 'GiB' } },
  { label: '16 GiB → GB', patch: { v: '16', from: 'GiB', to: 'GB' } },
  { label: '1 TiB → TB', patch: { v: '1', from: 'TiB', to: 'TB' } },
];

export default function UnitsTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const from = pickOne(q.from, UNIT_IDS, 'GB') as StorageUnit;
  const to = pickOne(q.to, UNIT_IDS, 'GiB') as StorageUnit;
  const v = num(q.v);
  const du = pickOne(q.du, DECIMAL_UNITS, 'TB') as DecimalUnit;
  const dv = num(q.dv);
  const fs = pickOne(q.fs, ['ext4', 'xfs', 'ntfs', 'zfs'] as const, 'ext4') as FilesystemId;

  const conv = useMemo(() => (v !== null ? convertStorage(v, from, to) : null), [v, from, to]);
  const adv = useMemo(() => (dv !== null ? explainAdvertisedCapacity(dv, du) : null), [dv, du]);
  const over = useMemo(() => (dv !== null ? estimateFilesystemOverhead(dv, du, fs) : null), [dv, du, fs]);
  const c = conv && conv.ok ? conv.value : null;
  const a = adv && adv.ok ? adv.value : null;
  const o = over && over.ok ? over.value : null;

  return (
    <Stack gap={4}>
      <div className={styles.cols}>
        <Card padding="md" title="Convertir">
          <Stack gap={3}>
            <NumField label="Valor" value={q.v} onChange={(x) => set({ v: x })} error={q.v.trim() !== '' && v === null ? 'Escribe un número, por ejemplo 500 o 1,5.' : conv && !conv.ok ? conv.error.message : undefined} />
            <div className={styles.pair}>
              <Field label="De"><Select value={from} onValueChange={(x) => set({ from: x })} options={unitOptions} /></Field>
              <Field label="A"><Select value={to} onValueChange={(x) => set({ to: x })} options={unitOptions} /></Field>
            </div>
            <div className={styles.chips}>
              {PRESETS.map((p) => <button key={p.label} type="button" className={styles.chip} onClick={() => set(p.patch)}>{p.label}</button>)}
            </div>
          </Stack>
        </Card>
        <div className={styles.results}>
          {c && (
            <>
              <BigAnswer label={`${c.input.text} equivale a`} value={c.output.text} sub={c.crossesSystems ? <>Cruza <Term id="decimal-vs-binary">decimal ↔ binario</Term>: por eso el número cambia.</> : 'Mismo sistema de unidades: solo cambia la potencia.'} />
              <Card padding="md" title="La misma cantidad en todas las unidades">
                <DataTable<StorageConversionRow> caption="Equivalencias" dense layout="table" rows={c.table} rowKey={(r) => r.unit} columns={[
                  { id: 'u', header: 'Unidad', mono: true, cell: (r) => r.unit },
                  { id: 's', header: 'Sistema', cell: (r) => (r.system === 'binary' ? 'binario' : r.system === 'decimal' ? 'decimal' : 'base') },
                  { id: 'v', header: 'Valor', mono: true, align: 'end', cell: (r) => r.text },
                ]} />
              </Card>
              <Steps steps={c.steps} />
            </>
          )}
        </div>
      </div>

      <Card padding="md" title="¿Por qué mi disk de 4 TB muestra 3.64?" description="Los fabricantes cuentan en potencias de 1000; Windows y la mayoría de herramientas Linux dividen entre 1024.">
        <Stack gap={3}>
          <div className={styles.pair}>
            <NumField label="Capacidad de la caja" value={q.dv} onChange={(x) => set({ dv: x })} error={q.dv.trim() !== '' && dv === null ? 'Escribe un número.' : undefined} />
            <Field label="Unidad"><Select value={du} onValueChange={(x) => set({ du: x })} options={DECIMAL_UNITS.map((u) => ({ value: u, label: u }))} /></Field>
          </div>
          {a && (
            <>
              <div>
                <div className={styles.gaugeLabel}><span>Lo que dice la caja</span><b className={styles.mono}>{a.advertised.text}</b></div>
                <div className={styles.gauge}><div className={styles.gaugeFill} style={{ width: '100%' }} /></div>
                <div className={styles.gaugeLabel}><span>Lo que muestra el sistema</span><b className={styles.mono}>{a.shown.text}</b></div>
                <div className={styles.gauge}><div className={styles.gaugeFill} style={{ width: `${a.ratio * 100}%` }} /><span className={styles.gaugeText}>mismos {a.bytes.toLocaleString('es')} bytes</span></div>
              </div>
              <p className={styles.muted}>{a.explanation}</p>
              <DataTable caption="Cómo lo muestra cada sistema" dense layout="auto" rows={a.byOs} rowKey={(r) => r.os} columns={[
                { id: 'os', header: 'Sistema', stacked: 'title', cell: (r) => r.os },
                { id: 'sh', header: 'Muestra', mono: true, cell: (r) => r.shows },
                { id: 'n', header: 'Nota', cell: (r) => r.note },
              ]} />
              <Steps steps={a.steps} title="Cómo se calcula la diferencia" />
            </>
          )}
        </Stack>
      </Card>

      <Card padding="md" title="La diferencia crece con cada escalón">
        <DataTable caption="Decimal contra binario" dense layout="table" rows={DECIMAL_VS_BINARY_GAP} rowKey={(r) => r.decimal} columns={[
          { id: 'd', header: 'Decimal', mono: true, cell: (r) => `1 ${r.decimal}` },
          { id: 'b', header: 'Binario', mono: true, cell: (r) => `1 ${r.binary}` },
          { id: 'g', header: 'Un decimal es…', align: 'end', cell: (r) => `${(r.ratio * 100).toFixed(2)} % de un binario` },
        ]} />
        <p className={styles.muted}>Regla: 1 kB = 1000 B pero 1 KiB = 1024 B. Cada escalón multiplica la diferencia: en TB ya es casi 10 %.</p>
      </Card>

      <Card padding="md" title="Y después de formatear: espacio realmente disponible" description="Estimación con reglas prácticas, no valores exactos. Confirma con df -h en el sistema real.">
        <Stack gap={3}>
          <Field label="Filesystem">
            <SegmentedControl fullWidth aria-label="Filesystem" value={fs} onValueChange={(x) => set({ fs: x })} options={(Object.keys(FILESYSTEM_PROFILES) as FilesystemId[]).map((f) => ({ value: f, label: FILESYSTEM_PROFILES[f].name }))} />
          </Field>
          {o && (
            <>
              <Callout tone="info" title={o.label}>
                Disponible para usuarios: <b>{o.available.binary.text}</b> ({o.available.decimal.text}), el {o.availablePercent.toFixed(1)} % del disk.
              </Callout>
              <ul className={styles.notes}>{o.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              <Steps steps={o.steps} />
            </>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
