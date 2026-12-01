/**
 * Workspace toolbar: canvas tools, view, simulation controls and the virtual clock.
 * One row on desktop; two compact rows on phones and tablets (tools on top, simulation below).
 *
 * To add a canvas tool: add its id to `Tool` (state/uiStore.ts), a button here, and its behaviour in
 * `tapDevice` / `tapLink` / `tapCanvas` (state/actions.ts).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Button, IconButton, SegmentedControl, Spacer, Toolbar, ToolbarGroup, ToolbarSeparator, type SegmentOption } from '@/ui';
import type { AnimMode } from '../anim/queue';
import { formatSimTime, nextSpeed, speedLabel } from '../state/clock';
import { useNetLab, useUi } from '../state/context';
import type { Tool } from '../state/uiStore';
import styles from './Toolbar.module.css';

const MODES: SegmentOption<AnimMode>[] = [
  { value: 'realtime', label: 'Tiempo real', icon: 'Activity' },
  { value: 'step', label: 'Paso a paso', icon: 'StepForward' },
];

/** Virtual time. Written straight into the DOM: the clock moves every frame and must not re-render React. */
export function SimTime({ precision }: { precision: 1 | 3 }) {
  const { sim, store } = useNetLab();
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let raf = 0;
    let shown = '';
    const paint = () => {
      const text = formatSimTime(sim.now, precision);
      if (text !== shown && ref.current) {
        shown = text;
        ref.current.textContent = text;
      }
    };
    const loop = () => {
      paint();
      raf = store.getState().running ? requestAnimationFrame(loop) : 0;
    };
    const wake = () => {
      paint();
      if (!raf && store.getState().running) raf = requestAnimationFrame(loop);
    };
    wake();
    const offStore = store.subscribe(wake);
    const offSim = sim.subscribe(paint);
    return () => {
      offStore();
      offSim();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [sim, store, precision]);

  return (
    <span className={styles.clock} role="timer" aria-label="Tiempo de la simulación" title="Tiempo virtual de la simulación" data-testid="sim-time">
      <span ref={ref}>{formatSimTime(sim.now, precision)}</span>
    </span>
  );
}

export function NetToolbar({ extras, panelToggle }: { extras?: ReactNode; panelToggle?: ReactNode }) {
  const { permissions, actions, store, breakpoint } = useNetLab();
  const tool = useUi((s) => s.tool);
  const mode = useUi((s) => s.animMode);
  const running = useUi((s) => s.running);
  const speed = useUi((s) => s.speed);
  const desktop = breakpoint === 'desktop';
  const phone = breakpoint === 'phone';
  const state = store.getState;

  const toolButton = (id: Tool, icon: string, label: string) => (
    <IconButton key={id} icon={icon} label={label} pressed={tool === id} onClick={() => state().setTool(id)} tooltip="bottom" data-tool={id} />
  );

  const tools = (
    <ToolbarGroup label="Herramientas del lienzo">
      {toolButton('select', 'MousePointer2', 'Seleccionar y mover')}
      {permissions.canEditTopology && toolButton('add', 'Plus', 'Añadir equipo')}
      {permissions.canEditTopology && toolButton('cable', 'Cable', 'Conectar un cable')}
      {permissions.canEditTopology && toolButton('delete', 'Trash', 'Eliminar equipos o cables')}
      {permissions.canPower && toolButton('power', 'Power', 'Encender o apagar equipos')}
      <ToolbarSeparator />
      <IconButton icon="Maximize" label="Ajustar la red a la vista" onClick={() => actions.fitView()} tooltip="bottom" data-tool="fit" />
    </ToolbarGroup>
  );

  const simulation = (
    <ToolbarGroup label="Simulación">
      <SegmentedControl<AnimMode>
        size="sm"
        aria-label="Modo de animación"
        options={MODES}
        value={mode}
        iconOnly={phone}
        onValueChange={(value) => state().setAnimMode(value)}
      />
      {mode === 'realtime' ? (
        <>
          <IconButton
            icon={running ? 'Pause' : 'Play'}
            label={running ? 'Pausar la simulación' : 'Reanudar la simulación'}
            onClick={() => state().setRunning(!running)}
            tooltip="bottom"
            data-testid="sim-play"
          />
          <Button
            size="sm"
            variant="ghost"
            className={styles.speed}
            aria-label={`Velocidad ${speedLabel(speed)}. Toca para cambiarla.`}
            onClick={() => state().setSpeed(nextSpeed(speed))}
            data-testid="sim-speed"
          >
            {speedLabel(speed)}
          </Button>
        </>
      ) : (
        <Button size="sm" variant="primary" icon="StepForward" onClick={() => actions.step()} data-testid="sim-next">
          Siguiente
        </Button>
      )}
    </ToolbarGroup>
  );

  if (desktop) {
    return (
      <Toolbar aria-label="Herramientas de la red" data-testid="netlab-toolbar">
        {tools}
        <ToolbarSeparator />
        {simulation}
        <SimTime precision={3} />
        <Spacer />
        {extras}
        {panelToggle}
      </Toolbar>
    );
  }
  return (
    <div data-testid="netlab-toolbar">
      <Toolbar aria-label="Herramientas de la red" dense>
        {tools}
        <Spacer />
        {panelToggle}
      </Toolbar>
      <Toolbar aria-label="Simulación" dense className={styles.secondRow}>
        {simulation}
        <SimTime precision={phone ? 1 : 3} />
        <Spacer />
        {extras}
      </Toolbar>
    </div>
  );
}
