import { useMemo } from 'react';
import { Badge, Callout, Card, DataTable, Field, SearchInput, SegmentedControl, Select, Stack } from '@/ui';
import type { ToolProps } from '../registry';
import { useToolQuery } from '../shared';
import { FlashQuiz } from './FlashQuiz';
import { PORT_ENTRIES, PORT_RANGES, generatePortFlashcards, portRangeOf, type PortEntry, type PortTag } from './logic';
import styles from './net.module.css';

const TAGS: Record<PortTag, string> = {
  web: 'Web', email: 'Correo', 'remote-access': 'Acceso remoto', 'file-transfer': 'Transferencia de archivos', 'name-resolution': 'Resolución de nombres',
  addressing: 'Direccionamiento', directory: 'Directorio', database: 'Bases de datos', management: 'Gestión', routing: 'Enrutamiento',
  'voice-video': 'Voz y video', security: 'Seguridad', time: 'Hora', messaging: 'Mensajería', insecure: 'Sin cifrado',
};
const DEFAULTS = { mode: 'lista', s: '', tag: '' };
const makeCards = (seed: number) => generatePortFlashcards({ seed, count: 10, direction: 'mixed' });

export default function PortsTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = q.mode === 'tarjetas' ? 'tarjetas' : 'lista';
  const rows = useMemo(() => {
    const s = q.s.trim().toLowerCase();
    return PORT_ENTRIES.filter(
      (e) => (!q.tag || e.tags.includes(q.tag as PortTag)) && (!s || String(e.port) === s || e.name.toLowerCase().includes(s) || e.purpose.toLowerCase().includes(s) || e.transport.includes(s)),
    );
  }, [q.s, q.tag]);
  const num = /^\d+$/.test(q.s.trim()) ? Number(q.s.trim()) : null;
  const range = num !== null ? portRangeOf(num) : null;

  return (
    <Stack gap={4}>
      <SegmentedControl aria-label="Modo" fullWidth value={mode} onValueChange={(v) => set({ mode: v })} options={[{ value: 'lista', label: 'Referencia' }, { value: 'tarjetas', label: 'Flashcards' }]} />
      {mode === 'tarjetas' ? (
        <FlashQuiz progressId="ports-flashcards" title="Puertos y protocolos" make={makeCards} />
      ) : (
        <>
          <div className={styles.pair}>
            <Field label="Buscar">
              <SearchInput value={q.s} onValueChange={(v) => set({ s: v })} placeholder="443, ssh, correo…" aria-label="Buscar puerto o protocolo" inputMode="search" />
            </Field>
            <Field label="Categoría">
              <Select value={q.tag} onValueChange={(v) => set({ tag: v })} options={(Object.keys(TAGS) as PortTag[]).map((t) => ({ value: t, label: TAGS[t] }))} placeholder="Todas" />
            </Field>
          </div>
          {range && <Callout tone="info" title={`Puerto ${num}: ${range.name}`}>{range.text}</Callout>}
          <DataTable<PortEntry>
            caption="Puertos y protocolos"
            rows={rows}
            rowKey={(r) => `${r.port}-${r.transport}-${r.name}`}
            dense
            empty="Ningún puerto coincide."
            columns={[
              { id: 'p', header: 'Puerto', cell: (r) => r.port, mono: true, align: 'end', sortable: true, sortValue: (r) => r.port },
              { id: 't', header: 'Transporte', cell: (r) => r.transport.toUpperCase(), mono: true },
              { id: 'n', header: 'Protocolo', cell: (r) => <strong>{r.name}</strong>, stacked: 'title', sortable: true, sortValue: (r) => r.name },
              { id: 'd', header: 'Para qué sirve', cell: (r) => r.purpose },
              { id: 's', header: 'Alternativa segura', cell: (r) => (r.secureAlternative ? <Badge tone="success">{r.secureAlternative}</Badge> : '—') },
            ]}
          />
          <Card padding="md" title="Rangos de puertos">
            <ul className={styles.notes}>{PORT_RANGES.map((r) => <li key={r.id}><b>{r.from}–{r.to}</b> · {r.name}: {r.text}</li>)}</ul>
          </Card>
        </>
      )}
    </Stack>
  );
}
