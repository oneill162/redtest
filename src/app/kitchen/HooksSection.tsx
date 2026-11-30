import { useState } from 'react';
import {
  Button, Callout, Grid, IconButton, KeyValue, Row, Section, Stack, useBreakpoint, useDisclosure, useElementSize, useLocalState,
  useLongPress, useMediaQuery, usePanZoom, usePointerDrag, useReducedMotion,
} from '@/ui';
import styles from './Kitchen.module.css';

const BOUNDS = { x: 0, y: 0, width: 400, height: 240 };

function PanZoomDemo() {
  const pz = usePanZoom<SVGSVGElement>({ minScale: 0.3, maxScale: 5 });
  return (
    <Stack gap={2}>
      <svg className={styles.viewport} data-testid="panzoom" {...pz.viewportProps} style={{ ...pz.viewportProps.style }} role="img" aria-label="Mapa de ejemplo con tres equipos; arrastra para mover, rueda o pellizca para acercar">
        <g transform={pz.svgTransform} data-testid="panzoom-world">
          <rect x={0} y={0} width={400} height={240} className={styles.world} />
          <line x1={80} y1={120} x2={200} y2={60} className={styles.link} />
          <line x1={200} y1={60} x2={320} y2={120} className={styles.link} />
          {[[80, 120, 'PC1'], [200, 60, 'SW1'], [320, 120, 'SRV']].map(([x, y, n]) => (
            <g key={String(n)}>
              <circle cx={Number(x)} cy={Number(y)} r={22} className={styles.node} />
              <text x={Number(x)} y={Number(y) + 4} textAnchor="middle" className={styles.nodeText}>{String(n)}</text>
            </g>
          ))}
        </g>
      </svg>
      <Row gap={1}>
        <IconButton label="Acercar" icon="ZoomIn" onClick={() => pz.zoomBy(1.4)} />
        <IconButton label="Alejar" icon="ZoomOut" onClick={() => pz.zoomBy(1 / 1.4)} />
        <IconButton label="Ajustar a la vista" icon="Maximize" onClick={() => pz.fitTo(BOUNDS, { padding: 16 })} />
        <IconButton label="Restablecer" icon="RotateCcw" onClick={() => pz.reset()} />
        <span className={styles.readout} data-testid="panzoom-k">zoom {pz.transform.k.toFixed(2)}</span>
      </Row>
    </Stack>
  );
}

function DragDemo() {
  const [pos, setPos] = useState({ x: 16, y: 16 });
  const [log, setLog] = useState('Arrastra el cuadro');
  const drag = usePointerDrag({
    threshold: 3,
    onStart: () => setLog('start'),
    onMove: (i) => setPos((p) => ({ x: p.x + i.stepX, y: p.y + i.stepY })),
    onEnd: (i) => setLog(`end · ${i.pointerType} · Δ ${Math.round(i.dx)},${Math.round(i.dy)}`),
    onCancel: () => setLog('cancel'),
  });
  return (
    <Stack gap={2}>
      <div className={styles.dragArea}>
        <div className={styles.dragBox} data-testid="dragbox" style={{ left: pos.x, top: pos.y, ...drag.dragProps.style }} onPointerDown={drag.dragProps.onPointerDown}>
          PC
        </div>
      </div>
      <small aria-live="polite">{log}</small>
    </Stack>
  );
}

function LongPressDemo() {
  const [n, setN] = useState(0);
  const press = useLongPress(() => setN((v) => v + 1), { delay: 500 });
  return (
    <Row gap={3} align="center">
      <button type="button" className={styles.pressBtn} {...press} data-testid="longpress">Mantén presionado</button>
      <span>Disparos: {n}</span>
    </Row>
  );
}

function SizeDemo() {
  const [ref, size] = useElementSize<HTMLDivElement>();
  return (
    <div ref={ref} className={styles.sizeBox}>
      {Math.round(size.width)} × {Math.round(size.height)} px
    </div>
  );
}

export function HooksSection() {
  const breakpoint = useBreakpoint();
  const wide = useMediaQuery('(min-width: 1200px)');
  const reduced = useReducedMotion();
  const [count, setCount, resetCount] = useLocalState('kit:counter', 0);
  const disclosure = useDisclosure();
  return (
    <Stack gap={6}>
      <Section title="Estado del entorno" description="useBreakpoint, useMediaQuery y useReducedMotion.">
        <KeyValue divided items={[
          { label: 'useBreakpoint()', value: breakpoint, mono: true },
          { label: 'useMediaQuery(min-width: 1200px)', value: String(wide), mono: true },
          { label: 'useReducedMotion()', value: String(reduced), mono: true },
        ]} />
      </Section>
      <Section title="usePanZoom" description="Arrastra para mover; rueda del ratón o pellizco con dos dedos para acercar. La página sigue desplazándose fuera del recuadro.">
        <PanZoomDemo />
      </Section>
      <Grid min="md">
        <Section title="usePointerDrag"><DragDemo /></Section>
        <Section title="useLongPress"><LongPressDemo /></Section>
        <Section title="useElementSize"><SizeDemo /></Section>
        <Section title="useLocalState" description="Se conserva al recargar.">
          <Row gap={2} align="center">
            <Button variant="secondary" onClick={() => setCount((c) => c + 1)}>Sumar</Button>
            <span data-testid="counter">{count}</span>
            <Button variant="ghost" onClick={resetCount}>Reiniciar</Button>
          </Row>
        </Section>
        <Section title="useDisclosure">
          <Button variant="secondary" onClick={disclosure.toggle} aria-expanded={disclosure.isOpen}>{disclosure.isOpen ? 'Ocultar' : 'Mostrar'} detalle</Button>
          {disclosure.isOpen && <Callout tone="tip">Contenido plegable.</Callout>}
        </Section>
      </Grid>
    </Stack>
  );
}
