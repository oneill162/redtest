/**
 * The network canvas: an SVG with pan / wheel / pinch zoom (usePanZoom), a dotted grid, links, devices and the
 * packet layer, plus the HTML overlays that float over it.
 *
 * Layers inside the zoomed <g>, bottom to top: links → devices → packets. Devices and links are memoised
 * components that read their own slice of the simulator, so panning and zooming re-render only this file.
 */
import { useCallback, useEffect, useId, useMemo, useRef, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { fitBounds, IconButton, Popover, usePanZoom, useReducedMotion, worldToScreen } from '@/ui';
import { PacketLayer } from '../anim/PacketLayer';
import type { CanvasView } from '../state/actions';
import { useNetLab, useUi } from '../state/context';
import { deepEqual, selectDeviceIds, selectLinkIds, selectLinkPairs, selectPositions, shallowEqual } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import { DeviceNode, type DragAbortRegistry } from './DeviceNode';
import { contentBounds, NODE, pairSlots } from './geometry';
import { Legend } from './Legend';
import { LinkLine } from './LinkLine';
import { EmptyHint, InspectCard, StormNotice } from './Overlays';
import styles from './Canvas.module.css';

export interface CanvasProps {
  /** Hands the imperative view API (fit, centre, reveal) to the workspace. */
  registerView: (view: CanvasView | null) => void;
  /** Pixels at the bottom of the canvas hidden by the phone bottom sheet. */
  insetBottom: number;
  /** Host content for the bottom-left corner. */
  overlay?: ReactNode;
}

const MIN_SCALE = 0.3;
const MAX_SCALE = 3;
const GRID = 24;
/** From this zoom on, interface names are drawn next to every link end. */
const DETAIL_SCALE = 0.85;
const DEFAULT_SLOT = { index: 0, count: 1, orientation: 1 as const };

function onDraggableNode(event: ReactPointerEvent): boolean {
  return Boolean((event.target as Element | null)?.closest?.('[data-node-drag]'));
}

export function Canvas({ registerView, insetBottom, overlay }: CanvasProps) {
  const { sim, actions, compact } = useNetLab();
  const reducedMotion = useReducedMotion();
  const gridId = `netgrid-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const deviceIds = useSimSelector(sim, selectDeviceIds, shallowEqual);
  const linkIds = useSimSelector(sim, selectLinkIds, shallowEqual);
  const pairs = useSimSelector(sim, selectLinkPairs, deepEqual);
  const slots = useMemo(() => pairSlots(pairs), [pairs]);

  const tool = useUi((s) => s.tool);
  const placing = useUi((s) => s.pendingModelId !== null || s.moving !== null);
  const legendOpen = useUi((s) => s.legendOpen);
  const setLegendOpen = useUi((s) => s.setLegendOpen);

  /** Set while a two-finger gesture hands every touch to the pan/zoom hook, wherever it landed. */
  const pinching = useRef(false);
  const pz = usePanZoom<SVGSVGElement>({
    minScale: MIN_SCALE,
    maxScale: MAX_SCALE,
    // A press on a draggable device moves the device, not the canvas (unless it is part of a pinch).
    shouldStart: (event) => pinching.current || !onDraggableNode(event),
  });
  const pzRef = useRef(pz);
  pzRef.current = pz;
  const getScale = useCallback(() => pzRef.current.transform.k, []);

  // Two fingers always mean "zoom", even when one of them landed on a device: the device drag is called off
  // (the device goes back where it was) and both touches are given to the pan/zoom gesture.
  const dragAbort = useMemo<DragAbortRegistry>(() => new Set(), []);
  const touches = useRef(new Map<number, ReactPointerEvent<SVGSVGElement>>());
  const touchCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => touchCleanup.current?.(), []);
  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType !== 'touch') {
      pz.viewportProps.onPointerDown(event);
      return;
    }
    const active = touches.current;
    if (!touchCleanup.current) {
      const release = (native: PointerEvent) => {
        active.delete(native.pointerId);
        if (active.size === 0) touchCleanup.current?.();
      };
      window.addEventListener('pointerup', release, true);
      window.addEventListener('pointercancel', release, true);
      touchCleanup.current = () => {
        window.removeEventListener('pointerup', release, true);
        window.removeEventListener('pointercancel', release, true);
        active.clear();
        touchCleanup.current = null;
      };
    }
    const earlier = [...active.values()];
    active.set(event.pointerId, event);
    if (earlier.length === 0) {
      pz.viewportProps.onPointerDown(event);
      return;
    }
    for (const abort of dragAbort) abort();
    pinching.current = true;
    try {
      // Fingers that went down on a device were ignored by the pan/zoom hook: hand them over now.
      for (const first of earlier) if (onDraggableNode(first)) pz.viewportProps.onPointerDown(first);
      pz.viewportProps.onPointerDown(event);
    } finally {
      pinching.current = false;
    }
  };

  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportRef = pz.viewportProps.ref;
  const setSvg = useCallback(
    (node: SVGSVGElement | null) => {
      svgRef.current = node;
      viewportRef(node);
    },
    [viewportRef],
  );
  const insetRef = useRef(insetBottom);
  insetRef.current = insetBottom;
  const compactRef = useRef(compact);
  compactRef.current = compact;

  /**
   * True from a "fit" until the learner moves the view (pan, pinch, wheel, zoom buttons) or a device is revealed.
   * While it holds, the network is fitted again whenever the visible area changes (panel, phone sheet, rotation).
   */
  const pristine = useRef(false);

  const view = useMemo<CanvasView>(() => {
    const visible = () => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return null;
      return { rect, height: Math.max(rect.height * 0.35, rect.height - insetRef.current) };
    };
    return {
      fit(options = {}) {
        const area = visible();
        const bounds = contentBounds(selectPositions(sim));
        if (!area || !bounds) return;
        // Less margin on small canvases (phone, landscape phone) so the network keeps a readable size.
        const padding = Math.max(20, Math.min(compactRef.current ? 32 : 64, Math.min(area.rect.width, area.height) * 0.14));
        const next = fitBounds(bounds, { width: area.rect.width, height: area.height }, { padding, min: MIN_SCALE, max: 1.25 });
        pristine.current = true;
        pzRef.current.setTransform(next, { animate: options.animate });
      },
      refitIfUntouched() {
        if (!pristine.current) return false;
        this.fit({ animate: true });
        return true;
      },
      centre() {
        const area = visible();
        if (!area) return { x: 0, y: 0 };
        return pzRef.current.toWorld(area.rect.left + area.rect.width / 2, area.rect.top + area.height / 2);
      },
      reveal(point) {
        const area = visible();
        if (!area) return;
        const transform = pzRef.current.transform;
        const screen = worldToScreen(transform, point);
        const marginX = NODE.width * transform.k * 0.5 + 16;
        const marginY = NODE.height * transform.k * 0.5 + 28;
        let dx = 0;
        let dy = 0;
        if (screen.x < marginX) dx = marginX - screen.x;
        else if (screen.x > area.rect.width - marginX) dx = area.rect.width - marginX - screen.x;
        if (screen.y < marginY) dy = marginY - screen.y;
        else if (screen.y > area.height - marginY) dy = area.height - marginY - screen.y;
        if (dx === 0 && dy === 0) return;
        pristine.current = false;
        pzRef.current.setTransform({ x: transform.x + dx, y: transform.y + dy, k: transform.k }, { animate: true });
      },
    };
  }, [sim]);

  useEffect(() => {
    registerView(view);
    return () => registerView(null);
  }, [registerView, view]);

  // Show the whole network when the workspace opens (after the first layout).
  useEffect(() => {
    const frame = requestAnimationFrame(() => view.fit());
    return () => cancelAnimationFrame(frame);
  }, [view]);

  // The canvas changes size when the docked panel opens, closes or grows, and when the device rotates. An untouched
  // view is fitted again; a view the learner arranged keeps its centre.
  useEffect(() => {
    const node = svgRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    let size: { width: number; height: number } | null = null;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box || box.width === 0 || box.height === 0) return;
      const previous = size;
      size = { width: box.width, height: box.height };
      if (!previous || (previous.width === box.width && previous.height === box.height)) return;
      const current = pzRef.current.transform;
      if (pristine.current) {
        view.fit();
        return;
      }
      pzRef.current.setTransform({ x: current.x + (box.width - previous.width) / 2, y: current.y + (box.height - previous.height) / 2, k: current.k });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [view]);

  // Any gesture of the learner on the view ends the "fitted" state.
  const gesturing = pz.isGesturing;
  useEffect(() => {
    if (gesturing) pristine.current = false;
  }, [gesturing]);
  const zoomBy = (factor: number) => {
    pristine.current = false;
    pz.zoomBy(factor, undefined, { animate: true });
  };

  const onBackgroundClick = (event: MouseEvent<SVGSVGElement>) => {
    actions.tapCanvas(pz.toWorld(event.clientX, event.clientY));
  };

  const detailed = pz.transform.k >= DETAIL_SCALE;
  const rootStyle = { '--netlab-inset': `${insetBottom}px` } as CSSProperties;

  return (
    <div className={styles.root} style={rootStyle} data-testid="netlab-canvas">
      <svg
        ref={setSvg}
        className={styles.svg}
        style={pz.viewportProps.style}
        onPointerDown={onPointerDown}
        onClick={onBackgroundClick}
        onWheel={() => {
          pristine.current = false;
        }}
        data-gesturing={pz.isGesturing}
        data-tool={placing ? 'add' : tool}
        role="group"
        aria-label="Lienzo de la red. Arrastra para moverte y pellizca o usa la rueda para acercar."
      >
        <defs>
          <pattern id={gridId} width={GRID} height={GRID} patternUnits="userSpaceOnUse" patternTransform={pz.svgTransform}>
            <circle className={styles.gridDot} cx={1} cy={1} r={1} />
          </pattern>
        </defs>
        <rect className={styles.background} width="100%" height="100%" style={{ fill: `url(#${gridId})` }} />
        <g transform={pz.svgTransform} data-testid="netlab-world">
          <g data-layer="links">
            {linkIds.map((id) => {
              const slot = slots.get(id) ?? DEFAULT_SLOT;
              return <LinkLine key={id} id={id} index={slot.index} count={slot.count} orientation={slot.orientation} detailed={detailed} />;
            })}
          </g>
          <g data-layer="devices">
            {deviceIds.map((id) => (
              <DeviceNode key={id} id={id} getScale={getScale} dragAbort={dragAbort} />
            ))}
          </g>
          <PacketLayer reducedMotion={reducedMotion} />
        </g>
      </svg>

      {deviceIds.length === 0 && <EmptyHint />}

      <div className={styles.overlayTop}>
        <StormNotice />
        <InspectCard />
      </div>

      {overlay !== undefined && overlay !== null && <div className={styles.hostOverlay}>{overlay}</div>}

      <div className={styles.corner} data-panzoom-ignore="">
        {!compact && (
          <>
            <IconButton icon="ZoomIn" label="Acercar" size="sm" tooltip="left" onClick={() => zoomBy(1.3)} />
            <IconButton icon="ZoomOut" label="Alejar" size="sm" tooltip="left" onClick={() => zoomBy(1 / 1.3)} />
          </>
        )}
        <Popover title="Leyenda" placement="left" open={legendOpen} onOpenChange={setLegendOpen} content={<Legend />}>
          <IconButton icon="Info" label="Leyenda de colores y líneas" size="sm" tooltip={false} pressed={legendOpen} />
        </Popover>
      </div>
    </div>
  );
}
