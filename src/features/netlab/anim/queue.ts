/**
 * Packet animation queue (pure, no DOM, no timers).
 *
 * The simulator reports frames on its virtual clock, where a hop takes about a millisecond. People cannot follow
 * that, so the queue re-times them on the REAL clock:
 *
 *  - 'realtime': every `frame-tx` becomes a flight of fixed length (`pulseMs`). A frame that leaves a device right
 *    after another frame of the same conversation arrived there is chained: it starts when that arrival finishes,
 *    so a ping is seen hopping PC → switch → router instead of flashing on every link at once.
 *  - 'step': the clock is paused and the UI calls `sim.step()`. Everything one step emitted starts together and
 *    stays parked at its destination until the next step (`beginStep`).
 *
 * At most `maxActive` flights exist at a time; what does not fit is counted and raises the storm flag.
 */
import type { DropReason, FrameSummary, ProtocolLabel, SimEvent } from '@/sim/api';
import type { DeviceId, LinkId, PortRef } from '@/sim/types';

export type AnimMode = 'realtime' | 'step';

export interface Flight {
  /** Unique within the queue (stable DOM key). */
  key: number;
  linkId: LinkId;
  from: PortRef;
  to: PortRef;
  protocol: ProtocolLabel;
  frame: FrameSummary;
  /** Real-clock timestamps (same time base as the `now` passed to push/frame). */
  startAt: number;
  endAt: number;
  /** Step mode: keep the shape at its destination after `endAt` until the next step. */
  hold: boolean;
}

export interface DropMark {
  key: number;
  deviceId: DeviceId;
  port?: string;
  reason: DropReason;
  /** English detail from the kernel. */
  detail: string;
  frame: FrameSummary;
  /** Real-clock time at which the mark appears and disappears. */
  at: number;
  until: number;
}

export interface QueueOptions {
  /** Real duration of one hop in 'realtime' mode. */
  pulseMs: number;
  /** Real duration of one hop in 'step' mode. */
  stepPulseMs: number;
  /** Cap on simultaneous flights (pending + in flight). */
  maxActive: number;
  /** Two events of one conversation are chained when at most this much VIRTUAL time separates arrival and departure. */
  chainWindowMs: number;
  /** A chained flight never waits longer than this (keeps the picture from drifting far behind the clock). */
  maxLagMs: number;
  /** How long a drop mark stays in 'realtime' mode. */
  dropHoldMs: number;
  /** How long the storm flag stays up after the last overflow / storm event. */
  stormHoldMs: number;
  /** Cap on drop marks kept at a time. */
  maxDrops: number;
}

export const DEFAULT_QUEUE_OPTIONS: QueueOptions = {
  pulseMs: 520,
  stepPulseMs: 700,
  maxActive: 36,
  chainWindowMs: 20,
  maxLagMs: 2600,
  dropHoldMs: 3200,
  stormHoldMs: 1800,
  maxDrops: 24,
};

export interface ActiveFlight {
  flight: Flight;
  /** Progress 0…1 from the transmitting end to the receiving end. */
  t: number;
}

export interface QueueFrame {
  /** Flights to draw now, oldest first. */
  flights: ActiveFlight[];
  /** Flights that started since the previous frame (blink the transmitting LED). */
  started: Flight[];
  /** Flights that reached their destination since the previous frame (blink the receiving LED). */
  arrived: Flight[];
  /** Drop marks to draw now. */
  drops: DropMark[];
  storm: boolean;
  /** Nothing to draw and nothing pending: the render loop may sleep. */
  idle: boolean;
}

interface Arrival {
  endAt: number;
  /** Virtual time at which the frame reaches the device. */
  virtualAt: number;
}

export class PacketQueue {
  readonly options: QueueOptions;
  private modeValue: AnimMode;
  private flights: Flight[] = [];
  private drops: DropMark[] = [];
  private readonly startedKeys = new Set<number>();
  private readonly arrivedKeys = new Set<number>();
  /** Latest arrival per conversation and device: `${traceId}|${deviceId}`. */
  private readonly arrivals = new Map<string, Arrival>();
  /** Flight carrying a given frame copy, to time the drop mark of a frame discarded on arrival. */
  private readonly byFrameId = new Map<number, Flight>();
  private stormUntil = Number.NEGATIVE_INFINITY;
  private seq = 0;
  /** Flights refused by the cap since the queue was created / cleared. */
  overflow = 0;

  constructor(options: Partial<QueueOptions> = {}, mode: AnimMode = 'realtime') {
    this.options = { ...DEFAULT_QUEUE_OPTIONS, ...options };
    this.modeValue = mode;
  }

  get mode(): AnimMode {
    return this.modeValue;
  }

  /** Switching mode drops whatever was being drawn. */
  setMode(mode: AnimMode): void {
    if (mode === this.modeValue) return;
    this.modeValue = mode;
    this.clear();
  }

  /** Number of flights pending or in flight. */
  get size(): number {
    return this.flights.length;
  }

  clear(): void {
    this.flights = [];
    this.drops = [];
    this.startedKeys.clear();
    this.arrivedKeys.clear();
    this.arrivals.clear();
    this.byFrameId.clear();
    this.stormUntil = Number.NEGATIVE_INFINITY;
    this.overflow = 0;
  }

  /** Step mode: call right before `sim.step()`. Removes the flights and marks of the previous step. */
  beginStep(): void {
    this.flights = [];
    this.drops = [];
    this.startedKeys.clear();
    this.arrivedKeys.clear();
    this.arrivals.clear();
    this.byFrameId.clear();
  }

  /** Feed one simulator event. `now` is the real clock (performance.now()). Events other than frames/storms are ignored. */
  push(event: SimEvent, now: number): void {
    if (event.type === 'frame-tx') this.pushFlight(event, now);
    else if (event.type === 'frame-drop') this.pushDrop(event, now);
    else if (event.type === 'storm') this.stormUntil = now + this.options.stormHoldMs;
  }

  private pushFlight(event: Extract<SimEvent, { type: 'frame-tx' }>, now: number): void {
    const { options } = this;
    const step = this.modeValue === 'step';
    if (this.flights.length >= options.maxActive) {
      this.overflow++;
      this.stormUntil = now + options.stormHoldMs;
      return;
    }
    let startAt = now;
    if (!step) {
      const previous = this.arrivals.get(`${event.frame.traceId}|${event.from.deviceId}`);
      if (previous && previous.endAt > now && event.time - previous.virtualAt <= options.chainWindowMs) {
        startAt = Math.min(previous.endAt, now + options.maxLagMs);
      }
    }
    const flight: Flight = {
      key: ++this.seq,
      linkId: event.linkId,
      from: event.from,
      to: event.to,
      protocol: event.frame.protocol,
      frame: event.frame,
      startAt,
      endAt: startAt + (step ? options.stepPulseMs : options.pulseMs),
      hold: step,
    };
    // Keep the list ordered by start time (ties keep arrival order).
    let at = this.flights.length;
    while (at > 0 && this.flights[at - 1]!.startAt > startAt) at--;
    this.flights.splice(at, 0, flight);
    this.byFrameId.set(event.frame.id, flight);
    this.arrivals.set(`${event.frame.traceId}|${event.to.deviceId}`, { endAt: flight.endAt, virtualAt: event.time + event.durationMs });
  }

  private pushDrop(event: Extract<SimEvent, { type: 'frame-drop' }>, now: number): void {
    const { options } = this;
    const step = this.modeValue === 'step';
    let at = now;
    if (!step) {
      const carrier = this.byFrameId.get(event.frame.id);
      if (carrier && carrier.endAt > now) {
        // Discarded on (or instead of) arrival: show the mark when the drawing gets there.
        at = carrier.endAt;
      } else if (!carrier) {
        const previous = this.arrivals.get(`${event.frame.traceId}|${event.deviceId}`);
        if (previous && previous.endAt > now && event.time - previous.virtualAt <= options.chainWindowMs) {
          at = Math.min(previous.endAt, now + options.maxLagMs);
        }
      }
    }
    this.drops.push({
      key: ++this.seq,
      deviceId: event.deviceId,
      port: event.port,
      reason: event.reason,
      detail: event.detail,
      frame: event.frame,
      at,
      until: step ? Number.POSITIVE_INFINITY : at + options.dropHoldMs,
    });
    if (this.drops.length > options.maxDrops) this.drops.splice(0, this.drops.length - options.maxDrops);
  }

  /** What to draw at real time `now`. Finished flights and expired marks are forgotten. */
  frame(now: number): QueueFrame {
    const flights: ActiveFlight[] = [];
    const started: Flight[] = [];
    const arrived: Flight[] = [];
    const kept: Flight[] = [];
    for (const flight of this.flights) {
      const begun = flight.startAt <= now;
      const done = flight.endAt <= now;
      if (begun && !this.startedKeys.has(flight.key)) {
        this.startedKeys.add(flight.key);
        started.push(flight);
      }
      if (done && !this.arrivedKeys.has(flight.key)) {
        this.arrivedKeys.add(flight.key);
        arrived.push(flight);
      }
      if (done && !flight.hold) {
        this.startedKeys.delete(flight.key);
        this.arrivedKeys.delete(flight.key);
        if (this.byFrameId.get(flight.frame.id) === flight) this.byFrameId.delete(flight.frame.id);
        continue;
      }
      kept.push(flight);
      if (begun) {
        const span = flight.endAt - flight.startAt;
        flights.push({ flight, t: done || span <= 0 ? 1 : (now - flight.startAt) / span });
      }
    }
    this.flights = kept;

    if (kept.length === 0 && this.arrivals.size > 0) {
      // Nothing in flight: old arrivals can no longer delay anything.
      for (const [key, arrival] of this.arrivals) if (arrival.endAt <= now) this.arrivals.delete(key);
    }

    this.drops = this.drops.filter((drop) => drop.until > now);
    const drops = this.drops.filter((drop) => drop.at <= now);
    const storm = now < this.stormUntil;
    return {
      flights,
      started,
      arrived,
      drops,
      storm,
      idle: this.flights.every((f) => f.hold && f.endAt <= now) && this.drops.every((d) => d.until === Number.POSITIVE_INFINITY && d.at <= now) && !storm,
    };
  }
}
