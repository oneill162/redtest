import { memo, useEffect, useRef, type KeyboardEvent } from 'react';
import { usePointerDrag } from '@/ui';
import type { DeviceId } from '@/sim/types';
import { useNetLab, useUi } from '../state/context';
import { KIND_LABEL, selectDeviceNode, shallowEqual } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import { DeviceIcon } from './DeviceIcon';
import { NODE, NODE_LABEL_HEIGHT } from './geometry';
import styles from './Canvas.module.css';

/** Callbacks the canvas runs when a second finger turns the gesture into a pinch: every device drag is called off. */
export type DragAbortRegistry = Set<() => void>;

export interface DeviceNodeProps {
  id: DeviceId;
  /** Current zoom, read when a drag starts (kept in a ref by the canvas so nodes do not re-render while zooming). */
  getScale: () => number;
  dragAbort?: DragAbortRegistry;
}

const HIT_PAD = 8;

/** One device on the canvas: schematic icon, hostname, power mark. Tap = act with the current tool; drag = move. */
export const DeviceNode = memo(function DeviceNode({ id, getScale, dragAbort }: DeviceNodeProps) {
  const { sim, actions } = useNetLab();
  const node = useSimSelector(sim, (s) => selectDeviceNode(s, id), shallowEqual, [id]);
  const selected = useUi((s) => s.selection?.kind === 'device' && s.selection.id === id);
  const draggable = useUi((s) => s.tool === 'select' && s.moving === null);
  const anchor = useUi((s) => {
    const cable = s.cable;
    if (cable && (cable.stage === 'pick-b' || cable.stage === 'port-b') && cable.a.deviceId === id) return true;
    return s.moving === id;
  });
  const target = useUi((s) => (s.tool === 'cable' || s.tool === 'delete' || s.tool === 'power') && !anchor);

  const origin = useRef({ x: 0, y: 0, k: 1 });
  const pending = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef(0);

  const flush = () => {
    frame.current = 0;
    if (pending.current) actions.moveDevice(id, pending.current);
    pending.current = null;
  };

  const drag = usePointerDrag({
    threshold: 6,
    disabled: !draggable || !node,
    onStart: () => {
      origin.current = { x: node?.x ?? 0, y: node?.y ?? 0, k: getScale() || 1 };
    },
    onMove: (info) => {
      pending.current = { x: origin.current.x + info.dx / origin.current.k, y: origin.current.y + info.dy / origin.current.k };
      if (!frame.current) frame.current = requestAnimationFrame(flush);
    },
    onEnd: () => {
      if (frame.current) cancelAnimationFrame(frame.current);
      flush();
    },
    onCancel: () => {
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
      pending.current = null;
      actions.moveDevice(id, { x: origin.current.x, y: origin.current.y });
    },
  });

  const cancelDrag = drag.cancel;
  useEffect(() => {
    if (!dragAbort) return;
    dragAbort.add(cancelDrag);
    return () => {
      dragAbort.delete(cancelDrag);
    };
  }, [dragAbort, cancelDrag]);

  if (!node) return null;

  const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      actions.tapDevice(id);
    }
  };

  return (
    <g
      className={styles.node}
      transform={`translate(${node.x} ${node.y})`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${KIND_LABEL[node.kind]} ${node.hostname}, ${node.powered ? 'encendido' : 'apagado'}`}
      data-device={id}
      data-node-drag={draggable ? '' : undefined}
      data-draggable={draggable}
      data-dragging={drag.isDragging}
      data-selected={selected}
      data-anchor={anchor}
      data-target={target}
      data-powered={node.powered}
      onClick={(event) => {
        event.stopPropagation();
        actions.tapDevice(id);
      }}
      onKeyDown={onKeyDown}
      onPointerDown={drag.dragProps.onPointerDown}
      style={drag.dragProps.style}
    >
      <rect
        className={styles.nodeRing}
        x={-NODE.width / 2 - HIT_PAD}
        y={-NODE.height / 2 - HIT_PAD}
        width={NODE.width + HIT_PAD * 2}
        height={NODE.height + NODE_LABEL_HEIGHT + HIT_PAD * 2}
        rx={10}
      />
      <rect
        className={styles.nodeHit}
        x={-NODE.width / 2 - HIT_PAD}
        y={-NODE.height / 2 - HIT_PAD}
        width={NODE.width + HIT_PAD * 2}
        height={NODE.height + NODE_LABEL_HEIGHT + HIT_PAD * 2}
      />
      <DeviceIcon kind={node.kind} />
      {!node.powered && (
        <g className={styles.powerBadge} transform={`translate(${NODE.width / 2 - 6} ${-NODE.height / 2 + 4})`}>
          <circle r={8} className={styles.powerBadgeDisc} />
          <path d="M0-4.5v4M-3-2.5a4.2 4.2 0 1 0 6 0" className={styles.powerBadgeGlyph} />
        </g>
      )}
      <text className={styles.nodeLabel} y={NODE.height / 2 + 14}>
        {node.hostname}
      </text>
    </g>
  );
});
