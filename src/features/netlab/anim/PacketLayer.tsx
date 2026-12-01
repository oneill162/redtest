/**
 * Packet animation layer. One <g> inside the zoomed world group; everything in it is created and moved
 * imperatively from a requestAnimationFrame loop, so no React render happens per animation frame.
 * The loop sleeps while the queue has nothing to move.
 */
import { useEffect, useRef } from 'react';
import type { LinkId } from '@/sim/types';
import styles from '../canvas/Canvas.module.css';
import { linkGeometry, linkPath, NODE, pairSlots, pointAlong, type LinkGeometry, type PairSlot } from '../canvas/geometry';
import { ledKey, useNetLab } from '../state/context';
import { selectLinkBend, selectLinkPairs } from '../state/selectors';
import { tokenMs } from '../util';
import type { DropMark, Flight } from './queue';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, className: string | undefined, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  if (className) element.setAttribute('class', className);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
  return element;
}

interface FlightElements {
  group: SVGGElement;
  /** Travelling shape (or, with reduced motion, the static label at the middle of the link). */
  shape: SVGGElement;
  /** Reduced motion only: the highlighted link. */
  flash: SVGPathElement | null;
}

export function PacketLayer({ reducedMotion }: { reducedMotion: boolean }) {
  const { sim, queue, store, leds } = useNetLab();
  const rootRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const flights = new Map<number, FlightElements>();
    const drops = new Map<number, SVGGElement>();
    const blinkTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const blinkMs = tokenMs('--dur-fast', 120);
    let raf = 0;

    // Layout facts shared with LinkLine (parallel slots, detours), recomputed at most once per simulator version.
    let slotsVersion = -1;
    let slots = new Map<LinkId, PairSlot>();
    const bends = new Map<LinkId, number>();
    const geometryOf = (linkId: LinkId): { geometry: LinkGeometry; aDevice: string; aPort: string } | null => {
      const link = sim.state.links[linkId];
      if (!link) return null;
      const a = sim.state.devices[link.a.deviceId];
      const b = sim.state.devices[link.b.deviceId];
      if (!a || !b) return null;
      if (slotsVersion !== sim.version) {
        slots = pairSlots(selectLinkPairs(sim));
        bends.clear();
        slotsVersion = sim.version;
      }
      let bend = bends.get(linkId);
      if (bend === undefined) {
        bend = selectLinkBend(sim, linkId);
        bends.set(linkId, bend);
      }
      return { geometry: linkGeometry(a.position, b.position, { ...slots.get(linkId), bend }), aDevice: link.a.deviceId, aPort: link.a.port };
    };

    const blink = (key: string) => {
      const element = leds.get(key);
      if (!element) return;
      element.setAttribute('data-blink', '');
      const previous = blinkTimers.get(key);
      if (previous) clearTimeout(previous);
      blinkTimers.set(
        key,
        setTimeout(() => {
          blinkTimers.delete(key);
          leds.get(key)?.removeAttribute('data-blink');
        }, blinkMs),
      );
    };

    const createFlight = (flight: Flight): FlightElements => {
      const group = svg('g', styles.packet, { 'data-proto': flight.protocol, 'data-flight': flight.key });
      const label = flight.protocol;
      const width = Math.max(26, label.length * 6.4 + 10);
      const shape = svg('g', undefined);
      shape.append(
        svg('rect', styles.packetHit, { x: -22, y: -22, width: 44, height: 44 }),
        svg('rect', styles.packetBody, { x: -width / 2, y: -8, width, height: 16, rx: 4 }),
      );
      const text = svg('text', styles.packetText);
      text.textContent = label;
      shape.append(text);
      let flash: SVGPathElement | null = null;
      if (reducedMotion) {
        flash = svg('path', styles.flash);
        group.append(flash);
      }
      group.append(shape);
      const title = svg('title', undefined);
      title.textContent = `${flight.protocol}: ${flight.frame.info}`;
      group.append(title);
      group.addEventListener('click', (event) => {
        event.stopPropagation();
        store.getState().setInspect({ kind: 'frame', frame: flight.frame, from: flight.from, to: flight.to });
      });
      root.append(group);
      return { group, shape, flash };
    };

    const createDrop = (drop: DropMark): SVGGElement => {
      const group = svg('g', styles.dropMark, { 'data-drop': drop.key, role: 'button', 'aria-label': `Trama descartada: ${drop.reason}` });
      group.append(
        svg('circle', styles.dropHit, { r: 22 }),
        svg('circle', styles.dropDisc, { r: 9 }),
        svg('path', styles.dropCross, { d: 'M-3.5-3.5l7 7M3.5-3.5l-7 7' }),
      );
      group.addEventListener('click', (event) => {
        event.stopPropagation();
        store.getState().setInspect({ kind: 'drop', frame: drop.frame, deviceId: drop.deviceId, port: drop.port, reason: drop.reason, detail: drop.detail });
      });
      root.append(group);
      return group;
    };

    const placeDrop = (element: SVGGElement, drop: DropMark) => {
      const device = sim.state.devices[drop.deviceId];
      if (!device) {
        element.setAttribute('display', 'none');
        return;
      }
      let x = device.position.x - NODE.width / 2 + 2;
      let y = device.position.y - NODE.height / 2 - 2;
      if (drop.port) {
        const hit = sim.getLinkAt({ deviceId: drop.deviceId, port: drop.port });
        const located = hit ? geometryOf(hit.link.id) : null;
        if (hit && located) {
          const atA = located.aDevice === drop.deviceId && located.aPort === drop.port;
          const reach = Math.min(0.5, 18 / Math.max(1, located.geometry.length));
          const point = pointAlong(located.geometry, atA ? reach : 1 - reach);
          x = point.x;
          y = point.y;
        }
      }
      element.removeAttribute('display');
      element.setAttribute('transform', `translate(${x} ${y})`);
    };

    const render = (now: number) => {
      raf = 0;
      const frame = queue.frame(now);

      for (const flight of frame.started) blink(ledKey(flight.linkId, flight.from.deviceId, flight.from.port));
      for (const flight of frame.arrived) blink(ledKey(flight.linkId, flight.to.deviceId, flight.to.port));

      const seen = new Set<number>();
      for (const { flight, t } of frame.flights) {
        const located = geometryOf(flight.linkId);
        if (!located) continue;
        seen.add(flight.key);
        const elements = flights.get(flight.key) ?? createFlight(flight);
        flights.set(flight.key, elements);
        const { geometry } = located;
        const forward = located.aDevice === flight.from.deviceId && located.aPort === flight.from.port;
        if (elements.flash) {
          elements.flash.setAttribute('d', linkPath(geometry));
          elements.shape.setAttribute('transform', `translate(${geometry.mid.x} ${geometry.mid.y})`);
        } else {
          // Stop a little short of the LED so a parked frame does not hide it.
          const eased = 0.06 + t * 0.88;
          const point = pointAlong(geometry, forward ? eased : 1 - eased);
          elements.shape.setAttribute('transform', `translate(${point.x} ${point.y})`);
        }
      }
      for (const [key, elements] of flights) {
        if (seen.has(key)) continue;
        elements.group.remove();
        flights.delete(key);
      }

      const seenDrops = new Set<number>();
      for (const drop of frame.drops) {
        seenDrops.add(drop.key);
        let element = drops.get(drop.key);
        if (!element) {
          element = createDrop(drop);
          drops.set(drop.key, element);
        }
        placeDrop(element, drop);
      }
      for (const [key, element] of drops) {
        if (seenDrops.has(key)) continue;
        element.remove();
        drops.delete(key);
      }

      store.getState().setStorm(frame.storm);
      if (!frame.idle) raf = requestAnimationFrame(render);
    };

    const wake = () => {
      if (!raf) raf = requestAnimationFrame(render);
    };

    queue.setMode(store.getState().animMode);
    const offEvents = sim.onEvent((event) => {
      if (event.type !== 'frame-tx' && event.type !== 'frame-drop' && event.type !== 'storm') return;
      queue.push(event, performance.now());
      wake();
    });
    // Parked shapes must follow a device that is being moved, and disappear with a removed link.
    const offSim = sim.subscribe(() => {
      if (flights.size > 0 || drops.size > 0) wake();
    });
    const offStore = store.subscribe((state, previous) => {
      if (state.animMode !== previous.animMode) queue.setMode(state.animMode);
      if (state.animMode !== previous.animMode || state.stepInfo !== previous.stepInfo) wake();
    });
    wake();

    return () => {
      offEvents();
      offSim();
      offStore();
      if (raf) cancelAnimationFrame(raf);
      for (const timer of blinkTimers.values()) clearTimeout(timer);
      for (const key of blinkTimers.keys()) leds.get(key)?.removeAttribute('data-blink');
      root.replaceChildren();
      queue.clear();
    };
  }, [sim, queue, store, leds, reducedMotion]);

  return <g ref={rootRef} data-layer="packets" />;
}
