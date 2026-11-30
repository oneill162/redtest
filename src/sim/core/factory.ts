/** Simulator factories (kept apart from index.ts so internal files can use them without import cycles). */
import type { Simulator, SimulatorFactory } from '../api';
import type { NetworkSnapshot, SimOptions } from '../types';
import type { SimModule } from './hooks';
import { clone } from './kernel';
import { builtinModules } from './modules';
import { NetworkSimulator, emptyState } from './simulator';

/** Extra knobs for tests and for experiments with kernel modules. */
export interface KernelSetup {
  /** Modules registered after the built-in ones. */
  modules?: SimModule[];
  /** Replace the built-in modules entirely (default: false). */
  replaceBuiltins?: boolean;
}

function moduleList(setup?: KernelSetup): SimModule[] {
  return [...(setup?.replaceBuiltins ? [] : builtinModules()), ...(setup?.modules ?? [])];
}

/** New empty network. */
export function createSimulator(options?: Partial<SimOptions>, setup?: KernelSetup): Simulator {
  return new NetworkSimulator(emptyState(options), moduleList(setup));
}

/** Restores a network saved with `Simulator.serialize()` (the snapshot itself is not modified). */
export function loadSimulator(snapshot: NetworkSnapshot, setup?: KernelSetup): Simulator {
  if (!snapshot || snapshot.format !== 'redlab-network' || snapshot.version !== 1 || !snapshot.state) {
    throw new Error('Not a RedLab network snapshot (format "redlab-network", version 1)');
  }
  return new NetworkSimulator(clone(snapshot.state), moduleList(setup));
}

export const simulatorFactory: SimulatorFactory = {
  create: (options) => createSimulator(options),
  load: (snapshot) => loadSimulator(snapshot),
};
