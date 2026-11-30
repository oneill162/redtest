import { useMemo } from 'react';
import { Badge, Callout, Card, DataTable, SegmentedControl, Stack } from '@/ui';
import type { ToolProps } from '../registry';
import { useToolQuery } from '../shared';
import { FlashQuiz } from './FlashQuiz';
import { OSI_LAYERS, OSI_MNEMONIC, TCPIP_LAYERS, generateLayerQuestions, layerByNumber } from './logic';
import styles from './net.module.css';

const DEFAULTS = { mode: 'explorar', l: '3' };
const makeCards = (seed: number) => generateLayerQuestions({ seed, count: 10, mode: 'mixed' });

export default function OsiTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = q.mode === 'quiz' ? 'quiz' : 'explorar';
  const layer = layerByNumber(Number(q.l)) ?? OSI_LAYERS[0];
  const tcp = useMemo(() => TCPIP_LAYERS.find((t) => t.id === layer.tcpipLayer), [layer]);
  const ordered = [...OSI_LAYERS].sort((a, b) => b.number - a.number);

  return (
    <Stack gap={4}>
      <SegmentedControl aria-label="Modo" fullWidth value={mode} onValueChange={(v) => set({ mode: v })} options={[{ value: 'explorar', label: 'Explorar capas' }, { value: 'quiz', label: '¿En qué capa?' }]} />
      {mode === 'quiz' ? (
        <FlashQuiz progressId="osi-layer-quiz" title="¿En qué capa?" make={makeCards} />
      ) : (
        <div className={`${styles.cols} ${styles.colsEven}`}>
          <Stack gap={3}>
            <div className={styles.layerStack} role="group" aria-label="Capas del modelo OSI">
              {ordered.map((l) => (
                <button key={l.number} type="button" className={styles.layerBtn} aria-pressed={l.number === layer.number} onClick={() => set({ l: String(l.number) })}>
                  <span className={styles.layerNum}>{l.number}</span>
                  <span>{l.name} <span className={styles.faint}>· {l.spanishName}</span></span>
                  <Badge size="sm">{l.pdu}</Badge>
                </button>
              ))}
            </div>
            <p className={styles.faint}>Memoria: {OSI_MNEMONIC.english}</p>
          </Stack>
          <div className={styles.results}>
            <Card padding="md" title={`Capa ${layer.number}: ${layer.name}`} description={layer.spanishName}>
              <Stack gap={3}>
                <p className={styles.muted}>{layer.description}</p>
                <p className={styles.muted}><b>PDU:</b> {layer.pdu} · <b>Direccionamiento:</b> {layer.addressing}</p>
                {tcp && <p className={styles.muted}><b>En TCP/IP:</b> capa {tcp.name} ({tcp.spanishName}), que agrupa las capas OSI {tcp.osiLayers.join(', ')}.</p>}
                <div><b>Equipos</b><div className={styles.tagList}>{layer.devices.map((d) => <Badge key={d}>{d}</Badge>)}</div></div>
                <div><b>Protocolos</b><div className={styles.tagList}>{layer.protocols.map((d) => <Badge key={d} tone="info" mono>{d}</Badge>)}</div></div>
              </Stack>
            </Card>
            <Callout tone="warning" title="Fallas típicas">
              <ul className={styles.notes}>{layer.typicalFaults.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </Callout>
            <Callout tone="tip" title="Qué comprobar">
              <ul className={styles.notes}>{layer.checks.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </Callout>
          </div>
        </div>
      )}
      {mode === 'explorar' && (
        <Card padding="md" title="Modelo TCP/IP frente a OSI">
          <DataTable
            caption="Capas TCP/IP"
            dense
            rows={TCPIP_LAYERS}
            rowKey={(r) => r.id}
            columns={[
              { id: 'n', header: 'TCP/IP', cell: (r) => r.name, stacked: 'title' },
              { id: 'o', header: 'Capas OSI', cell: (r) => r.osiLayers.join(', ') },
              { id: 'p', header: 'PDU', cell: (r) => r.pdu },
              { id: 'pr', header: 'Protocolos', cell: (r) => r.protocols.join(', ') },
            ]}
          />
        </Card>
      )}
    </Stack>
  );
}
