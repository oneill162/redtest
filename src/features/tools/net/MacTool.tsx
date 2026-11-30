import { useMemo } from 'react';
import { Badge, Callout, Card, DataTable, Field, Stack, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, BitString, PresetChips, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import { analyzeMac } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { mac: '00:1a:2b:3c:4d:5e' };
const PRESETS = [
  { label: 'Unicast universal', value: '00:1a:2b:3c:4d:5e' },
  { label: 'Broadcast', value: 'ff:ff:ff:ff:ff:ff' },
  { label: 'Multicast IPv4', value: '01:00:5e:00:00:05' },
  { label: 'Localmente administrada', value: '02:42:ac:11:00:02' },
];

export default function MacTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const res = useMemo(() => (q.mac.trim() ? analyzeMac(q.mac) : null), [q.mac]);
  const a = res && res.ok ? res.value : null;
  const first = a?.octets[0];

  return (
    <div className={styles.cols}>
      <Card padding="md">
        <Stack gap={3}>
          <Field label={<Term id="mac-address">Dirección MAC</Term>} hint="Acepta : - . o sin separadores, en mayúsculas o minúsculas." error={errorOf(res)}>
            <TextInput value={q.mac} onValueChange={(v) => set({ mac: v })} mono spellCheck={false} autoCapitalize="none" autoComplete="off" />
          </Field>
          <PresetChips presets={PRESETS} onPick={(v) => set({ mac: v })} />
        </Stack>
      </Card>
      <div className={styles.results}>
        {!a && !res && <Callout tone="info">Escribe una dirección MAC de 48 bits (12 dígitos hexadecimales).</Callout>}
        {a && first && (
          <>
            <BigAnswer label="Formato canónico" value={a.canonical} sub={`${a.castText} · ${a.administrationText}`} />
            <Card padding="md" title="Formatos">
              <ResultRows items={a.formatList.map((f) => ({ label: f.id, value: f.value, note: f.usedBy }))} />
            </Card>
            <Card padding="md" title="Primer octeto: bits I/G y U/L" description={`${first.hex} = ${first.binary}. El bit menos significativo (I/G) dice unicast o multicast; el siguiente (U/L) dice universal o local.`}>
              <BitString bits={first.binary} label="Primer octeto" />
              <div className={styles.tagList} style={{ marginTop: 'var(--space-3)' }}>
                <Badge tone={a.igBit ? 'warning' : 'success'}>I/G = {a.igBit}: {a.cast}</Badge>
                <Badge tone={a.ulBit ? 'warning' : 'success'}>U/L = {a.ulBit}: {a.administration === 'universal' ? 'universal (OUI del fabricante)' : 'local'}</Badge>
              </div>
            </Card>
            <Card padding="md" title="OUI y NIC">
              <ResultRows items={[{ label: <Term id="oui">OUI (fabricante)</Term>, value: a.oui, note: a.ouiMeaningful ? 'Identifica al fabricante en el registro IEEE (no se consulta aquí).' : 'Sin un fabricante asociado para este tipo de dirección.' }, { label: 'NIC (parte del equipo)', value: a.nic }]} />
              {a.known && <p className={styles.muted}>{a.known.name}: {a.known.description}</p>}
            </Card>
            <Card padding="md" title="Octetos">
              <DataTable caption="Octetos de la MAC" dense rows={a.octets} rowKey={(r) => r.hex + r.binary + r.decimal} columns={[{ id: 'h', header: 'Hex', cell: (r) => r.hex, mono: true }, { id: 'd', header: 'Dec', cell: (r) => r.decimal, mono: true }, { id: 'b', header: 'Binario', cell: (r) => r.binary, mono: true }]} layout="table" />
            </Card>
            {a.eui64 && (
              <Card padding="md" title="EUI-64 e IPv6">
                <ResultRows items={[{ label: 'Interface ID', value: a.eui64.interfaceId }, { label: 'Link-local', value: a.eui64.linkLocal }]} />
                <SolutionSteps title="Cómo se forma" steps={a.eui64.steps} />
              </Card>
            )}
            {a.notes.length > 0 && <Callout tone="info"><ul className={styles.notes}>{a.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Callout>}
          </>
        )}
      </div>
    </div>
  );
}
