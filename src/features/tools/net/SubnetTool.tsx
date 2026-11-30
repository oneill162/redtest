import { useMemo } from 'react';
import { Callout, DataTable, Field, KeyValue, NumberInput, Stack, Term, TextInput, Card, Badge } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, BitLegend, BitString, PresetChips, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import { analyzeSubnet, formatInteger, type SubnetSummary } from './logic';
import { errorOf, joinNet } from './common';
import styles from './net.module.css';

const DEFAULTS = { ip: '192.168.1.10', mask: '24', parent: '' };
const PRESETS = [
  { label: '192.168.1.10/24', value: '192.168.1.10|24' },
  { label: '10.0.0.5/20', value: '10.0.0.5|20' },
  { label: '172.16.5.130/26', value: '172.16.5.130|26' },
  { label: '200.1.2.3/30', value: '200.1.2.3|30' },
];

export default function SubnetTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const text = joinNet(q.ip, q.mask);
  const parentNum = /^\d+$/.test(q.parent) ? Number(q.parent) : null;

  const base = useMemo(() => (q.ip.trim() ? analyzeSubnet(text, { assumeClassful: false }) : null), [text, q.ip]);
  const prefix = base && base.ok ? base.value.prefix : null;
  const autoParent = prefix !== null && prefix > 8 ? Math.max(8, prefix - 4) : null;
  const parentUsed = parentNum ?? autoParent;
  const full = useMemo(
    () => (base && base.ok && parentUsed !== null && parentUsed < base.value.prefix ? analyzeSubnet(text, { parentPrefix: parentUsed, siblingLimit: 64 }) : base),
    [base, parentUsed, text],
  );
  const a = full && full.ok ? full.value : null;
  const err = errorOf(base);
  const maskErr = base && !base.ok && base.error.field && /mask|prefix|wildcard/i.test(base.error.field) ? err : null;
  const ipErr = err && !maskErr ? err : null;

  return (
    <div className={styles.cols}>
      <div className={styles.inputs}>
        <Card padding="md">
          <Stack gap={3}>
            <Field label="Dirección IPv4" hint="Un host cualquiera de la subnet. También puedes pegar 10.0.0.5/20." error={ipErr}>
              <TextInput value={q.ip} onValueChange={(v) => set({ ip: v })} inputMode="decimal" autoComplete="off" spellCheck={false} mono placeholder="192.168.1.10" />
            </Field>
            <Field label="Prefix o subnet mask" hint="24, /24 o 255.255.255.0 (también acepta wildcard)." error={maskErr}>
              <TextInput value={q.mask} onValueChange={(v) => set({ mask: v })} inputMode="decimal" autoComplete="off" spellCheck={false} mono placeholder="24" />
            </Field>
            <PresetChips presets={PRESETS} onPick={(v) => { const [ip, mask] = v.split('|'); set({ ip, mask, parent: '' }); }} />
          </Stack>
        </Card>
        {a && (
          <Card padding="md" title="Subnets hermanas" description="Divide un bloque padre en subnets de este mismo tamaño.">
            <Field label="Prefix del bloque padre" hint={`Vacío = automático (/${autoParent ?? '-'}).`}>
              <NumberInput value={parentNum} onValueChange={(v) => set({ parent: v === null ? '' : String(v) })} min={0} max={a.prefix} placeholder={autoParent === null ? '' : String(autoParent)} unit="/" />
            </Field>
          </Card>
        )}
      </div>

      <div className={styles.results}>
        {!base && <Callout tone="info">Escribe una dirección IPv4 y su prefix o mask para ver la subnet.</Callout>}
        {a && (
          <>
            <BigAnswer
              label="Network address (dirección de red)"
              value={`${a.network}/${a.prefix}`}
              sub={`${a.hostRangeText} · ${formatInteger(a.usableHosts)} hosts usables`}
            />
            {a.notes.length > 0 && (
              <Callout tone="info">
                <ul className={styles.notes}>{a.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </Callout>
            )}
            <Card padding="md" title="Resultado">
              <ResultRows
                items={[
                  { label: 'Network address', value: a.network },
                  { label: <Term id="broadcast-address">Broadcast</Term>, value: a.broadcast ?? 'No tiene (/31 o /32)' },
                  { label: 'Primer host', value: a.firstHost },
                  { label: 'Último host', value: a.lastHost },
                  { label: <Term id="subnet-mask">Subnet mask</Term>, value: a.mask },
                  { label: <Term id="wildcard-mask">Wildcard</Term>, value: a.wildcard },
                  { label: 'Hosts usables', value: formatInteger(a.usableHosts), note: a.hostFormula },
                  { label: 'Direcciones totales', value: formatInteger(a.totalAddresses) },
                ]}
              />
            </Card>
            <Card padding="md" title="Tu dirección">
              <KeyValue
                items={[
                  { label: 'Rol', value: a.addressRoleText },
                  { label: 'Clase', value: `${a.ipClass.letter} (${a.ipClass.firstOctetRange})` },
                  { label: 'Tipo', value: a.scope.label },
                ]}
              />
              <p className={styles.muted}>{a.scope.description}</p>
            </Card>
            <Card padding="md" title="Vista binaria">
              <p className={styles.muted}>La línea de la mask marca con 1 los bits de red. Un AND entre dirección y mask da la network address.</p>
              {a.binary.lines.map((l) => (
                <div key={l.key} className={styles.binLine}>
                  <div className={styles.binLabel}>
                    <span>{l.label}</span>
                    <b>{l.decimal}</b>
                  </div>
                  <BitString bits={l.bits} boundary={a.binary.boundary} label={l.label} />
                </div>
              ))}
              <BitLegend />
            </Card>
            {a.magic.interestingOctet && (
              <Card padding="md" title="Método del magic number">
                <p className={styles.muted}>
                  Octeto interesante: el {a.magic.interestingOctet}.º (mask {a.magic.maskOctet}). Block size = 256 − {a.magic.maskOctet} = <b>{a.magic.blockSize}</b>. Los
                  networks avanzan de {a.magic.blockSize} en {a.magic.blockSize}: el valor {a.magic.addressOctet} cae en el bloque que empieza en <b>{a.magic.networkOctet}</b>.
                </p>
              </Card>
            )}
            {a.siblings && (
              <Card padding="md" title={`Subnets /${a.prefix} dentro de ${a.siblings.parent.cidr}`} description={`${formatInteger(a.siblings.subnetCount)} subnets de ${formatInteger(a.siblings.addressesPerSubnet)} direcciones. La tuya está resaltada.`}>
                <DataTable<SubnetSummary>
                  caption="Subnets hermanas"
                  rows={a.siblings.subnets}
                  rowKey={(r) => r.cidr}
                  selectedKey={a.siblings.highlightIndex !== null ? a.siblings.subnets[a.siblings.highlightIndex - a.siblings.offset]?.cidr : undefined}
                  dense
                  columns={[
                    { id: 'n', header: '#', cell: (r) => (r.index ?? 0) + 1, align: 'end' },
                    { id: 'net', header: 'Network', cell: (r) => r.cidr, mono: true, stacked: 'title' },
                    { id: 'range', header: 'Hosts', cell: (r) => (r.usableHosts > 0 ? `${r.firstHost} – ${r.lastHost}` : '—'), mono: true },
                    { id: 'bc', header: 'Broadcast', cell: (r) => r.broadcast ?? '—', mono: true },
                  ]}
                />
                {a.siblings.truncated && <p className={styles.faint}>Se muestran las {a.siblings.subnets.length} subnets alrededor de la tuya.</p>}
              </Card>
            )}
            <SolutionSteps steps={a.steps} />
            <Badge tone="neutral" size="sm">Estado guardado en el enlace de esta página</Badge>
          </>
        )}
      </div>
    </div>
  );
}
