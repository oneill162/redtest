/**
 * What the learner can DO in the workspace. Components never call the simulator for topology changes directly:
 * they call these actions, which check permissions, run the multi-step flows (place, cable, move) and explain
 * failures in Spanish.
 *
 * To add a canvas tool: add its id to `Tool` (uiStore.ts), give it a button in toolbar/NetToolbar.tsx and
 * handle it in `tapDevice` / `tapLink` / `tapCanvas` below.
 */
import { confirm, toast } from '@/ui';
import { shortInterfaceName } from '@/sim';
import type { Simulator } from '@/sim/api';
import type { Device, DeviceId, LinkId, PortRef } from '@/sim/types';
import { getTerminalController } from '@/terminal';
import { describeStep } from '../anim/describe';
import type { PacketQueue } from '../anim/queue';
import { freeSpot, snapPoint, type Point } from '../canvas/geometry';
import type { NetLabPermissions } from '../types';
import { CABLE_LABEL, connectErrorText, downReasonText } from './messages';
import { countLinksOf, selectHostname, selectPositions } from './selectors';
import type { SessionCache } from './sessions';
import type { NetLabStore } from './uiStore';
import { stepVisible } from './useSimClock';

/** What actions need from the canvas (registered by Canvas.tsx once it is mounted). */
export interface CanvasView {
  fit(options?: { animate?: boolean }): void;
  /** World point at the centre of the visible canvas. */
  centre(): Point;
  /** Pan just enough to bring a world point into the visible area. */
  reveal(point: Point): void;
  /** Fits again when the learner has not moved the view since the last fit. Returns whether it did. */
  refitIfUntouched(): boolean;
}

export interface ActionDeps {
  sim: Simulator;
  store: NetLabStore;
  queue: PacketQueue;
  sessions: SessionCache;
  permissions: () => NetLabPermissions;
  view: () => CanvasView | null;
  /** The panel is the phone bottom sheet. */
  compact: () => boolean;
}

export interface NetLabActions {
  tapDevice(id: DeviceId): void;
  tapLink(id: LinkId): void;
  tapCanvas(world: Point): void;
  /** Drag: positions always go through the simulator. */
  moveDevice(id: DeviceId, world: Point): void;
  /** Adds a device of the model at `at` (default: the centre of the view), nudged off other devices. */
  placeModel(modelId: string, at?: Point): Device | null;
  /** Cable tool: a port was chosen in the port list. */
  pickPort(port: string): void;
  /** Start the cable tool with the first end already chosen (faceplate "connect from here"). */
  startCableFrom(ref: PortRef): void;
  removeDevice(id: DeviceId): Promise<boolean>;
  disconnect(id: LinkId): Promise<boolean>;
  togglePower(id: DeviceId): Promise<void>;
  fitView(): void;
  selectDevice(nameOrId: string | null, tab?: string): boolean;
  openTerminal(nameOrId: string): boolean;
  runCommand(nameOrId: string, line: string): Promise<void>;
  /** Step mode: run one visible step and animate it. */
  step(): void;
}

function portText(sim: Simulator, ref: PortRef): string {
  return `${selectHostname(sim, ref.deviceId)} ${shortInterfaceName(ref.port)}`;
}

export function createActions(deps: ActionDeps): NetLabActions {
  const { sim, store, queue, sessions } = deps;
  const ui = () => store.getState();

  const resolve = (nameOrId: string): Device | undefined => sim.getDevice(nameOrId) ?? sim.findDevice(nameOrId);

  const actions: NetLabActions = {
    tapDevice(id) {
      const state = ui();
      if (!sim.getDevice(id)) return;
      if (state.moving) {
        state.setMoving(null);
        state.select({ kind: 'device', id });
        return;
      }
      switch (state.tool) {
        case 'cable': {
          const step = state.cable;
          if (!step || step.stage === 'pick-a' || step.stage === 'port-a') state.setCable({ stage: 'port-a', deviceId: id });
          else state.setCable({ stage: 'port-b', a: step.a, deviceId: id });
          return;
        }
        case 'delete':
          void actions.removeDevice(id);
          return;
        case 'power':
          void actions.togglePower(id);
          return;
        case 'add':
          return; // a model is waiting for an empty spot
        default:
          state.select({ kind: 'device', id });
      }
    },

    tapLink(id) {
      const state = ui();
      if (!sim.state.links[id]) return;
      if (state.tool === 'delete') {
        void actions.disconnect(id);
        return;
      }
      if (state.tool === 'cable' || state.tool === 'add') return;
      if (state.moving) state.setMoving(null);
      state.select({ kind: 'link', id }, { tab: 'link' });
    },

    tapCanvas(world) {
      const state = ui();
      if (state.pendingModelId) {
        actions.placeModel(state.pendingModelId, world);
        return;
      }
      if (state.moving) {
        actions.moveDevice(state.moving, world);
        state.setMoving(null);
        return;
      }
      if (state.inspect) state.setInspect(null);
      if (state.tool === 'select' && state.selection) state.select(null);
    },

    moveDevice(id, world) {
      sim.moveDevice(id, snapPoint(world));
    },

    placeModel(modelId, at) {
      if (!deps.permissions().canEditTopology) return null;
      const model = sim.getModel(modelId);
      if (!model) return null;
      const wanted = at ?? deps.view()?.centre() ?? { x: 0, y: 0 };
      const position = freeSpot(wanted, selectPositions(sim));
      const device = sim.addDevice(modelId, { position });
      ui().select({ kind: 'device', id: device.id }, { openPanel: false });
      deps.view()?.reveal(position);
      return device;
    },

    pickPort(port) {
      const state = ui();
      const step = state.cable;
      if (!step) return;
      if (step.stage === 'port-a') {
        state.setCable({ stage: 'pick-b', a: { deviceId: step.deviceId, port } });
        return;
      }
      if (step.stage !== 'port-b') return;
      if (!deps.permissions().canEditTopology) return;
      const b: PortRef = { deviceId: step.deviceId, port };
      const result = sim.connect(step.a, b, state.cableType === 'auto' ? undefined : state.cableType);
      if (!result.ok) {
        toast.error(connectErrorText(result.error), { title: 'No se pudo conectar' });
        state.setCable({ stage: 'pick-b', a: step.a });
        return;
      }
      const link = result.value;
      const status = sim.linkStatus(link.id);
      const ends = `${portText(sim, link.a)} ↔ ${portText(sim, link.b)}`;
      if (status?.up) toast.success(`${ends} · ${CABLE_LABEL[link.cable]}`, { title: 'Cable conectado' });
      else toast.warning(`${ends}. ${downReasonText(status?.reason)}`, { title: 'Cable conectado, pero el enlace está down' });
      state.setCable({ stage: 'pick-a' });
    },

    startCableFrom(ref) {
      if (!deps.permissions().canEditTopology) return;
      const state = ui();
      state.setCable({ stage: 'pick-b', a: ref });
      // Let the canvas show through: the learner now taps the other device.
      if (deps.compact()) state.setPanelOpen(false);
    },

    async removeDevice(id) {
      if (!deps.permissions().canEditTopology) return false;
      const device = sim.getDevice(id);
      if (!device) return false;
      const cables = countLinksOf(sim, id);
      const accepted = await confirm({
        title: `¿Eliminar ${device.config.hostname}?`,
        message:
          cables === 0
            ? 'El equipo y su configuración se quitan de la red.'
            : `El equipo, su configuración y ${cables === 1 ? 'su cable' : `sus ${cables} cables`} se quitan de la red.`,
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (!accepted || !sim.getDevice(id)) return false;
      const state = ui();
      if (state.selection?.kind === 'device' && state.selection.id === id) state.select(null);
      if (state.selection?.kind === 'link' && !sim.state.links[state.selection.id]) state.select(null);
      sim.removeDevice(id);
      sessions.drop(id);
      const after = ui();
      if (after.selection?.kind === 'link' && !sim.state.links[after.selection.id]) after.select(null);
      return true;
    },

    async disconnect(id) {
      if (!deps.permissions().canEditTopology) return false;
      const link = sim.state.links[id];
      if (!link) return false;
      const accepted = await confirm({
        title: '¿Desconectar el cable?',
        message: `${portText(sim, link.a)} ↔ ${portText(sim, link.b)}`,
        confirmLabel: 'Desconectar',
        danger: true,
      });
      if (!accepted || !sim.state.links[id]) return false;
      const state = ui();
      if (state.selection?.kind === 'link' && state.selection.id === id) state.select(null);
      sim.disconnect(id);
      return true;
    },

    async togglePower(id) {
      if (!deps.permissions().canPower) return;
      const device = sim.getDevice(id);
      if (!device) return;
      if (device.powered) {
        const ios = sim.getModel(device.modelId)?.os === 'ios';
        const accepted = await confirm({
          title: `¿Apagar ${device.config.hostname}?`,
          message: ios
            ? 'Sus enlaces caen y se pierde lo que no esté guardado en la startup-config (copy running-config startup-config).'
            : 'Sus enlaces caen y sus servicios dejan de responder hasta que lo enciendas de nuevo.',
          confirmLabel: 'Apagar',
          danger: true,
        });
        if (!accepted) return;
      }
      const current = sim.getDevice(id);
      if (current) sim.setPower(id, !current.powered);
    },

    fitView() {
      deps.view()?.fit({ animate: true });
    },

    selectDevice(nameOrId, tab) {
      const state = ui();
      if (nameOrId === null) {
        state.select(null);
        return true;
      }
      const device = resolve(nameOrId);
      if (!device) return false;
      state.select({ kind: 'device', id: device.id }, { tab });
      deps.view()?.reveal(device.position);
      return true;
    },

    openTerminal(nameOrId) {
      const ok = actions.selectDevice(nameOrId, 'cli');
      if (ok && deps.compact() && ui().sheetSnap < 1) ui().setSheetSnap(1);
      return ok;
    },

    async runCommand(nameOrId, line) {
      const device = resolve(nameOrId);
      if (!device) return;
      actions.openTerminal(device.id);
      const session = sessions.get(device.id);
      if (!session) return;
      await getTerminalController(session).run(line);
    },

    step() {
      const state = ui();
      if (state.animMode !== 'step') state.setAnimMode('step');
      queue.beginStep();
      try {
        const result = stepVisible(sim);
        ui().setStepInfo(describeStep(result.events, (deviceId) => selectHostname(sim, deviceId)), sim.now);
      } catch (error) {
        console.error('[netlab] simulator failed while stepping', error);
        toast.error('La simulación encontró un error interno en este paso.');
      }
    },
  };
  return actions;
}
