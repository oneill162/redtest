import { useMemo } from 'react';
import { Badge, Callout, Card, DataTable, Field, Stack, Tabs, TabPanel, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { useToolQuery } from '../shared';
import {
  ADMIN_DISTANCES, ADMIN_DISTANCE_NOTE, CABLE_CATEGORIES, ETHERNET_STANDARDS, ICMP_NOTES, ICMP_TYPES, IPV4_SPECIAL_RANGES, IPV4_WELL_KNOWN_MULTICAST,
  IPV6_SPECIAL_RANGES, PRIVATE_IPV4_RANGES, analyzeSubnet, formatInteger,
} from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const TABS = [
  { id: 'ipv4', label: 'IPv4 reservado' },
  { id: 'ipv6', label: 'IPv6 reservado' },
  { id: 'ethernet', label: 'Ethernet y cables' },
  { id: 'icmp', label: 'ICMP y distancias' },
] as const;
type TabId = (typeof TABS)[number]['id'];
const DEFAULTS = { tab: 'ipv4', ip: '172.20.5.9' };

export default function ReservedTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const tab = (TABS.find((t) => t.id === q.tab)?.id ?? 'ipv4') as TabId;
  const check = useMemo(() => (q.ip.trim() ? analyzeSubnet(`${q.ip.trim()}/32`) : null), [q.ip]);
  const sc = check && check.ok ? check.value.scope : null;

  return (
    <Stack gap={4}>
      <Tabs tabs={TABS.map((t) => ({ ...t }))} value={tab} onValueChange={(v) => set({ tab: v })} aria-label="Referencias" idBase="reserved" />
      <TabPanel idBase="reserved" tab={tab} active>
        {tab === 'ipv4' && (
          <Stack gap={4}>
            <Card padding="md" title="¿Qué tipo de dirección es?">
              <Stack gap={3}>
                <Field label="Dirección IPv4" error={errorOf(check)}>
                  <TextInput value={q.ip} onValueChange={(v) => set({ ip: v })} mono inputMode="decimal" spellCheck={false} />
                </Field>
                {sc && <Callout tone={sc.globallyRoutable ? 'info' : 'warning'} title={`${sc.label}${sc.block ? ` (${sc.block})` : ''}`}>{sc.description}</Callout>}
              </Stack>
            </Card>
            <Card padding="md" title="Rangos privados (RFC 1918)">
              <DataTable dense caption="Rangos privados" rows={PRIVATE_IPV4_RANGES} rowKey={(r) => r.cidr} columns={[
                { id: 'c', header: 'Bloque', cell: (r) => r.cidr, mono: true, stacked: 'title' },
                { id: 'r', header: 'Rango', cell: (r) => `${r.first} – ${r.last}`, mono: true },
                { id: 'n', header: 'Direcciones', cell: (r) => formatInteger(r.addresses), align: 'end', mono: true },
                { id: 'cl', header: 'Clase', cell: (r) => r.classful },
                { id: 'u', header: 'Uso típico', cell: (r) => r.typicalUse },
              ]} />
            </Card>
            <Card padding="md" title="Otros rangos especiales">
              <DataTable dense caption="Rangos especiales IPv4" rows={IPV4_SPECIAL_RANGES} rowKey={(r) => r.cidr} columns={[
                { id: 'c', header: 'Bloque', cell: (r) => r.cidr, mono: true, stacked: 'title' },
                { id: 'n', header: 'Nombre', cell: (r) => r.name },
                { id: 'd', header: 'Descripción', cell: (r) => r.description },
                { id: 'rt', header: 'Internet', cell: (r) => <Badge tone={r.globallyRoutable ? 'success' : 'neutral'}>{r.globallyRoutable ? 'Enrutable' : 'No enrutable'}</Badge> },
              ]} />
            </Card>
            <Card padding="md" title="Multicast conocidas">
              <DataTable dense caption="Multicast IPv4" rows={IPV4_WELL_KNOWN_MULTICAST} rowKey={(r) => r.address} columns={[
                { id: 'a', header: 'Dirección', cell: (r) => r.address, mono: true },
                { id: 'n', header: 'Nombre', cell: (r) => r.name, stacked: 'title' },
                { id: 'd', header: 'Descripción', cell: (r) => r.description },
              ]} />
            </Card>
          </Stack>
        )}
        {tab === 'ipv6' && (
          <Card padding="md" title="Bloques IPv6 que debes reconocer">
            <DataTable dense caption="Rangos IPv6" rows={IPV6_SPECIAL_RANGES} rowKey={(r) => r.cidr + r.name} columns={[
              { id: 'c', header: 'Prefix', cell: (r) => r.cidr, mono: true, stacked: 'title' },
              { id: 'l', header: 'Tipo', cell: (r) => r.label },
              { id: 'd', header: 'Descripción', cell: (r) => r.description },
              { id: 'rt', header: 'Internet', cell: (r) => (r.globallyRoutable ? 'Enrutable' : 'No enrutable') },
            ]} />
          </Card>
        )}
        {tab === 'ethernet' && (
          <Stack gap={4}>
            <Card padding="md" title="Estándares Ethernet">
              <DataTable dense caption="Estándares Ethernet" rows={ETHERNET_STANDARDS} rowKey={(r) => r.name} columns={[
                { id: 'n', header: 'Estándar', cell: (r) => r.name, mono: true, stacked: 'title' },
                { id: 'a', header: 'Nombre', cell: (r) => `${r.alias} (${r.ieee})` },
                { id: 's', header: 'Velocidad', cell: (r) => r.speedText },
                { id: 'm', header: 'Medio', cell: (r) => r.medium },
                { id: 'r', header: 'Alcance', cell: (r) => r.reachText },
                { id: 'c', header: 'Conector', cell: (r) => r.connector },
                { id: 'o', header: 'Nota', cell: (r) => r.note },
              ]} />
            </Card>
            <Card padding="md" title="Categorías de cable de cobre">
              <DataTable dense caption="Categorías de cable" rows={CABLE_CATEGORIES} rowKey={(r) => r.category} columns={[
                { id: 'c', header: 'Categoría', cell: (r) => r.category, stacked: 'title' },
                { id: 'v', header: 'Velocidad máx.', cell: (r) => (r.maxMbps >= 1000 ? `${r.maxMbps / 1000} Gbps` : `${r.maxMbps} Mbps`) },
                { id: 'b', header: 'Ancho de banda', cell: (r) => `${r.bandwidthMHz} MHz` },
                { id: 'n', header: 'Nota', cell: (r) => r.note },
              ]} />
            </Card>
          </Stack>
        )}
        {tab === 'icmp' && (
          <Stack gap={4}>
            <Card padding="md" title="Mensajes ICMP que verás en un ping y un traceroute">
              <DataTable dense caption="Tipos ICMP" rows={ICMP_TYPES} rowKey={(r) => `${r.type}-${r.code}`} columns={[
                { id: 't', header: 'Tipo/código', cell: (r) => `${r.type}${r.code === null ? '' : `/${r.code}`}`, mono: true },
                { id: 'n', header: 'Nombre', cell: (r) => r.name, stacked: 'title' },
                { id: 'm', header: 'Significado', cell: (r) => r.meaning },
                { id: 's', header: 'Dónde se ve', cell: (r) => r.seenIn },
              ]} />
              <ul className={styles.notes} style={{ marginTop: 'var(--space-3)' }}>{ICMP_NOTES.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </Card>
            <Card padding="md" title="Administrative distance (valores por defecto de Cisco IOS)" description={ADMIN_DISTANCE_NOTE}>
              <DataTable dense caption="Administrative distances" rows={ADMIN_DISTANCES} rowKey={(r) => r.source} columns={[
                { id: 's', header: 'Origen de la ruta', cell: (r) => r.source, stacked: 'title' },
                { id: 'd', header: 'AD', cell: (r) => r.distance, mono: true, align: 'end' },
                { id: 'n', header: 'Nota', cell: (r) => r.note },
              ]} />
            </Card>
          </Stack>
        )}
      </TabPanel>
    </Stack>
  );
}
