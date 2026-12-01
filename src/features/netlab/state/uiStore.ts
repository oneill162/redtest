/**
 * UI state of ONE <NetLab> instance (tool, selection, cable flow, panel, animation mode…).
 * A vanilla zustand store created per mount, so two workspaces on a page never share state.
 * Network data never lives here: it is read from the simulator (see simStore.ts / selectors.ts).
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { DropReason, FrameSummary } from '@/sim/api';
import type { DeviceId, LinkId, PortRef } from '@/sim/types';
import type { AnimMode } from '../anim/queue';
import { DEFAULT_SPEED } from './clock';
import type { CableChoice } from './selectors';

export type Tool = 'select' | 'add' | 'cable' | 'delete' | 'power';

export type Selection = { kind: 'device'; id: DeviceId } | { kind: 'link'; id: LinkId } | null;

/**
 * Cable tool, step by step:
 *  pick-a  → waiting for a tap on the first device
 *  port-a  → port list of that device is open
 *  pick-b  → first end chosen; waiting for the second device
 *  port-b  → port list of the second device is open
 */
export type CableStep =
  | { stage: 'pick-a' }
  | { stage: 'port-a'; deviceId: DeviceId }
  | { stage: 'pick-b'; a: PortRef }
  | { stage: 'port-b'; a: PortRef; deviceId: DeviceId };

/** What the inspection card shows: a frame in flight or a discarded one. */
export type Inspect =
  | { kind: 'frame'; frame: FrameSummary; from: PortRef; to: PortRef }
  | { kind: 'drop'; frame: FrameSummary; deviceId: DeviceId; port?: string; reason: DropReason; detail: string };

export interface StepInfo {
  seq: number;
  /** Spanish one-liner: "ARP · Who has 10.0.0.2? — PC1 → SW1". */
  text: string;
  /** Virtual time after the step. */
  time: number;
}

export interface NetLabUiState {
  tool: Tool;
  selection: Selection;
  panelOpen: boolean;
  /** Active panel tab id. */
  panelTab: string;
  /** Snap index of the phone bottom sheet. */
  sheetSnap: number;
  /** Docked panel (tablet / desktop) enlarged: room for an 80-column terminal or a wide table. */
  panelWide: boolean;
  paletteOpen: boolean;
  /** Add tool: model waiting to be placed with a tap on the canvas. */
  pendingModelId: string | null;
  cableType: CableChoice;
  cable: CableStep | null;
  /** "Mover" action: device waiting for a tap on its destination. */
  moving: DeviceId | null;
  animMode: AnimMode;
  running: boolean;
  speed: number;
  /** Too many frames to draw (broadcast storm). */
  storm: boolean;
  inspect: Inspect | null;
  legendOpen: boolean;
  /** Step mode: what the last "Siguiente" did (`seq` changes on every step, even an empty one). */
  stepInfo: StepInfo | null;

  setTool: (tool: Tool) => void;
  select: (selection: Selection, options?: { openPanel?: boolean; tab?: string }) => void;
  setPanelOpen: (open: boolean) => void;
  setPanelTab: (tab: string) => void;
  setSheetSnap: (index: number) => void;
  setPanelWide: (wide: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  setPendingModel: (modelId: string | null) => void;
  setCableType: (cable: CableChoice) => void;
  setCable: (step: CableStep | null) => void;
  setMoving: (deviceId: DeviceId | null) => void;
  setAnimMode: (mode: AnimMode) => void;
  setRunning: (running: boolean) => void;
  setSpeed: (speed: number) => void;
  setStorm: (storm: boolean) => void;
  setInspect: (inspect: Inspect | null) => void;
  setLegendOpen: (open: boolean) => void;
  setStepInfo: (text: string, time: number) => void;
  /** Leave any multi-step flow (placing, cabling, moving) and go back to the select tool. */
  cancelFlow: () => void;
}

export type NetLabStore = StoreApi<NetLabUiState>;

export interface UiStoreInit {
  animMode?: AnimMode;
  running?: boolean;
  panelTab?: string;
  panelOpen?: boolean;
}

export const DEFAULT_TAB = 'summary';

/** Snap indexes of the phone bottom sheet (see SHEET_SNAPS in NetLab.tsx): peek, half, full height for typing. */
export const PEEK_SNAP = 0;
export const HALF_SNAP = 1;
export const FULL_SNAP = 2;

export function createUiStore(init: UiStoreInit = {}): NetLabStore {
  const animMode = init.animMode ?? 'realtime';
  return createStore<NetLabUiState>((set, get) => ({
    tool: 'select',
    selection: null,
    panelOpen: init.panelOpen ?? false,
    panelTab: init.panelTab ?? DEFAULT_TAB,
    sheetSnap: 0,
    panelWide: false,
    paletteOpen: false,
    pendingModelId: null,
    cableType: 'auto',
    cable: null,
    moving: null,
    animMode,
    running: animMode === 'realtime' && (init.running ?? true),
    speed: DEFAULT_SPEED,
    storm: false,
    inspect: null,
    legendOpen: false,
    stepInfo: null,

    setTool: (tool) => {
      const current = get();
      if (tool === current.tool && tool !== 'add') {
        // Tapping the active tool again leaves it.
        if (tool !== 'select') get().cancelFlow();
        return;
      }
      set({
        tool,
        moving: null,
        pendingModelId: null,
        paletteOpen: tool === 'add',
        cable: tool === 'cable' ? { stage: 'pick-a' } : null,
      });
    },

    select: (selection, options = {}) => {
      const current = get();
      const same =
        selection === current.selection ||
        (selection !== null && current.selection !== null && selection.kind === current.selection.kind && selection.id === current.selection.id);
      const next: Partial<NetLabUiState> = {};
      if (!same) {
        next.selection = selection;
        next.moving = null;
      }
      if (selection && options.openPanel !== false) {
        next.panelOpen = true;
        // Phone sheet: typing in the CLI leaves it at full height. Something newly selected (or a panel that
        // comes back after a canvas flow) must not hide the canvas: a new thing peeks, the same thing sits at half.
        const ceiling = same || current.panelOpen ? HALF_SNAP : PEEK_SNAP;
        if (current.sheetSnap > ceiling && (!same || !current.panelOpen)) next.sheetSnap = ceiling;
      }
      if (options.tab) next.panelTab = options.tab;
      if (Object.keys(next).length > 0) set(next);
    },

    setPanelOpen: (panelOpen) => set({ panelOpen }),
    setPanelTab: (panelTab) => set({ panelTab }),
    setSheetSnap: (sheetSnap) => set({ sheetSnap }),
    setPanelWide: (panelWide) => set({ panelWide }),
    setPaletteOpen: (paletteOpen) => {
      const current = get();
      // Closing the palette without choosing a model leaves the add tool.
      if (!paletteOpen && current.tool === 'add' && current.pendingModelId === null) set({ paletteOpen, tool: 'select' });
      else set({ paletteOpen });
    },
    setPendingModel: (pendingModelId) => set({ pendingModelId, paletteOpen: false, tool: pendingModelId ? 'add' : 'select' }),
    setCableType: (cableType) => set({ cableType }),
    setCable: (cable) => set({ cable, tool: cable ? 'cable' : get().tool === 'cable' ? 'select' : get().tool, moving: null, pendingModelId: null }),
    setMoving: (moving) => set({ moving, tool: 'select', cable: null, pendingModelId: null }),
    setAnimMode: (animMode) => {
      if (animMode === get().animMode) return;
      set({ animMode, running: animMode === 'realtime', storm: false, inspect: null, stepInfo: null });
    },
    setRunning: (running) => set({ running }),
    setSpeed: (speed) => set({ speed }),
    setStorm: (storm) => {
      if (storm !== get().storm) set({ storm });
    },
    setInspect: (inspect) => set({ inspect }),
    setLegendOpen: (legendOpen) => set({ legendOpen }),
    setStepInfo: (text, time) => set({ stepInfo: { seq: (get().stepInfo?.seq ?? 0) + 1, text, time }, inspect: null }),
    cancelFlow: () => set({ tool: 'select', cable: null, moving: null, pendingModelId: null, paletteOpen: false }),
  }));
}
