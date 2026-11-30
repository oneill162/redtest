import { useMemo } from 'react';
import { Callout, Card, DataTable, Field, NumberInput, SegmentedControl, Stack, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, PresetChips, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import { formatInteger, planFixedSubnets, type SubnetSummary } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { base: '192.168.10.0/24', mode: 'subnets', n: '6' };
const PRESETS = [
  { label: '/24 en 6 subnets', value: '192.168.10.0/24|subnets|6' },
  { label: '/24 con 30 hosts', value: '192.168.10.0/24|hosts|30' },
  { label: '172.16.0.0/16 en 50', value: '172.16.0.0/16|subnets|50' },
];

export default function FixedSubnetTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const n = /^\d+$/.test(q.n) ? Number(q.n) : null;
  const mode = q.mode === 'hosts' ? 'hosts' : 'subnets';
  const plan = useMemo(
    () => (n === null || !q.base.trim() ? null : planFixedSubnets(q.base, mode === 'hosts' ? { hostsPerSubnet: n } : { subnets: n }, { limit: 64 })),
    [q.base, mode, n],
  );
  const p = plan && plan.ok ? plan.value : null;
  const err = errorOf(plan);
  const baseErr = plan && !plan.ok && plan.error.field === 'base' ? err : null;

  return (
    <div className={styles.cols}>
      <Card padding="md">
        <Stack gap={3}>
          <Field label="Network base" hint="El bloque que vas a dividir en subnets del mismo tamaño." error={baseErr}>
            <TextInput value={q.base} onValueChange={(v) => set({ base: v })} inputMode="decimal" mono spellCheck={false} />
          </Field>
          <SegmentedControl
            aria-label="Qué conoces"
            fullWidth
            value={mode}
            onValueChange={(v) => set({ mode: v })}
            options={[{ value: 'subnets', label: 'Cantidad de subnets' }, { value: 'hosts', label: 'Hosts por subnet' }]}
          />
          <Field label={mode === 'hosts' ? 'Hosts usables por subnet' : 'Subnets necesarias'} error={!baseErr ? err : null}>
            <NumberInput value={n} min={1} onValueChange={(v) => set({ n: v === null ? '' : String(v) })} />
          </Field>
          <PresetChips presets={PRESETS} onPick={(v) => { const [base, m, x] = v.split('|'); set({ base, mode: m, n: x }); }} />
        </Stack>
      </Card>
      <div className={styles.results}>
        {!plan && <Callout tone="info">Indica el bloque base y cuántas subnets (u hosts por subnet) necesitas.</Callout>}
        {p && (
          <>
            <BigAnswer label="Nuevo prefix" value={`/${p.newPrefix}  (${p.newMask})`} sub={`${formatInteger(p.subnetCount)} subnets · ${formatInteger(p.hostsPerSubnet)} hosts usables cada una · ${p.borrowedBits} bits prestados`} />
            <Card padding="md" title="Sobrante">
              <ResultRows
                items={[
                  { label: 'Subnets que sobran', value: formatInteger(p.spareSubnets) },
                  { label: 'Hosts que sobran por subnet', value: formatInteger(p.spareHostsPerSubnet) },
                  { label: 'Block size (magic number)', value: String(p.blockSize) },
                ]}
              />
              {p.notes.map((t, i) => <p key={i} className={styles.muted}>{t}</p>)}
            </Card>
            <Card padding="md" title="Subnets">
              <DataTable<SubnetSummary>
                caption="Lista de subnets"
                rows={p.subnets}
                rowKey={(r) => r.cidr}
                dense
                columns={[
                  { id: 'n', header: '#', cell: (r) => (r.index ?? 0) + 1, align: 'end' },
                  { id: 'net', header: 'Network', cell: (r) => r.cidr, mono: true, stacked: 'title' },
                  { id: 'range', header: 'Hosts', cell: (r) => `${r.firstHost} – ${r.lastHost}`, mono: true },
                  { id: 'bc', header: 'Broadcast', cell: (r) => r.broadcast ?? '—', mono: true },
                ]}
              />
              {p.truncated && <p className={styles.faint}>Se muestran las primeras {p.subnets.length} de {formatInteger(p.subnetCount)} subnets.</p>}
            </Card>
            <SolutionSteps steps={p.steps} />
          </>
        )}
      </div>
    </div>
  );
}
