import { useMemo } from 'react';
import { Button, Callout, Card, DataTable, Field, IconButton, KeyValue, NumberInput, Stack, Switch, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, PresetChips, SolutionSteps, useToolQuery } from '../shared';
import { formatInteger, planVlsm, type VlsmAllocation, type SubnetSummary } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { base: '192.168.1.0/24', req: 'Ventas:100,IT:50,Servidores:20,WAN:2', p2p: '' };
const PRESETS = [
  { label: '192.168.1.0/24 · 100/50/2', value: '192.168.1.0/24|Ventas:100,IT:50,WAN:2' },
  { label: '10.10.0.0/22 · 4 áreas', value: '10.10.0.0/22|Piso1:200,Piso2:120,Datacenter:60,WiFi:300' },
];

interface Row {
  name: string;
  hosts: number | null;
}

function parseRows(s: string): Row[] {
  if (!s) return [];
  return s.split(',').map((part) => {
    const i = part.lastIndexOf(':');
    const name = i >= 0 ? part.slice(0, i) : part;
    const n = i >= 0 ? part.slice(i + 1) : '';
    return { name, hosts: /^\d+$/.test(n) ? Number(n) : null };
  });
}
const rowsToText = (rows: Row[]) => rows.map((r) => `${r.name.replace(/[,:]/g, ' ')}:${r.hosts ?? ''}`).join(',');

type Seg = { kind: 'alloc'; item: VlsmAllocation; color: number } | { kind: 'free'; item: SubnetSummary };

export default function VlsmTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const rows = parseRows(q.req);
  const setRows = (next: Row[]) => set({ req: rowsToText(next) });
  const valid = rows.filter((r) => r.hosts !== null && r.hosts > 0).map((r, i) => ({ name: r.name.trim() || `Red ${i + 1}`, hosts: r.hosts as number }));

  const plan = useMemo(() => (valid.length > 0 ? planVlsm(q.base, valid, { pointToPoint31: q.p2p === '1' }) : null), [q.base, q.req, q.p2p]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = plan && plan.ok ? plan.value : null;
  const err = errorOf(plan);

  const segs: Seg[] = p
    ? [
        ...p.allocations.map((a, i): Seg => ({ kind: 'alloc', item: a, color: i % 5 })),
        ...p.freeBlocks.map((f): Seg => ({ kind: 'free', item: f })),
      ].sort((a, b) => a.item.networkValue - b.item.networkValue)
    : [];

  return (
    <div className={`${styles.cols} ${styles.colsStack}`}>
      <div className={styles.inputs}>
        <Card padding="md" title="Bloque de direcciones">
          <Stack gap={3}>
            <Field label="Network base" hint="El bloque que vas a repartir, con prefix." error={err && plan && !plan.ok && plan.error.field === 'base' ? err : null}>
              <TextInput value={q.base} onValueChange={(v) => set({ base: v })} inputMode="decimal" mono spellCheck={false} placeholder="192.168.1.0/24" />
            </Field>
            <Switch checked={q.p2p === '1'} onCheckedChange={(c) => set({ p2p: c ? '1' : '' })} description="Los enlaces de 2 hosts usan /31 (RFC 3021) en lugar de /30.">
              Enlaces punto a punto con /31
            </Switch>
            <PresetChips presets={PRESETS} onPick={(v) => { const [base, req] = v.split('|'); set({ base, req }); }} />
          </Stack>
        </Card>
        <Card padding="md" title="Requisitos" description="Cuántos hosts necesita cada red. Se asigna de mayor a menor.">
          <Stack gap={3}>
            {rows.map((r, i) => {
              const nameEl = <TextInput value={r.name} aria-label={`Nombre de la red ${i + 1}`} onValueChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, name: v } : x)))} />;
              const hostsEl = <NumberInput value={r.hosts} aria-label={`Hosts de la red ${i + 1}`} min={1} hideSteppers onValueChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, hosts: v } : x)))} />;
              return (
                <div key={i} className={styles.reqRow}>
                  {i === 0 ? <Field label="Nombre">{nameEl}</Field> : nameEl}
                  {i === 0 ? <Field label="Hosts">{hostsEl}</Field> : hostsEl}
                  <IconButton label={`Quitar la red ${i + 1}`} icon="Trash2" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} />
                </div>
              );
            })}
            <div className={styles.actionsRow}>
              <Button icon="Plus" onClick={() => setRows([...rows, { name: `Red ${rows.length + 1}`, hosts: 10 }])}>Añadir red</Button>
              {rows.length > 0 && <Button variant="ghost" onClick={() => set({ req: '' })}>Vaciar</Button>}
            </div>
          </Stack>
        </Card>
      </div>

      <div className={styles.results}>
        {valid.length === 0 && <Callout tone="info">Añade al menos una red con la cantidad de hosts que necesita.</Callout>}
        {err && <Callout tone="warning" live>{err}</Callout>}
        {p && (
          <>
            <BigAnswer
              label="Espacio usado"
              value={`${p.totals.allocatedPercent.toFixed(1)} %`}
              sub={`${formatInteger(p.totals.addressesAllocated)} de ${formatInteger(p.totals.addressesAvailable)} direcciones · libres: ${formatInteger(p.totals.addressesFree)} · hosts desperdiciados: ${formatInteger(p.totals.hostsWasted)}`}
            />
            {p.notes.length > 0 && <Callout tone="info"><ul className={styles.notes}>{p.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Callout>}
            <Card padding="md" title="Mapa del espacio de direcciones" description={`${p.base.cidr}, de menor a mayor dirección. El ancho es proporcional al tamaño del bloque.`}>
              <div className={styles.bar} role="img" aria-label="Mapa de subnets asignadas y bloques libres">
                {segs.map((s, i) => (
                  <div
                    key={i}
                    className={`${styles.barSeg} ${s.kind === 'alloc' ? styles[`s${s.color}`] : styles.free}`}
                    style={{ flexGrow: s.item.totalAddresses, flexBasis: 0 }}
                    title={`${s.kind === 'alloc' ? s.item.name : 'Libre'} ${s.item.cidr}`}
                  >
                    {s.item.totalAddresses / p.base.totalAddresses > 0.08 ? `/${s.item.prefix}` : ''}
                  </div>
                ))}
              </div>
              <div className={styles.legendRow}>
                {segs.map((s, i) => (
                  <span key={i}>
                    <span className={styles.dot} style={{ background: s.kind === 'alloc' ? `var(${['--color-primary', '--color-success', '--color-warning', '--color-info', '--color-cable-crossover'][s.color]})` : 'var(--color-surface-3)' }} />
                    {s.kind === 'alloc' ? s.item.name : 'Libre'} {s.item.cidr}
                  </span>
                ))}
              </div>
            </Card>
            <Card padding="md" title="Asignación">
              <DataTable<VlsmAllocation>
                caption="Subnets asignadas"
                rows={p.allocations}
                rowKey={(r) => r.cidr}
                dense
                columns={[
                  { id: 'name', header: 'Red', cell: (r) => r.name, stacked: 'title' },
                  { id: 'need', header: 'Pedidos', cell: (r) => formatInteger(r.hostsNeeded), align: 'end' },
                  { id: 'cidr', header: 'Subnet', cell: (r) => r.cidr, mono: true },
                  { id: 'mask', header: <Term id="subnet-mask">Mask</Term>, label: 'Mask', cell: (r) => r.mask, mono: true },
                  { id: 'range', header: 'Hosts', cell: (r) => r.hostRangeText, mono: true },
                  { id: 'bc', header: 'Broadcast', cell: (r) => r.broadcast ?? '—', mono: true },
                  { id: 'av', header: 'Disponibles', cell: (r) => formatInteger(r.hostsAvailable), align: 'end' },
                ]}
              />
            </Card>
            {p.freeBlocks.length > 0 && (
              <Card padding="md" title="Bloques libres">
                <KeyValue items={p.freeBlocks.map((f) => ({ label: f.cidr, value: `${formatInteger(f.totalAddresses)} direcciones`, mono: true }))} dense />
              </Card>
            )}
            <SolutionSteps steps={p.steps} />
          </>
        )}
      </div>
    </div>
  );
}
