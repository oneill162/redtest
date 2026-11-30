import { Callout, Card, DataTable, Field, NumberInput, SegmentedControl, Stack } from '@/ui';
import type { ToolProps } from '../registry';
import { useToolQuery } from '../shared';
import { PREFIX_TABLE, formatInteger, prefixForHosts, type PrefixRow } from './logic';
import styles from './net.module.css';

const DEFAULTS = { all: '', hosts: '' };

export default function PrefixSheetTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const hosts = /^\d+$/.test(q.hosts) ? Number(q.hosts) : null;
  const need = hosts !== null && hosts > 0 && hosts <= 2 ** 31 - 2 ? prefixForHosts(hosts) : null;
  const rows = q.all === '1' ? PREFIX_TABLE : PREFIX_TABLE.filter((r) => r.prefix >= 8);

  return (
    <Stack gap={4}>
      <div className={styles.pair}>
        <Field label="¿Cuántos hosts necesitas?" hint="Te marca el prefix más pequeño que alcanza.">
          <NumberInput value={hosts} min={1} onValueChange={(v) => set({ hosts: v === null ? '' : String(v) })} hideSteppers />
        </Field>
        <Field label="Filas">
          <SegmentedControl aria-label="Rango de prefixes" value={q.all === '1' ? 'all' : 'common'} onValueChange={(v) => set({ all: v === 'all' ? '1' : '' })} options={[{ value: 'common', label: '/8 a /32' }, { value: 'all', label: '/0 a /32' }]} />
        </Field>
      </div>
      {need !== null && <Callout tone="success" title={`Para ${formatInteger(hosts ?? 0)} hosts usa /${need}`}>Hosts usables = 2^(32 − prefix) − 2. Con /{need} hay {formatInteger(2 ** (32 - need) - 2)} hosts usables.</Callout>}
      <DataTable<PrefixRow>
        caption="Cheat sheet de prefixes"
        rows={rows}
        rowKey={(r) => String(r.prefix)}
        dense
        selectedKey={need !== null ? String(need) : null}
        columns={[
          { id: 'p', header: 'Prefix', cell: (r) => `/${r.prefix}`, mono: true, stacked: 'title' },
          { id: 'm', header: 'Subnet mask', cell: (r) => r.mask, mono: true },
          { id: 'w', header: 'Wildcard', cell: (r) => r.wildcard, mono: true },
          { id: 'a', header: 'Direcciones', cell: (r) => formatInteger(r.addresses), align: 'end', mono: true },
          { id: 'h', header: 'Hosts usables', cell: (r) => formatInteger(r.hosts), align: 'end', mono: true },
          { id: 'b', header: 'Block size', cell: (r) => (r.blockSize >= 256 ? '—' : r.blockSize), align: 'end', mono: true },
          { id: 'n', header: 'Nota', cell: (r) => r.note },
        ]}
      />
      <Card padding="md" title="Reglas prácticas">
        <ul className={styles.notes}>
          <li>Direcciones = 2^(32 − prefix). Hosts usables = direcciones − 2 (network y broadcast).</li>
          <li>Block size en el octeto interesante = 256 − valor de la mask en ese octeto. Cada subnet empieza en un múltiplo del block size.</li>
          <li>Cada bit más de prefix divide la subnet por la mitad; cada bit menos la duplica.</li>
          <li>Casos especiales: /31 (2 direcciones, enlaces punto a punto, RFC 3021) y /32 (un solo host, como una loopback).</li>
        </ul>
      </Card>
    </Stack>
  );
}
