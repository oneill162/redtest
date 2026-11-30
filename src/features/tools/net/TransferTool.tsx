import { useMemo } from 'react';
import { Callout, Card, DataTable, Field, NumberInput, SegmentedControl, Select, Stack, Term } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import {
  OVERHEAD_PRESETS, RATE_UNITS, SIZE_UNITS, TIME_UNITS, TRANSFER_PITFALLS,
  convertRate, convertSize, requiredBandwidth, transferTime,
  type RateUnit, type SizeUnit, type TimeUnit, type Result, type UnitConversion,
} from './logic';
import { errorOf, toNum } from './common';
import styles from './net.module.css';

const DEFAULTS = { mode: 'tiempo', size: '700', su: 'MB', rate: '100', ru: 'Mbps', oh: 'none', util: '100', win: '8', wu: 'h', val: '1', vu: 'Gbps' };
const PRESETS: Array<{ label: string; patch: Partial<typeof DEFAULTS> }> = [
  { label: 'ISO 700 MB a 100 Mbps', patch: { mode: 'tiempo', size: '700', su: 'MB', rate: '100', ru: 'Mbps' } },
  { label: 'Backup 2 TB a 1 Gbps', patch: { mode: 'tiempo', size: '2', su: 'TB', rate: '1', ru: 'Gbps', oh: 'tcp-ethernet' } },
  { label: 'Backup 500 GB en 8 h', patch: { mode: 'ancho', size: '500', su: 'GB', win: '8', wu: 'h' } },
];

export default function TransferTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = q.mode === 'ancho' || q.mode === 'unidades' ? q.mode : 'tiempo';
  const size = toNum(q.size);
  const rate = toNum(q.rate);
  const win = toNum(q.win);
  const val = toNum(q.val);
  const overhead = OVERHEAD_PRESETS.find((p) => p.id === q.oh)?.percent ?? 0;
  const util = toNum(q.util) ?? 100;

  const t = useMemo(() => (mode === 'tiempo' && size !== null && rate !== null ? transferTime({ size, sizeUnit: q.su as SizeUnit, rate, rateUnit: q.ru as RateUnit, overheadPercent: overhead, utilizationPercent: util }) : null), [mode, size, rate, q.su, q.ru, overhead, util]);
  const b = useMemo(() => (mode === 'ancho' && size !== null && win !== null ? requiredBandwidth({ size, sizeUnit: q.su as SizeUnit, window: win, windowUnit: q.wu as TimeUnit, overheadPercent: overhead, utilizationPercent: util }) : null), [mode, size, win, q.su, q.wu, overhead, util]);
  const cr = useMemo((): Result<UnitConversion<string>> | null => (mode === 'unidades' && val !== null ? (RATE_UNITS.some((u) => u.id === q.vu) ? convertRate(val, q.vu as RateUnit) : convertSize(val, q.vu as SizeUnit)) as Result<UnitConversion<string>> : null), [mode, val, q.vu]);

  const tv = t && t.ok ? t.value : null;
  const bv = b && b.ok ? b.value : null;
  const cv = cr && cr.ok ? cr.value : null;
  const sizeOpts = SIZE_UNITS.map((u) => ({ value: u.id, label: `${u.symbol} · ${u.name}` }));
  const rateOpts = RATE_UNITS.map((u) => ({ value: u.id, label: `${u.symbol} · ${u.name}` }));
  const timeOpts = TIME_UNITS.map((u) => ({ value: u.id, label: u.name }));

  return (
    <Stack gap={4}>
      <SegmentedControl aria-label="Función" fullWidth value={mode} onValueChange={(v) => set({ mode: v })} options={[{ value: 'tiempo', label: 'Tiempo' }, { value: 'ancho', label: 'Ancho de banda' }, { value: 'unidades', label: 'Unidades' }]} />
      <div className={styles.cols}>
        <Card padding="md">
          <Stack gap={3}>
            {mode !== 'unidades' && (
              <div className={styles.pair}>
                <Field label="Tamaño" error={mode === 'tiempo' ? errorOf(t, 'size') : errorOf(b, 'size')}>
                  <NumberInput value={size} min={0} step={1} onValueChange={(v) => set({ size: v === null ? '' : String(v) })} hideSteppers />
                </Field>
                <Field label="Unidad">
                  <Select options={sizeOpts} value={q.su} onValueChange={(v) => set({ su: v })} />
                </Field>
              </div>
            )}
            {mode === 'tiempo' && (
              <div className={styles.pair}>
                <Field label="Velocidad" error={errorOf(t, 'rate')}>
                  <NumberInput value={rate} min={0} onValueChange={(v) => set({ rate: v === null ? '' : String(v) })} hideSteppers />
                </Field>
                <Field label="Unidad">
                  <Select options={rateOpts} value={q.ru} onValueChange={(v) => set({ ru: v })} />
                </Field>
              </div>
            )}
            {mode === 'ancho' && (
              <div className={styles.pair}>
                <Field label="Ventana de tiempo" error={errorOf(b, 'window')}>
                  <NumberInput value={win} min={0} onValueChange={(v) => set({ win: v === null ? '' : String(v) })} hideSteppers />
                </Field>
                <Field label="Unidad">
                  <Select options={timeOpts} value={q.wu} onValueChange={(v) => set({ wu: v })} />
                </Field>
              </div>
            )}
            {mode === 'unidades' && (
              <div className={styles.pair}>
                <Field label="Valor">
                  <NumberInput value={val} min={0} onValueChange={(v) => set({ val: v === null ? '' : String(v) })} hideSteppers />
                </Field>
                <Field label="Unidad">
                  <Select options={[...rateOpts, ...sizeOpts]} value={q.vu} onValueChange={(v) => set({ vu: v })} />
                </Field>
              </div>
            )}
            {mode !== 'unidades' && (
              <>
                <Field label={<Term id="overhead">Overhead de protocolos</Term>} hint={OVERHEAD_PRESETS.find((p) => p.id === q.oh)?.description}>
                  <Select options={OVERHEAD_PRESETS.map((p) => ({ value: p.id, label: p.label }))} value={q.oh} onValueChange={(v) => set({ oh: v })} />
                </Field>
                <Field label="Uso real del enlace (%)" hint="Regla práctica: enlaces compartidos rara vez dan el 100 %.">
                  <NumberInput value={util} min={1} max={100} onValueChange={(v) => set({ util: v === null ? '' : String(v) })} unit="%" />
                </Field>
              </>
            )}
            <div className={styles.actionsRow}>
              {PRESETS.map((p) => (
                <button key={p.label} type="button" className={styles.choice} style={{ minHeight: 'var(--control-sm)' }} onClick={() => set({ ...DEFAULTS, ...p.patch })}>{p.label}</button>
              ))}
            </div>
          </Stack>
        </Card>
        <div className={styles.results}>
          {tv && (
            <>
              <BigAnswer label="Tiempo estimado" value={tv.duration.text} sub={`${tv.sizeText} a ${tv.effectiveRate.bits} efectivos (${tv.effectiveRate.bytes})`} />
              <Card padding="md" title="Detalle">
                <ResultRows items={[{ label: 'Tamaño', value: tv.sizeText }, { label: 'Velocidad del enlace', value: tv.rateText }, { label: 'Velocidad efectiva', value: `${tv.effectiveRate.bits} · ${tv.effectiveRate.bytes}` }, { label: 'Tiempo ideal (sin overhead)', value: tv.idealDuration.text }, { label: 'Reloj', value: tv.duration.clock }]} />
              </Card>
              {tv.warnings.map((w, i) => <Callout key={i} tone="warning">{w}</Callout>)}
              <SolutionSteps steps={tv.steps} />
            </>
          )}
          {bv && (
            <>
              <BigAnswer label="Ancho de banda necesario" value={bv.required.bits} sub={bv.suggestedLink ? `Enlace estándar sugerido: ${bv.suggestedLink.label} (carga ≈ ${bv.suggestedLinkLoadPercent?.toFixed(0)} %)` : 'Supera los enlaces estándar de la tabla.'} />
              <Card padding="md" title="Detalle">
                <ResultRows items={[{ label: 'Datos a mover', value: bv.sizeText }, { label: 'Ventana', value: bv.windowText }, { label: 'Necesario', value: `${bv.required.bits} · ${bv.required.bytes}` }]} />
              </Card>
              {bv.warnings.map((w, i) => <Callout key={i} tone="warning">{w}</Callout>)}
              <SolutionSteps steps={bv.steps} />
            </>
          )}
          {cv && (
            <>
              <Card padding="md" title={`${cv.input.text} equivale a`}>
                <DataTable caption="Conversiones" dense layout="table" rows={cv.table} rowKey={(r) => r.unit} columns={[{ id: 'u', header: 'Unidad', cell: (r) => r.unit, mono: true }, { id: 'v', header: 'Valor', cell: (r) => r.text, mono: true }]} />
              </Card>
              {cv.notes.map((n, i) => <p key={i} className={styles.muted}>{n}</p>)}
              <SolutionSteps steps={cv.steps} />
            </>
          )}
          {!tv && !bv && !cv && (t || b || cr) && <Callout tone="warning">{errorOf(t) ?? errorOf(b) ?? errorOf(cr)}</Callout>}
          {mode !== 'unidades' && (
            <Card padding="md" title="Errores típicos con las unidades">
              <ul className={styles.notes}>{TRANSFER_PITFALLS.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </Stack>
  );
}
