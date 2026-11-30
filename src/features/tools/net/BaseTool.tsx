import { useMemo } from 'react';
import { Callout, Card, DataTable, Field, SegmentedControl, Stack, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, BitString, PresetChips, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import { BASE_NAMES, convertBase, ipv4OctetView, type NumberBase } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { v: '192', base: 'auto', w: '8', ip: '192.168.10.130' };
const PRESETS = [
  { label: '192', value: '192' },
  { label: '255', value: '255' },
  { label: '0xFF', value: '0xFF' },
  { label: '0b11000000', value: '0b11000000' },
  { label: '65535', value: '65535' },
];

export default function BaseTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const from: NumberBase | 'auto' = q.base === 'auto' ? 'auto' : (Number(q.base) as NumberBase);
  const conv = useMemo(() => (q.v.trim() ? convertBase(q.v, from) : null), [q.v, from]);
  const c = conv && conv.ok ? conv.value : null;
  const width = Number(q.w) === 16 || Number(q.w) === 32 ? Number(q.w) : 8;
  const ipv = useMemo(() => (q.ip.trim() ? ipv4OctetView(q.ip) : null), [q.ip]);
  const iv = ipv && ipv.ok ? ipv.value : null;

  const bits = c && c.value < 2n ** BigInt(width) ? c.value.toString(2).padStart(width, '0') : null;
  const toggle = (i: number) => {
    const cur = (bits ?? '0'.repeat(width)).split('');
    cur[i] = cur[i] === '1' ? '0' : '1';
    set({ v: BigInt('0b' + cur.join('')).toString(10), base: '10' });
  };

  return (
    <div className={styles.cols}>
      <div className={styles.inputs}>
        <Card padding="md" title="Convertir entre bases">
          <Stack gap={3}>
            <Field label="Número" hint="Acepta prefijos 0x, 0b, 0o y separadores (1111_0000)." error={errorOf(conv)}>
              <TextInput value={q.v} onValueChange={(v) => set({ v })} mono spellCheck={false} autoCapitalize="none" inputMode="text" />
            </Field>
            <SegmentedControl
              aria-label="Base de entrada"
              size="sm"
              value={q.base}
              onValueChange={(v) => set({ base: v })}
              options={[{ value: 'auto', label: 'Auto' }, { value: '10', label: 'Dec' }, { value: '2', label: 'Bin' }, { value: '16', label: 'Hex' }, { value: '8', label: 'Oct' }]}
            />
            <PresetChips presets={PRESETS.map((p) => ({ ...p }))} onPick={(v) => set({ v, base: 'auto' })} />
          </Stack>
        </Card>
        <Card padding="md" title="Octetos de una IPv4" description="Peso de cada bit: 128 64 32 16 8 4 2 1.">
          <Field label="Dirección IPv4" error={errorOf(ipv)}>
            <TextInput value={q.ip} onValueChange={(v) => set({ ip: v })} mono inputMode="decimal" spellCheck={false} />
          </Field>
        </Card>
      </div>
      <div className={styles.results}>
        {c && (
          <>
            <BigAnswer label={`Valor en decimal${c.baseDetected ? ` (entrada detectada como ${BASE_NAMES[c.base]})` : ''}`} value={c.decimal} sub={`${c.bitLength} bits · ${c.byteLength} bytes`} />
            <Card padding="md" title="Todas las bases">
              <ResultRows items={[{ label: 'Binario', value: c.binaryGrouped }, { label: 'Octal', value: c.octal }, { label: 'Decimal', value: c.decimalGrouped }, { label: 'Hexadecimal', value: c.hexGrouped }]} />
            </Card>
            <Card padding="md" title="Bits tocables" description="Toca un bit para invertirlo; el número se actualiza.">
              <SegmentedControl aria-label="Ancho en bits" size="sm" value={String(width)} onValueChange={(v) => set({ w: v })} options={[{ value: '8', label: '8 bits' }, { value: '16', label: '16 bits' }, { value: '32', label: '32 bits' }]} />
              <div style={{ marginTop: 'var(--space-3)' }}>
                {bits ? <BitString bits={bits} label="Bits del número" onToggle={toggle} /> : <p className={styles.muted}>El número no cabe en {width} bits; elige un ancho mayor.</p>}
              </div>
            </Card>
            <SolutionSteps steps={c.steps} />
          </>
        )}
        {iv && (
          <Card padding="md" title={`Octetos de ${iv.address}`}>
            <DataTable
              caption="Octetos"
              rows={iv.octets}
              rowKey={(r) => String(r.index)}
              dense
              columns={[
                { id: 'o', header: 'Octeto', cell: (r) => r.index, stacked: 'title' },
                { id: 'd', header: 'Dec', cell: (r) => r.decimal, mono: true },
                { id: 'b', header: 'Binario', cell: (r) => <BitString bits={r.binary} label={`Octeto ${r.index}`} />, },
                { id: 'h', header: 'Hex', cell: (r) => r.hex, mono: true },
                { id: 's', header: 'Suma', cell: (r) => r.sum, mono: true },
              ]}
            />
            <p className={styles.muted}>Hex: {iv.hexDotted} · Entero: {iv.integer}</p>
          </Card>
        )}
        {!c && !iv && <Callout tone="info">Escribe un número para convertirlo.</Callout>}
      </div>
    </div>
  );
}
