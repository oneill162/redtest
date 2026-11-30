import { useMemo } from 'react';
import { Callout, Card, DataTable, Field, NumberInput, SegmentedControl, Stack, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, PresetChips, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import { analyzeIpv6, eui64Address, ipv6PrefixInfo, listIpv6Subnets, solicitedNodeAddress } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { mode: 'analizar', addr: '2001:db8:0:1::1/64', mac: '00:1a:2b:3c:4d:5e', pfx: '2001:db8:1:1::/64', newp: '' };
const PRESETS = [
  { label: 'Global unicast', value: '2001:db8:0:1::1/64' },
  { label: 'Link-local', value: 'fe80::1' },
  { label: 'Loopback', value: '::1' },
  { label: 'Multicast', value: 'ff02::1:ff3c:4d5e' },
  { label: 'Unique local', value: 'fd12:3456:789a::10/48' },
];

export default function Ipv6Tool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = q.mode === 'subnets' || q.mode === 'eui64' ? q.mode : 'analizar';
  const analysis = useMemo(() => (mode === 'analizar' && q.addr.trim() ? analyzeIpv6(q.addr) : null), [mode, q.addr]);
  const info = useMemo(() => (mode === 'subnets' && q.addr.trim() ? ipv6PrefixInfo(q.addr) : null), [mode, q.addr]);
  const newPrefix = /^\d+$/.test(q.newp) ? Number(q.newp) : info && info.ok ? Math.min(128, info.value.prefix + 4) : null;
  const list = useMemo(() => (info && info.ok && newPrefix !== null ? listIpv6Subnets(q.addr, newPrefix, { limit: 16 }) : null), [info, newPrefix, q.addr]);
  const eui = useMemo(() => (mode === 'eui64' && q.mac.trim() ? eui64Address(q.mac, q.pfx.trim() || 'fe80::/64') : null), [mode, q.mac, q.pfx]);
  const sn = useMemo(() => (eui && eui.ok ? solicitedNodeAddress(eui.value.address) : null), [eui]);

  const a = analysis && analysis.ok ? analysis.value : null;
  const i6 = info && info.ok ? info.value : null;
  const l = list && list.ok ? list.value : null;
  const e = eui && eui.ok ? eui.value : null;

  return (
    <Stack gap={4}>
      <SegmentedControl
        aria-label="Función"
        fullWidth
        value={mode}
        onValueChange={(v) => set({ mode: v })}
        options={[{ value: 'analizar', label: 'Analizar' }, { value: 'subnets', label: 'Prefix y subnets' }, { value: 'eui64', label: 'EUI-64' }]}
      />
      <div className={styles.cols}>
        <Card padding="md">
          <Stack gap={3}>
            {mode !== 'eui64' ? (
              <>
                <Field label="Dirección IPv6" hint="Acepta forma comprimida (::) o completa, con /prefix opcional." error={errorOf(analysis) ?? errorOf(info)}>
                  <TextInput value={q.addr} onValueChange={(v) => set({ addr: v })} mono spellCheck={false} autoComplete="off" autoCapitalize="none" />
                </Field>
                <PresetChips presets={PRESETS} onPick={(v) => set({ addr: v })} />
              </>
            ) : (
              <>
                <Field label="Dirección MAC" hint="00:1a:2b:3c:4d:5e, 00-1A-2B-3C-4D-5E o 001a.2b3c.4d5e" error={errorOf(eui, 'mac')}>
                  <TextInput value={q.mac} onValueChange={(v) => set({ mac: v })} mono spellCheck={false} autoCapitalize="none" />
                </Field>
                <Field label="Prefix /64" hint="Por defecto fe80::/64 (link-local)." error={errorOf(eui, 'prefix')}>
                  <TextInput value={q.pfx} onValueChange={(v) => set({ pfx: v })} mono spellCheck={false} autoCapitalize="none" />
                </Field>
              </>
            )}
            {mode === 'subnets' && i6 && (
              <Field label="Nuevo prefix para dividir" hint={`Mayor que /${i6.prefix}. Por defecto /${Math.min(128, i6.prefix + 4)}.`}>
                <NumberInput value={newPrefix} min={i6.prefix} max={128} onValueChange={(v) => set({ newp: v === null ? '' : String(v) })} unit="/" />
              </Field>
            )}
          </Stack>
        </Card>
        <div className={styles.results}>
          {mode === 'analizar' && a && (
            <>
              <BigAnswer label="Forma comprimida (RFC 5952)" value={a.notation.compressed} sub={a.type.label} />
              <Card padding="md" title="Notación">
                <ResultRows
                  items={[
                    { label: 'Comprimida', value: a.notation.compressed },
                    { label: 'Completa', value: a.notation.expanded },
                    ...(a.notation.mixed ? [{ label: 'Mixta', value: a.notation.mixed }] : []),
                    { label: 'Interface ID (64 bits)', value: a.interfaceId },
                    ...(a.solicitedNode ? [{ label: <Term id="solicited-node-multicast">Solicited-node</Term>, value: a.solicitedNode }] : []),
                    { label: 'DNS inverso', value: a.reverseDns },
                  ]}
                />
              </Card>
              <Card padding="md" title={a.type.name}>
                <p className={styles.muted}>{a.type.description}</p>
                {a.type.block && <p className={styles.faint}>Bloque {a.type.block}{a.type.rfc ? ` · ${a.type.rfc}` : ''} · {a.type.globallyRoutable ? 'enrutable en Internet' : 'no enrutable en Internet'}</p>}
                {a.type.multicast && <p className={styles.muted}>Alcance: {a.type.multicast.scopeLabel}{a.type.multicast.wellKnown ? ` · ${a.type.multicast.wellKnown.name}: ${a.type.multicast.wellKnown.description}` : ''}</p>}
                <p className={styles.muted}>{a.eui64.text}</p>
                {a.embeddedIpv4 && <p className={styles.muted}>IPv4 embebida: {a.embeddedIpv4}</p>}
              </Card>
              {a.network && (
                <Card padding="md" title={`Prefix ${a.network.cidr}`}>
                  <ResultRows items={[{ label: 'Network', value: a.network.network }, { label: 'Primera', value: a.network.first }, { label: 'Última', value: a.network.last }, { label: 'Direcciones', value: a.network.addressCount.approx }]} />
                  <p className={styles.muted}>{a.network.typicalUse}</p>
                </Card>
              )}
              {a.notes.length > 0 && <Callout tone="info"><ul className={styles.notes}>{a.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Callout>}
              <SolutionSteps title="Cómo se comprime y expande" steps={[...a.notation.compressSteps, ...a.notation.expandSteps]} />
            </>
          )}
          {mode === 'subnets' && i6 && (
            <>
              <BigAnswer label="Network" value={i6.cidr} sub={`${i6.addressCount.power} direcciones (${i6.addressCount.approx}) · ${i6.slash64Count ? `${i6.slash64Count.approx} subnets /64` : 'menos de un /64'}`} />
              <Card padding="md" title="Prefix">
                <ResultRows items={[{ label: 'Primera', value: i6.first }, { label: 'Última', value: i6.last }, { label: 'Bits de host', value: String(i6.hostBits) }]} />
                <p className={styles.muted}>{i6.typicalUse}</p>
                {i6.notes.map((n, i) => <p key={i} className={styles.faint}>{n}</p>)}
              </Card>
              {l && (
                <Card padding="md" title={`Subnets /${l.newPrefix}`} description={`${l.subnetCount.approx} subnets (${l.subnetCount.power}). Primeras ${l.subnets.length}.`}>
                  <DataTable
                    caption="Subnets IPv6"
                    rows={l.subnets}
                    rowKey={(r) => String(r.index)}
                    dense
                    columns={[
                      { id: 'i', header: '#', cell: (r) => String(r.index + 1n), align: 'end' },
                      { id: 'n', header: 'Subnet', cell: (r) => r.cidr, mono: true, stacked: 'title' },
                      { id: 'l', header: 'Última', cell: (r) => r.last, mono: true },
                    ]}
                  />
                </Card>
              )}
              <SolutionSteps steps={i6.steps} />
            </>
          )}
          {mode === 'eui64' && e && (
            <>
              <BigAnswer label="Dirección con EUI-64" value={e.address} sub={`Link-local equivalente: ${e.linkLocal}`} />
              <Card padding="md" title="Resultado">
                <ResultRows items={[{ label: 'Interface ID', value: e.interfaceId }, { label: 'Completa', value: e.addressExpanded }, { label: 'Link-local', value: e.linkLocal }, ...(sn && sn.ok ? [{ label: 'Solicited-node', value: sn.value.solicitedNode }, { label: 'MAC multicast', value: sn.value.multicastMac }] : [])]} />
                {e.notes.map((n, i) => <p key={i} className={styles.muted}>{n}</p>)}
              </Card>
              <SolutionSteps steps={e.steps} />
            </>
          )}
        </div>
      </div>
    </Stack>
  );
}
