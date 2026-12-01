/**
 * Panel tab registry — THE extension point for new panel tabs.
 *
 * To add a built-in tab for the selected device (GUI config forms, live tables, packet inspector…):
 *   1. write the component (it receives `PanelTabContext`: sim, deviceId, permissions, compact);
 *   2. add an entry to DEVICE_TABS below. Use `flush: true` when the content scrolls by itself.
 * Hosts add their own tabs at run time through <NetLab panelTabs={[…]}> (scope 'device' or 'global').
 */
import type { DeviceId } from '@/sim/types';
import type { NetLabPanelTab } from '../types';
import { CliTab } from './CliTab';
import { PhysicalTab } from './PhysicalTab';
import { SummaryTab } from './SummaryTab';

export interface BuiltInTabOptions {
  onCommand?: (deviceId: DeviceId, line: string) => void;
}

export const TAB_SUMMARY = 'summary';
export const TAB_PHYSICAL = 'physical';
export const TAB_CLI = 'cli';
export const TAB_LINK = 'link';

/** Tabs shown for a selected device, in order. */
export function deviceTabs(options: BuiltInTabOptions = {}): NetLabPanelTab[] {
  return [
    {
      id: TAB_SUMMARY,
      label: 'Resumen',
      icon: 'LayoutList',
      scope: 'device',
      render: ({ deviceId }) => (deviceId ? <SummaryTab deviceId={deviceId} /> : null),
    },
    {
      id: TAB_PHYSICAL,
      label: 'Físico',
      icon: 'EthernetPort',
      scope: 'device',
      render: ({ deviceId }) => (deviceId ? <PhysicalTab deviceId={deviceId} /> : null),
    },
    {
      id: TAB_CLI,
      label: 'CLI',
      icon: 'SquareTerminal',
      scope: 'device',
      flush: true,
      render: ({ deviceId }) => (deviceId ? <CliTab deviceId={deviceId} onCommand={options.onCommand} /> : null),
    },
  ];
}
