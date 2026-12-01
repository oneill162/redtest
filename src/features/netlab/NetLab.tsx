/**
 * <NetLab sim={…} /> — the reusable network workspace (canvas + toolbar + device panel + packet animation).
 * Embedded by the free sandbox, by guided labs and by maintenance incidents. See README.md in this folder.
 */
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { IconButton, Sheet, toast, useBreakpoint, Workspace } from '@/ui';
import { PacketQueue } from './anim/queue';
import { Canvas } from './canvas/Canvas';
import { Panel, PanelTitle } from './panel/Panel';
import { SelectionActions } from './panel/SelectionActions';
import { createActions, type CanvasView } from './state/actions';
import { createLedRegistry, NetLabContext, type NetLabContextValue } from './state/context';
import { createSessionCache } from './state/sessions';
import { createUiStore, FULL_SNAP } from './state/uiStore';
import { useClockDriver } from './state/useSimClock';
import { DevicePalette } from './toolbar/DevicePalette';
import { FlowBanner, StepBanner } from './toolbar/FlowBanner';
import { NetToolbar } from './toolbar/NetToolbar';
import { PortPicker } from './toolbar/PortPicker';
import { FULL_PERMISSIONS, type NetLabPanelTab, type NetLabPermissions, type NetLabProps } from './types';
import { cx, debounceWithMaxWait } from './util';
import styles from './NetLab.module.css';

/** Snap points of the phone bottom sheet (fractions of the screen): peek with the canvas visible, half, full for typing. */
export const SHEET_SNAPS = [0.42, 0.68, 0.94];

/** Width of the enlarged docked panel on desktop (the kit caps it at 60 % of the workspace): about 80 terminal columns. */
const WIDE_PANEL_PX = 760;

/** Below this viewport height the docked panel goes to the right even on tablet widths. */
const SHORT_SCREEN_PX = 520;

const NO_TABS: NetLabPanelTab[] = [];

function readPx(name: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback;
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

function useWindowHeight(): number {
  const [height, setHeight] = useState(() => (typeof window === 'undefined' ? 800 : window.innerHeight));
  useEffect(() => {
    const update = () => setHeight(window.innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return height;
}

export function NetLab({
  sim,
  permissions,
  panelTabs = NO_TABS,
  defaultTab,
  toolbarExtras,
  canvasOverlay,
  onChange,
  changeDebounceMs = 800,
  onSelectionChange,
  onCommand,
  autoPlay = true,
  initialMode = 'realtime',
  revealFaults = true,
  className,
  ref,
}: NetLabProps) {
  const breakpoint = useBreakpoint();
  const compact = breakpoint === 'phone';
  const hasGlobalTabs = panelTabs.some((tab) => tab.scope === 'global');

  // Everything below is created once per simulator: swapping `sim` resets the workspace.
  const store = useMemo(
    () => createUiStore({ animMode: initialMode, running: autoPlay, panelTab: defaultTab, panelOpen: hasGlobalTabs }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim],
  );
  const queue = useMemo(() => new PacketQueue({}, initialMode), [sim]); // eslint-disable-line react-hooks/exhaustive-deps
  const sessions = useMemo(() => createSessionCache(sim), [sim]);
  const leds = useMemo(() => createLedRegistry(), [sim]); // eslint-disable-line react-hooks/exhaustive-deps

  const merged = useMemo<NetLabPermissions>(
    () => ({ ...FULL_PERMISSIONS, ...permissions }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [permissions?.canEditTopology, permissions?.canConfigure, permissions?.canPower],
  );
  const permissionsRef = useRef(merged);
  permissionsRef.current = merged;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const viewRef = useRef<CanvasView | null>(null);
  const registerView = useCallback((view: CanvasView | null) => {
    viewRef.current = view;
  }, []);

  const actions = useMemo(
    () =>
      createActions({
        sim,
        store,
        queue,
        sessions,
        permissions: () => permissionsRef.current,
        view: () => viewRef.current,
        compact: () => compactRef.current,
      }),
    [sim, store, queue, sessions],
  );

  const running = useStore(store, (s) => s.running);
  const speed = useStore(store, (s) => s.speed);
  const selection = useStore(store, (s) => s.selection);
  const panelOpen = useStore(store, (s) => s.panelOpen);
  const sheetSnap = useStore(store, (s) => s.sheetSnap);
  const panelWide = useStore(store, (s) => s.panelWide);

  useClockDriver(sim, running, speed, {
    onError: () => {
      store.getState().setRunning(false);
      toast.error('La simulación se detuvo por un error interno. Puedes reanudarla desde la barra.');
    },
  });

  // Sessions die with the workspace.
  useEffect(() => () => sessions.dispose(), [sessions]);

  // Things can disappear without going through our actions (a host reset, a future CLI command): drop stale selection.
  useEffect(
    () =>
      sim.subscribe(() => {
        const current = store.getState().selection;
        if (current?.kind === 'device' && !sim.getDevice(current.id)) store.getState().select(null);
        else if (current?.kind === 'link' && !sim.state.links[current.id]) store.getState().select(null);
        sessions.prune();
      }),
    [sim, store, sessions],
  );

  // Debounced change notification (autosave).
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const wantsChanges = onChange !== undefined;
  useEffect(() => {
    if (!wantsChanges) return;
    const notify = debounceWithMaxWait(() => onChangeRef.current?.(sim), changeDebounceMs, changeDebounceMs * 4);
    const off = sim.subscribe(notify.call);
    return () => {
      off();
      notify.flush();
    };
  }, [sim, changeDebounceMs, wantsChanges]);

  const onSelectionRef = useRef(onSelectionChange);
  onSelectionRef.current = onSelectionChange;
  useEffect(
    () =>
      store.subscribe((state, previous) => {
        if (state.selection !== previous.selection) onSelectionRef.current?.(state.selection);
      }),
    [store],
  );

  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  const handleCommand = useCallback((deviceId: string, line: string) => onCommandRef.current?.(deviceId, line), []);

  useImperativeHandle(
    ref,
    () => ({
      selectDevice: (nameOrId) => actions.selectDevice(nameOrId),
      openTerminal: (nameOrId) => actions.openTerminal(nameOrId),
      runCommand: (nameOrId, line) => actions.runCommand(nameOrId, line),
      fitView: () => actions.fitView(),
      showTab: (tabId) => {
        store.getState().setPanelTab(tabId);
        store.getState().setPanelOpen(true);
      },
    }),
    [actions, store],
  );

  const hasPanelContent = selection !== null || hasGlobalTabs;
  const showPanel = panelOpen && hasPanelContent;

  const windowHeight = useWindowHeight();
  // A bottom dock would leave no canvas on a short screen (a phone held sideways): dock on the right there too.
  const dockRight = breakpoint === 'desktop' || windowHeight < SHORT_SCREEN_PX;

  // Phone: how much of the canvas the bottom sheet hides, so "fit" and "reveal" work on the visible part.
  const snapFraction = SHEET_SNAPS[Math.min(sheetSnap, SHEET_SNAPS.length - 1)] ?? SHEET_SNAPS[0]!;
  const insetBottom = compact && showPanel ? Math.round(snapFraction * Math.max(0, windowHeight - readPx('--shell-bottom-inset', 0) - readPx('--space-5', 24))) : 0;

  // Phone: when the sheet opens, closes or changes height, a view the learner has not touched is fitted to what
  // is left of the canvas; otherwise the selected device is kept visible above the sheet. At full height there is
  // no canvas left to arrange.
  useEffect(() => {
    const view = viewRef.current;
    if (!compact || !view || (showPanel && sheetSnap >= FULL_SNAP)) return;
    if (view.refitIfUntouched() || !showPanel || selection?.kind !== 'device') return;
    const device = sim.getDevice(selection.id);
    if (device) view.reveal(device.position);
  }, [sim, compact, showPanel, selection, sheetSnap, insetBottom]);

  const context = useMemo<NetLabContextValue>(
    () => ({ sim, store, actions, permissions: merged, revealFaults, queue, sessions, leds, breakpoint, compact }),
    [sim, store, actions, merged, revealFaults, queue, sessions, leds, breakpoint, compact],
  );

  const closePanel = () => store.getState().setPanelOpen(false);
  const globalLabel = panelTabs.find((tab) => tab.scope === 'global')?.label;

  const panelToggle = hasPanelContent ? (
    <IconButton
      icon={dockRight && !compact ? 'PanelRight' : 'PanelBottom'}
      label={showPanel ? 'Ocultar el panel' : 'Mostrar el panel'}
      pressed={showPanel}
      onClick={() => store.getState().setPanelOpen(!showPanel)}
      tooltip="bottom"
      data-testid="panel-toggle"
    />
  ) : null;

  return (
    <NetLabContext.Provider value={context}>
      <div className={cx(styles.host, className)} data-netlab="" data-breakpoint={breakpoint}>
        <Workspace
          className={styles.workspace}
          header={
            <>
              <NetToolbar extras={toolbarExtras} panelToggle={panelToggle} />
              <FlowBanner />
              <StepBanner />
            </>
          }
          panel={!compact && showPanel ? <Panel placement="dock" hostTabs={panelTabs} onCommand={handleCommand} /> : undefined}
          panelTitle={
            <div className={styles.dockTitle}>
              <span className={styles.dockTitleText}>
                <PanelTitle fallback={globalLabel} />
              </span>
              <SelectionActions />
              <IconButton
                icon={panelWide ? 'Minimize2' : 'Maximize2'}
                label={panelWide ? 'Reducir el panel' : 'Ampliar el panel'}
                pressed={panelWide}
                tooltip="bottom"
                onClick={() => store.getState().setPanelWide(!panelWide)}
                data-testid="panel-wide"
              />
              <IconButton icon="X" label="Cerrar el panel" tooltip={false} onClick={closePanel} />
            </div>
          }
          panelPosition={dockRight ? 'right' : 'bottom'}
          panelSize={panelWide ? WIDE_PANEL_PX : undefined}
          data-panel-wide={panelWide ? '' : undefined}
          panelOpen
        >
          <Canvas registerView={registerView} insetBottom={insetBottom} overlay={canvasOverlay} />
        </Workspace>

        {compact && (
          <Sheet
            open={showPanel}
            onClose={closePanel}
            title={<PanelTitle fallback={globalLabel} />}
            headerActions={<SelectionActions />}
            modal={false}
            layout="bottom"
            snapPoints={SHEET_SNAPS}
            snap={sheetSnap}
            onSnapChange={(index) => store.getState().setSheetSnap(index)}
          >
            <Panel placement="sheet" hostTabs={panelTabs} onCommand={handleCommand} />
          </Sheet>
        )}

        <DevicePalette />
        <PortPicker />
      </div>
    </NetLabContext.Provider>
  );
}
