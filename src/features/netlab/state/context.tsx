/** Everything the parts of one <NetLab> share. */
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { Breakpoint } from '@/ui';
import type { Simulator } from '@/sim/api';
import type { PacketQueue } from '../anim/queue';
import type { NetLabPermissions } from '../types';
import type { NetLabActions } from './actions';
import type { SessionCache } from './sessions';
import type { NetLabStore, NetLabUiState } from './uiStore';

/** Elements of the canvas the animation layer blinks without going through React. */
export interface LedRegistry {
  /** Key: `${linkId}|${deviceId}|${port}`. */
  set(key: string, element: SVGElement | null): void;
  get(key: string): SVGElement | undefined;
}

export function ledKey(linkId: string, deviceId: string, port: string): string {
  return `${linkId}|${deviceId}|${port}`;
}

export function createLedRegistry(): LedRegistry {
  const elements = new Map<string, SVGElement>();
  return {
    set(key, element) {
      if (element) elements.set(key, element);
      else elements.delete(key);
    },
    get: (key) => elements.get(key),
  };
}

export interface NetLabContextValue {
  sim: Simulator;
  store: NetLabStore;
  actions: NetLabActions;
  permissions: NetLabPermissions;
  revealFaults: boolean;
  queue: PacketQueue;
  sessions: SessionCache;
  leds: LedRegistry;
  breakpoint: Breakpoint;
  /** Phone layout: the panel is a bottom sheet. */
  compact: boolean;
}

export const NetLabContext = createContext<NetLabContextValue | null>(null);

export function useNetLab(): NetLabContextValue {
  const value = useContext(NetLabContext);
  if (!value) throw new Error('useNetLab must be used inside <NetLab>');
  return value;
}

/** Subscribe to a slice of the workspace UI state. Return primitives or stable references. */
export function useUi<T>(selector: (state: NetLabUiState) => T): T {
  return useStore(useNetLab().store, selector);
}
