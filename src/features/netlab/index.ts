/**
 * Network workspace — public entry point. See README.md.
 *
 *   import { NetLab, type NetLabHandle } from '@/features/netlab';
 *   <NetLab ref={lab} sim={sim} onChange={(s) => save(s.serialize())} />
 */
export { NetLab, SHEET_SNAPS } from './NetLab';
export { FULL_PERMISSIONS } from './types';
export type { NetLabHandle, NetLabPanelTab, NetLabPermissions, NetLabProps, PanelTabContext } from './types';

// Hooks for screens that observe or drive a simulator themselves (labs, maintenance monitor, panel tabs).
export { createSelectorSnapshot, useSimSelector, useSimVersion } from './state/simStore';
export { stepVisible, useClockDriver, useSimClock, type SimClock, type SimClockOptions, type StepResult } from './state/useSimClock';
export { formatSimTime, frameAdvance, MAX_FRAME_MS, SPEEDS } from './state/clock';
export { useNetLab, useUi } from './state/context';
export * from './state/selectors';
export { CABLE_LABEL, connectErrorText, downReasonText, DROP_REASON_TEXT, INTERFACE_STATUS_LABEL, LINK_STATE_LABEL } from './state/messages';
export type { AnimMode } from './anim/queue';
export type { Selection, Tool } from './state/uiStore';
