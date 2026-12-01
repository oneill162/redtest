/** Public types of the network workspace. */
import type { ReactNode, Ref } from 'react';
import type { IconLike } from '@/ui';
import type { Simulator } from '@/sim/api';
import type { DeviceId, LinkId } from '@/sim/types';
import type { AnimMode } from './anim/queue';

export interface NetLabPermissions {
  /** Add / remove devices and plug / unplug cables. */
  canEditTopology: boolean;
  /** Change device configuration from GUI forms (the CLI is governed by the device itself). */
  canConfigure: boolean;
  /** Use the power button of devices. */
  canPower: boolean;
}

export const FULL_PERMISSIONS: NetLabPermissions = { canEditTopology: true, canConfigure: true, canPower: true };

/** What a panel tab receives when it renders. */
export interface PanelTabContext {
  sim: Simulator;
  /** Selected device, when the tab is device-scoped. */
  deviceId: DeviceId | null;
  permissions: NetLabPermissions;
  /** The panel is the phone bottom sheet (less room, on-screen keyboard). */
  compact: boolean;
}

/**
 * A tab of the side panel.
 *  - scope 'device': shown while a device is selected (after Resumen / Físico / CLI).
 *  - scope 'global': always available, also with nothing selected (lab instructions, incident brief…).
 */
export interface NetLabPanelTab {
  id: string;
  label: string;
  icon?: IconLike;
  scope: 'device' | 'global';
  /** Small counter or mark after the label. */
  badge?: ReactNode;
  /** The content manages its own scrolling and wants no padding (terminals, tables). */
  flush?: boolean;
  render: (context: PanelTabContext) => ReactNode;
}

export interface NetLabHandle {
  /** Select a device (by id or hostname) and show its panel. Pass null to clear the selection. Returns false when it does not exist. */
  selectDevice(nameOrId: string | null): boolean;
  /** Select the device and open its CLI tab. */
  openTerminal(nameOrId: string): boolean;
  /** Open the device's CLI and type + run a command there. Resolves when the command has finished. */
  runCommand(nameOrId: string, line: string): Promise<void>;
  /** Show the whole network. */
  fitView(): void;
  /** Activate a panel tab by id ('summary' | 'physical' | 'cli' | a host tab id). */
  showTab(tabId: string): void;
}

export interface NetLabProps {
  /** The network. Created by the host (createSimulator / loadSimulator); the workspace drives its clock. */
  sim: Simulator;
  /** Default: everything allowed. Missing keys are allowed too. */
  permissions?: Partial<NetLabPermissions>;
  /** Extra panel tabs supplied by the host (see NetLabPanelTab). */
  panelTabs?: NetLabPanelTab[];
  /** Global tab to show first when nothing is selected (defaults to the first global tab). */
  defaultTab?: string;
  /** Extra controls at the end of the toolbar (save, reset, check…). */
  toolbarExtras?: ReactNode;
  /** Content drawn over the bottom-left corner of the canvas, above the phone sheet (lab progress chip, incident timer…). */
  canvasOverlay?: ReactNode;
  /** Called after the network changed, debounced. Use it to autosave `sim.serialize()`. */
  onChange?: (sim: Simulator) => void;
  /** Debounce of `onChange` in ms (default 800). Continuous traffic still reports at least every 4× this value. */
  changeDebounceMs?: number;
  /** Called when the selection changes. */
  onSelectionChange?: (selection: { kind: 'device'; id: DeviceId } | { kind: 'link'; id: LinkId } | null) => void;
  /** Called after each CLI command finished on a device (guided labs check progress here). */
  onCommand?: (deviceId: DeviceId, line: string) => void;
  /** Start with the clock running (default true). */
  autoPlay?: boolean;
  /** Initial animation mode (default 'realtime'). */
  initialMode?: AnimMode;
  /**
   * false hides the truth about damaged cables (maintenance incidents): a cut cable is just "down".
   * Default true.
   */
  revealFaults?: boolean;
  className?: string;
  ref?: Ref<NetLabHandle>;
}
