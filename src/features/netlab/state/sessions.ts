/**
 * Console sessions kept alive per device while the workspace is mounted, so switching devices (or closing the
 * panel) never loses a scrollback, the command history or a command that is still running.
 * Sessions come ONLY from `createConsoleSession`, whatever CLI the device runs.
 */
import type { ShellSession } from '@/shell/types';
import type { Simulator } from '@/sim/api';
import { createConsoleSession } from '@/sim/console';
import type { DeviceId } from '@/sim/types';

export interface SessionCache {
  /** The session of a device (created on first use), or null when the device does not exist. */
  get(deviceId: DeviceId): ShellSession | null;
  /** True when a session was already opened for the device. */
  has(deviceId: DeviceId): boolean;
  /** Close the session of one device (it was removed from the network). */
  drop(deviceId: DeviceId): void;
  /** Close the sessions of devices that no longer exist. */
  prune(): void;
  /** Close everything (workspace unmounted). */
  dispose(): void;
}

function close(session: ShellSession): void {
  try {
    session.interrupt?.();
    session.dispose?.();
  } catch {
    /* a faulty shell must not break the workspace */
  }
}

export function createSessionCache(sim: Simulator): SessionCache {
  const sessions = new Map<DeviceId, ShellSession>();
  return {
    get(deviceId) {
      const existing = sessions.get(deviceId);
      if (existing) return existing;
      if (!sim.getDevice(deviceId)) return null;
      let session: ShellSession | null = null;
      try {
        session = createConsoleSession(sim, deviceId);
      } catch (error) {
        console.error('[netlab] createConsoleSession failed', error);
      }
      if (session) sessions.set(deviceId, session);
      return session;
    },
    has: (deviceId) => sessions.has(deviceId),
    drop(deviceId) {
      const session = sessions.get(deviceId);
      if (!session) return;
      sessions.delete(deviceId);
      close(session);
    },
    prune() {
      for (const [deviceId, session] of sessions) {
        if (!sim.getDevice(deviceId)) {
          sessions.delete(deviceId);
          close(session);
        }
      }
    },
    dispose() {
      for (const session of sessions.values()) close(session);
      sessions.clear();
    },
  };
}
