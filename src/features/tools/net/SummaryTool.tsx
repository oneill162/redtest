import { useMemo } from 'react';
import { Callout, Card, DataTable, Field, KeyValue, SegmentedControl, Stack, TextArea } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, BitString, PresetChips, SolutionSteps, useToolQuery } from '../shared';
import { checkOverlaps, formatInteger, summarizeRoutes, type ListedNetwork } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { nets: '192.168.0.0/24\n192.168.1.0/24\n192.168.2.0/24\n192.168.3.0/24', mode: 'sumar' };
const PRESETS = [
  { label: '4 × /24 (exacto)', value: '192.168.0.0/24\n192.168.1.0/24\n192.168.2.0/24\n192.168.3.0/24' },
  { label: 'Resumen con sobrante', value: '10.1.0.0/24\n10.1.1.0/24\n10.1.2.0/24' },
  { label: 'Con solapamiento', value: '10.0.0.0/16\n10.0.5.0/24\n172.16.0.0/24' },
];

export default function SummaryTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = q.mode === 'solapes' ? 'solapes' : 'sumar';
  const list = useMemo(() => q.nets.split(/[\s,;]+/).filter(Boolean), [q.nets]);
  const summary = useMemo(() => (mode === 'sumar' && list.length ? summarizeRoutes(list) : null), [mode, list]);
  const overlap = useMemo(() => (mode === 'solapes' && list.length ? checkOverlaps(list) : null), [mode, list]);
  const s = summary && summary.ok ? summary.value : null;
  const o = overlap && overlap.ok ? overlap.value : null;
  const err = errorOf(summary) ?? errorOf(overlap);

  return (
    <div className={styles.cols}>
      <Card padding="md">
        <Stack gap={3}>
          <SegmentedControl aria-label="Modo" fullWidth value={mode} onValueChange={(v) => set({ mode: v })} options={[{ value: 'sumar', label: 'Resumir rutas' }, { value: 'solapes', label: 'Buscar solapes' }]} />
          <Field label="Redes (una por línea)" hint="Formato 10.0.0.0/24. También sirven comas o espacios." error={err}>
            <TextArea value={q.nets} onValueChange={(v) => set({ nets: v })} rows={6} spellCheck={false} inputMode="text" />
          </Field>
          <PresetChips presets={PRESETS} onPick={(v) => set({ nets: v })} />
        </Stack>
      </Card>
      <div className={styles.results}>
        {list.length === 0 && <Callout tone="info">Escribe al menos {mode === 'sumar' ? 'dos' : 'dos'} redes con su prefix.</Callout>}
        {s && (
          <>
            <BigAnswer label="Ruta resumen (summary route)" value={s.summary.cidr} sub={s.exact ? 'Resumen exacto: cubre solo estas redes.' : `Cubre ${formatInteger(s.extraAddresses)} direcciones que no pediste.`} />
            <Callout tone={s.exact ? 'success' : 'warning'}>
              {s.exact ? 'El resumen es exacto: no se anuncian rutas de más.' : `El resumen más corto incluye ${formatInteger(s.extraAddresses)} direcciones extra. Si no quieres anunciarlas, usa varios resúmenes exactos.`}
            </Callout>
            <Card padding="md" title="Bits en común" description={`Los primeros ${s.commonBits} bits son iguales en todas las redes: ese es el prefix del resumen.`}>
              <Stack gap={2}>
                {s.binary.map((b, i) => (
                  <div key={i}>
                    <div className={styles.binLabel}><span>{b.cidr}</span></div>
                    <BitString bits={b.bits} boundary={s.commonBits} label={`Binario de ${b.cidr}`} />
                  </div>
                ))}
              </Stack>
            </Card>
            {!s.exact && s.exactAggregates.length > 0 && (
              <Card padding="md" title="Alternativa sin sobrante">
                <KeyValue items={s.exactAggregates.map((a) => ({ label: a.cidr, value: `${formatInteger(a.totalAddresses)} direcciones`, mono: true }))} dense />
              </Card>
            )}
            {s.notes.map((n, i) => <p key={i} className={styles.muted}>{n}</p>)}
            <SolutionSteps steps={s.steps} />
          </>
        )}
        {o && (
          <>
            <Callout tone={o.hasOverlap ? 'danger' : 'success'} title={o.hasOverlap ? 'Hay solapamiento' : 'Sin solapamiento'}>{o.summaryText}</Callout>
            {o.conflicts.length > 0 && (
              <Card padding="md" title="Conflictos">
                <Stack gap={2}>{o.conflicts.map((c, i) => <p key={i} className={styles.muted}>{c.text}</p>)}</Stack>
              </Card>
            )}
            <Card padding="md" title="Plan de direcciones ordenado">
              <DataTable<ListedNetwork>
                caption="Redes ordenadas"
                rows={o.sorted}
                rowKey={(r) => `${r.inputIndex}`}
                dense
                columns={[
                  { id: 'net', header: 'Network', cell: (r) => r.cidr, mono: true, stacked: 'title' },
                  { id: 'range', header: 'Rango', cell: (r) => `${r.firstAddress} – ${r.lastAddress}`, mono: true },
                  { id: 'n', header: 'Direcciones', cell: (r) => formatInteger(r.totalAddresses), align: 'end' },
                  { id: 'ok', header: 'Estado', cell: (r) => (o.conflictsByNetwork[r.inputIndex]?.length ? 'Conflicto' : 'OK') },
                ]}
              />
            </Card>
            {o.notes.map((n, i) => <p key={i} className={styles.muted}>{n}</p>)}
          </>
        )}
      </div>
    </div>
  );
}
