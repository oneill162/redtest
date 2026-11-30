/**
 * Layer 1: carrier, speed/duplex negotiation, cable faults and the wire itself (frame transmission and arrival).
 */
import type { CableType, Device, DeviceKind, InterfaceConfig, Link, LinkStatus, PortMedia, PortRef, PortSpec } from '../types';
import { getModel, portSpec } from './catalog';
import type { Kernel } from './kernel';
import { flushPortMacs, portInput } from './l2';
import { frameSize, summarizeFrame, type EthFrame } from './packets';

/** Share of frames lost on a degraded cable / on a duplex-mismatched link. */
export const DEGRADED_LOSS = 0.35;
export const DUPLEX_MISMATCH_LOSS = 0.15;
/** Fraction of the intermittent period during which the link is up. */
export const INTERMITTENT_UP_SHARE = 0.7;

export function cableMedia(cable: CableType): PortMedia {
  if (cable === 'fiber') return 'fiber';
  if (cable === 'console') return 'console';
  return 'copper';
}

/** Speeds a port can run at, lowest first. */
export function supportedSpeeds(spec: PortSpec): number[] {
  if (spec.media === 'fiber') return spec.speedMbps === 10000 ? [1000, 10000] : [spec.speedMbps];
  return [10, 100, 1000, 10000].filter((s) => s <= spec.speedMbps);
}

function speedCandidates(spec: PortSpec, cfg: InterfaceConfig | undefined): number[] {
  const all = supportedSpeeds(spec);
  if (!cfg || cfg.speed === 'auto') return all;
  return all.includes(cfg.speed) ? [cfg.speed] : [];
}

/** MDI class: switches are MDI-X, everything else is MDI. Like classes need a crossover cable. */
function mdiClass(kind: DeviceKind): 'mdix' | 'mdi' {
  return kind === 'switch' ? 'mdix' : 'mdi';
}

/** Cable a technician would pick for two copper ports when auto-MDIX cannot be trusted. */
export function properCopperCable(a: DeviceKind, b: DeviceKind): CableType {
  return mdiClass(a) === mdiClass(b) ? 'copper-crossover' : 'copper-straight';
}

/** True while an intermittent link is in the "down" part of its cycle. */
export function isFlapDown(now: number, periodMs: number): boolean {
  const period = Math.max(2, Math.floor(periodMs));
  const upMs = Math.max(1, Math.floor(period * INTERMITTENT_UP_SHARE));
  return now % period >= upMs;
}

/** Next instant at which an intermittent link changes phase. */
export function nextFlapBoundary(now: number, periodMs: number): number {
  const period = Math.max(2, Math.floor(periodMs));
  const upMs = Math.max(1, Math.floor(period * INTERMITTENT_UP_SHARE));
  const start = Math.floor(now / period) * period;
  return now % period < upMs ? start + upMs : start + period;
}

export function findInterface(dev: Device, name: string): InterfaceConfig | undefined {
  return dev.config.interfaces.find((i) => i.name === name);
}

export function computeLinkStatus(k: Kernel, link: Link): LinkStatus {
  const devA = k.state.devices[link.a.deviceId];
  const devB = k.state.devices[link.b.deviceId];
  if (!devA || !devB) return { up: false, reason: 'device-off' };
  const modelA = getModel(devA.modelId);
  const modelB = getModel(devB.modelId);
  const specA = modelA && portSpec(modelA, link.a.port);
  const specB = modelB && portSpec(modelB, link.b.port);
  if (!specA || !specB) return { up: false, reason: 'cable-media' };

  const media = cableMedia(link.cable);
  if (specA.media !== media || specB.media !== media) return { up: false, reason: 'cable-media' };
  if (!devA.powered || !devB.powered) return { up: false, reason: 'device-off' };
  if (media === 'console') return { up: true };

  const cfgA = findInterface(devA, link.a.port);
  const cfgB = findInterface(devB, link.b.port);
  const rtA = devA.runtime.ports[link.a.port];
  const rtB = devB.runtime.ports[link.b.port];
  if (cfgA?.shutdown || cfgB?.shutdown) return { up: false, reason: 'admin-down' };
  if (rtA?.errDisabled || rtB?.errDisabled) return { up: false, reason: 'err-disabled' };
  if (link.fault === 'cut') return { up: false, reason: 'cable-cut' };
  if (link.fault === 'intermittent' && isFlapDown(k.now, k.state.options.intermittentPeriodMs)) return { up: false, reason: 'flapping' };
  if (media === 'copper' && k.state.options.strictCabling && link.cable !== properCopperCable(devA.kind, devB.kind)) {
    return { up: false, reason: 'cable-type' };
  }

  const speedsB = speedCandidates(specB, cfgB);
  const common = speedCandidates(specA, cfgA).filter((s) => speedsB.includes(s));
  if (common.length === 0) return { up: false, reason: 'speed-mismatch' };
  const speedMbps = Math.max(...common);

  const wantA = cfgA?.duplex ?? 'auto';
  const wantB = cfgB?.duplex ?? 'auto';
  let duplexA: 'full' | 'half';
  let duplexB: 'full' | 'half';
  if (wantA === 'auto' && wantB === 'auto') {
    duplexA = 'full';
    duplexB = 'full';
  } else if (wantA === 'auto') {
    // The forced end does not negotiate, so the auto end only detects the speed and falls back to half duplex.
    duplexA = 'half';
    duplexB = wantB as 'full' | 'half';
  } else if (wantB === 'auto') {
    duplexA = wantA;
    duplexB = 'half';
  } else {
    duplexA = wantA;
    duplexB = wantB;
  }
  const duplexMismatch = duplexA !== duplexB;
  const status: LinkStatus = { up: true, speedMbps, duplexA, duplexB, duplexMismatch };
  if (duplexMismatch || link.fault === 'degraded') status.lossy = true;
  return status;
}

/**
 * Recomputes the carrier of every link and mirrors it into the port runtime.
 * Emits `link-state` on transitions and cleans what a lost carrier invalidates (dynamic MACs, STP port state).
 */
export function reconcileLinks(k: Kernel): void {
  const next = new Map<string, { status: LinkStatus; side: 'a' | 'b' }>();
  let flapping = false;
  for (const link of Object.values(k.state.links)) {
    const status = computeLinkStatus(k, link);
    const prev = k.linkStatus.get(link.id);
    const prevUp = prev ? prev.up : (k.state.devices[link.a.deviceId]?.runtime.ports[link.a.port]?.linkUp ?? false);
    k.linkStatus.set(link.id, status);
    if (prevUp !== status.up) k.emit({ type: 'link-state', time: k.now, linkId: link.id, up: status.up });
    next.set(k.portKey(link.a), { status, side: 'a' });
    next.set(k.portKey(link.b), { status, side: 'b' });
    if (link.fault === 'intermittent') flapping = true;
  }
  for (const id of [...k.linkStatus.keys()]) if (!k.state.links[id]) k.linkStatus.delete(id);

  for (const dev of Object.values(k.state.devices)) {
    for (const rt of Object.values(dev.runtime.ports)) {
      const entry = next.get(k.portKey({ deviceId: dev.id, port: rt.name }));
      const status = entry?.status;
      const up = !!status?.up && dev.powered;
      const wasUp = rt.linkUp;
      rt.linkUp = up;
      rt.protocolUp = up;
      if (up && status?.speedMbps !== undefined) {
        rt.negotiatedSpeedMbps = status.speedMbps;
        rt.negotiatedDuplex = entry!.side === 'a' ? status.duplexA : status.duplexB;
        rt.duplexMismatch = !!status.duplexMismatch;
      } else {
        delete rt.negotiatedSpeedMbps;
        delete rt.negotiatedDuplex;
        delete rt.duplexMismatch;
      }
      if (!up && status?.reason) rt.downReason = status.reason;
      else delete rt.downReason;
      if (wasUp !== up) {
        k.touch();
        if (!up) {
          flushPortMacs(k, dev, rt.name);
          delete rt.secureMacs;
          delete rt.stp;
        }
      }
    }
  }
  if (flapping) k.ensureTick('l1', nextFlapBoundary(k.now, k.state.options.intermittentPeriodMs));
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic value in [0, 1) for the n-th frame of a link (no global PRNG: traffic elsewhere cannot shift the pattern). */
export function lossRoll(linkId: string, n: number): number {
  let x = (fnv1a(linkId) + Math.imul(n, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 0x100000000;
}

/** Puts a frame on the wire of a physical port. The copy gets its own frame id. */
export function transmit(k: Kernel, dev: Device, portName: string, frame: EthFrame): void {
  const rt = dev.runtime.ports[portName];
  const linkId = k.portLinks.get(k.portKey({ deviceId: dev.id, port: portName }));
  const link = linkId ? k.state.links[linkId] : undefined;
  const status = linkId ? k.linkStatus.get(linkId) : undefined;
  const out: EthFrame = { ...frame, id: k.nextFrameId() };
  if (!rt || !link || !status?.up || link.cable === 'console' || !dev.powered) {
    k.drop(dev, portName, 'link-down', `no carrier on ${portName}`, out);
    return;
  }
  const from: PortRef = { deviceId: dev.id, port: portName };
  const to: PortRef = link.a.deviceId === dev.id && link.a.port === portName ? link.b : link.a;
  const size = frameSize(out);
  rt.counters.txFrames++;
  rt.counters.txBytes += size;
  rt.lastTxAt = k.now;
  k.touch();

  let lost: 'cable-fault' | 'duplex-mismatch' | undefined;
  if (status.lossy) {
    const engine = k.engine;
    const n = (engine.linkFrames[link.id] = (engine.linkFrames[link.id] ?? 0) + 1);
    const rate = link.fault === 'degraded' ? DEGRADED_LOSS : DUPLEX_MISMATCH_LOSS;
    if (lossRoll(link.id, n) < rate) lost = link.fault === 'degraded' ? 'cable-fault' : 'duplex-mismatch';
  }
  const delay = Math.max(0, k.state.options.linkDelayMs);
  if (k.wantsFrames()) {
    k.emit({ type: 'frame-tx', time: k.now, linkId: link.id, from, to: { ...to }, durationMs: delay, frame: summarizeFrame(out) });
  }
  const id = link.id;
  k.schedule(delay, () => arrive(k, id, from, to, out, lost), !out.background);
}

function arrive(k: Kernel, linkId: string, from: PortRef, to: PortRef, frame: EthFrame, lost: 'cable-fault' | 'duplex-mismatch' | undefined): void {
  const dev = k.state.devices[to.deviceId];
  if (!dev) return;
  const link = k.state.links[linkId];
  const status = k.linkStatus.get(linkId);
  const rt = dev.runtime.ports[to.port];
  if (!link || !status?.up || !dev.powered || !rt) {
    k.drop(dev, rt ? to.port : undefined, dev.powered ? 'link-down' : 'device-off', 'the link went down while the frame was in transit', frame);
    return;
  }
  if (lost) {
    rt.counters.errors++;
    if (lost === 'duplex-mismatch') {
      const sender = k.state.devices[from.deviceId]?.runtime.ports[from.port];
      if (sender) sender.counters.errors++;
      k.drop(dev, to.port, 'duplex-mismatch', 'late collision: the two ends of the link disagree on duplex', frame);
    } else {
      k.drop(dev, to.port, 'cable-fault', 'CRC error: frame corrupted by a damaged cable', frame);
    }
    return;
  }
  rt.counters.rxFrames++;
  rt.counters.rxBytes += frameSize(frame);
  rt.lastRxAt = k.now;
  k.touch();
  if (k.wantsFrames()) k.emit({ type: 'frame-rx', time: k.now, at: { ...to }, frame: summarizeFrame(frame) });
  portInput(k, dev, to.port, frame);
}
