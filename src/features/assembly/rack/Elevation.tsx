/**
 * Front / rear elevation of a rack drawn as schematic SVG from `getElevation`.
 * Pixel geometry: one SVG user unit = one CSS px (no scaling), so overlays can use the same numbers.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  canPlace,
  getElevation,
  getItem,
  getRack,
  validBottomUs,
  validZeroUSlots,
  type ElevationCell,
  type EquipmentModel,
  type Face,
  type PowerFlow,
  type RackState,
  type Severity,
} from './logic';
import { feedOfUnit } from './util';
import styles from './Rack.module.css';

export const BASE_ROW_PX = 36;
export const PAD_TOP = 24;
const PAD_BOTTOM = 18;
const GUTTER = 34;
const STRIP = 24;
const SIDE_PAD = 8;

export function rowTop(heightU: number, rowH: number, u: number): number {
  return PAD_TOP + (heightU - u) * rowH;
}

export interface Target {
  kind: 'new' | 'move';
  itemId: string;
  ignoreId?: string;
}

export interface ElevationProps {
  state: RackState;
  face: Face;
  rowH: number;
  width: number;
  flow: PowerFlow;
  unpowered: Set<string>;
  selectedId: string | null;
  highlightIds: Set<string>;
  highlightUnits: Set<number>;
  severity: Map<string, Severity>;
  target: Target | null;
  note: { u: number; text: string } | null;
  justPlacedId: string | null;
  onSelect: (id: string | null) => void;
  onTapU: (u: number) => void;
  onTapSlot: (slot: number) => void;
  onDropMove: (id: string, bottomU: number) => void;
  onRefuse: (u: number, text: string) => void;
}

type Group = 'compute' | 'net' | 'power' | 'passive';

function groupOf(item: EquipmentModel): Group {
  switch (item.category) {
    case 'server':
    case 'storage':
    case 'desktop':
    case 'kvm':
      return 'compute';
    case 'switch':
    case 'router':
    case 'firewall':
    case 'patch-panel':
      return 'net';
    case 'ups':
    case 'battery':
    case 'pdu':
      return 'power';
    default:
      return 'passive';
  }
}

const SEVERITY_GLYPH: Record<Severity, string> = { error: '✕', warn: '!', info: 'i' };

/** Small squares standing for ports / drive bays inside a box. */
function dots(count: number, x: number, y: number, w: number, h: number, cls: string, keyPrefix: string) {
  if (count <= 0 || w < 20) return null;
  const rows = count > 12 && h >= 22 ? 2 : 1;
  const perRow = Math.ceil(count / rows);
  const gap = 2;
  const size = Math.max(2, Math.min(9, Math.floor((w - gap * (perRow - 1)) / perRow), Math.floor((h - gap * (rows - 1)) / rows)));
  const totalW = perRow * size + (perRow - 1) * gap;
  const x0 = x + w - totalW;
  const totalH = rows * size + (rows - 1) * gap;
  const y0 = y + (h - totalH) / 2;
  const out = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / perRow);
    const c = i % perRow;
    out.push(<rect key={`${keyPrefix}${i}`} className={cls} x={x0 + c * (size + gap)} y={y0 + r * (size + gap)} width={size} height={size} rx={1} />);
  }
  return out;
}

interface DragState {
  id: string;
  deltaRows: number;
  valid: boolean;
}

export function Elevation(props: ElevationProps) {
  const { state, face, rowH, flow, unpowered, selectedId, highlightIds, highlightUnits, severity, target, note, justPlacedId } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const rack = getRack(state.rackId);
  const elevation = useMemo(() => getElevation(state), [state]);
  const heightU = elevation.heightU;
  const zeroSlots = rack?.zeroUSlots ?? 0;
  const W = Math.max(props.width, 280);
  const stripsW = zeroSlots * STRIP;
  const frameX = GUTTER;
  const frameW = W - GUTTER - SIDE_PAD;
  const railX = frameX + (zeroSlots > 0 ? STRIP : 0);
  const railW = frameW - stripsW;
  const H = PAD_TOP + heightU * rowH + PAD_BOTTOM;

  const targetItem = target ? getItem(target.itemId) : undefined;
  const validUs = useMemo(
    () => (target && targetItem && targetItem.mounting !== 'zero-u' ? new Set(validBottomUs(state, target.itemId, face, target.ignoreId)) : new Set<number>()),
    [state, target, targetItem, face],
  );
  const validSlots = useMemo(
    () => (target && targetItem?.mounting === 'zero-u' ? new Set(validZeroUSlots(state, target.itemId, target.ignoreId)) : new Set<number>()),
    [state, target, targetItem],
  );

  // ---- drag (mouse / pen only; touch uses tap to select, then "Mover") ----------------------------------------
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<{ id: string; itemId: string; bottomU: number; startY: number; moved: boolean; rows: number } | null>(null);
  const suppressClick = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  function startDrag(e: ReactPointerEvent, cell: ElevationCell) {
    if (target || e.pointerType === 'touch' || e.button !== 0 || cell.role !== 'mounted') return;
    const placement = state.placements.find((p) => p.id === cell.placementId);
    if (!placement || placement.mount.kind !== 'u') return;
    dragRef.current = { id: cell.placementId, itemId: placement.itemId, bottomU: cell.bottomU, startY: e.clientY, moved: false, rows: 0 };
    const move = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dy = ev.clientY - d.startY;
      if (!d.moved && Math.abs(dy) < 6) return;
      d.moved = true;
      const p = propsRef.current;
      const rows = Math.round(dy / p.rowH);
      d.rows = rows;
      const nb = d.bottomU - rows;
      const ok = rows === 0 || new Set(validBottomUs(p.state, d.itemId, p.face, d.id)).has(nb);
      setDrag({ id: d.id, deltaRows: rows, valid: ok });
    };
    const finish = (ev: PointerEvent, cancelled: boolean) => {
      const d = dragRef.current;
      cleanup.current?.();
      dragRef.current = null;
      setDrag(null);
      if (!d || !d.moved) return;
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      if (cancelled || d.rows === 0) return;
      const p = propsRef.current;
      const nb = d.bottomU - d.rows;
      const check = canPlace(p.state, d.itemId, { kind: 'u', bottomU: nb, face: p.face }, d.id);
      if (check.ok) p.onDropMove(d.id, nb);
      else p.onRefuse(Math.max(1, Math.min(heightU, nb)), check.reason);
      void ev;
    };
    const up = (ev: PointerEvent) => finish(ev, false);
    const cancel = (ev: PointerEvent) => finish(ev, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      cleanup.current = null;
    };
  }

  // ---- taps ---------------------------------------------------------------------------------------------------
  function onSvgClick(e: ReactMouseEvent<SVGSVGElement>) {
    if (suppressClick.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    if (target) {
      if (targetItem?.mounting === 'zero-u') {
        if (zeroSlots === 0) return props.onRefuse(1, 'Este rack no tiene espacio 0U para PDU verticales.');
        props.onTapSlot(zeroSlots === 1 || x < frameX + frameW / 2 ? 0 : 1);
        return;
      }
      const u = heightU - Math.floor((y - PAD_TOP) / rowH);
      if (u >= 1 && u <= heightU) props.onTapU(u);
      return;
    }
    const el = (e.target as Element).closest('[data-pid]');
    props.onSelect(el ? el.getAttribute('data-pid') : null);
  }

  function onItemKey(e: KeyboardEvent, id: string) {
    if (target) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      props.onSelect(id);
    }
  }

  // ---- drawing ------------------------------------------------------------------------------------------------
  const cells: ElevationCell[] = [];
  for (const row of elevation.rows) {
    const c = face === 'front' ? row.front : row.rear;
    if (c && c.isTop) cells.push(c);
  }

  function renderItem(cell: ElevationCell) {
    const item = getItem(cell.itemId);
    if (!item) return null;
    const y = rowTop(heightU, rowH, cell.topU) + 1;
    const h = (cell.topU - cell.bottomU + 1) * rowH - 2;
    const x = railX + 1;
    const w = railW - 2;
    const group = groupOf(item);
    const through = cell.role === 'through';
    const sev = severity.get(cell.placementId);
    const hl = highlightIds.has(cell.placementId);
    const dragging = drag?.id === cell.placementId;
    const powered = item.power ? !unpowered.has(cell.placementId) : true;
    const dev = flow.devices.find((d) => d.placementId === cell.placementId);
    const unit = flow.units.find((u) => u.placementId === cell.placementId);
    const clipId = `clip-${cell.placementId}-${face}`;
    const tall = h >= 2 * rowH - 4;
    const labelW = Math.max(60, w * 0.55);
    const second = [
      `${item.rackUnits}U`,
      item.power ? `${Math.round(item.power.typicalW)} W` : item.ups ? `${item.ups.ratedVA} VA` : null,
      item.power && !powered ? 'sin energía' : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const inlets: { feed: string; ok: boolean }[] = [];
    if (face === 'rear') {
      if (dev) for (const p of dev.psus) inlets.push({ feed: p.feed ?? '–', ok: p.connected });
      else if (unit) inlets.push({ feed: feedOfUnit(flow, cell.placementId) ?? '–', ok: unit.connected });
    }
    const ports = item.network ? item.network.ports + item.network.uplinks : item.patch ? item.patch.ports : 0;
    const bays = item.category === 'storage' ? (item.rackUnits >= 4 ? 24 : 12) : item.category === 'server' ? 8 : 0;
    const showPorts = ports > 0 && (face === 'front' || item.patch !== undefined);
    const inletW = inlets.length * 22;
    const dotsX = x + 22 + labelW;
    const dotsW = Math.max(0, x + w - inletW - 6 - dotsX);

    return (
      <g
        key={`${cell.placementId}-${face}`}
        data-pid={cell.placementId}
        role="button"
        tabIndex={through ? -1 : 0}
        aria-label={`${item.name}, ${item.rackUnits}U, U${cell.bottomU}${cell.topU > cell.bottomU ? ` a U${cell.topU}` : ''}${sev ? `, ${sev === 'error' ? 'con errores' : sev === 'warn' ? 'con avisos' : 'con notas'}` : ''}`}
        aria-pressed={selectedId === cell.placementId}
        className={[styles.item, through ? styles.through : '', dragging ? styles.dragging : '', justPlacedId === cell.placementId ? styles.seat : '', target ? styles.itemInert : ''].join(' ')}
        onKeyDown={(e) => onItemKey(e, cell.placementId)}
        onPointerDown={(e) => startDrag(e, cell)}
      >
        <clipPath id={clipId}>
          <rect x={x + 20} y={y} width={labelW} height={h} />
        </clipPath>
        <rect className={`${styles.box} ${styles[`g_${group}`]}`} x={x} y={y} width={w} height={h} rx={3} />
        {through ? null : (
          <>
            <rect className={styles.ear} x={x} y={y} width={8} height={h} rx={2} />
            <rect className={styles.ear} x={x + w - 8} y={y} width={8} height={h} rx={2} />
          </>
        )}
        {item.power && !through ? <circle className={powered ? styles.ledOn : styles.ledBad} cx={x + 15} cy={y + Math.min(h / 2, 14)} r={3.5} /> : null}
        <g clipPath={`url(#${clipId})`}>
          <text className={styles.label} x={x + 24} y={tall ? y + 15 : y + h / 2} dominantBaseline="central">
            {through ? `↔ ${item.shortName}` : tall ? item.shortName : `${item.shortName} · ${item.rackUnits}U`}
          </text>
          {tall ? (
            <text className={styles.sub} x={x + 24} y={y + 31} dominantBaseline="central">
              {second}
            </text>
          ) : null}
        </g>
        {!through && showPorts ? dots(ports, dotsX, y + 3, dotsW, h - 6, item.patch ? styles.portPatch : styles.port, 'p') : null}
        {!through && !showPorts && face === 'front' && bays > 0 ? dots(bays, dotsX, y + 3, dotsW, h - 6, styles.bay, 'b') : null}
        {inlets.map((inl, i) => (
          <g key={i} transform={`translate(${x + w - 12 - (i + 1) * 22 + 6}, ${y + Math.min(h / 2, 14) - 8})`}>
            <rect className={inl.ok ? styles.inlet : styles.inletOpen} width={18} height={16} rx={3} />
            <text className={styles.inletText} x={9} y={8.5} textAnchor="middle" dominantBaseline="central">
              {inl.ok ? inl.feed : '!'}
            </text>
          </g>
        ))}
        {sev && !through ? (
          <g transform={`translate(${x + w - 10}, ${y + 2})`} className={styles[`badge_${sev}`]}>
            <circle r={8} />
            <text textAnchor="middle" dominantBaseline="central" y={0.5}>
              {SEVERITY_GLYPH[sev]}
            </text>
          </g>
        ) : null}
        {selectedId === cell.placementId ? <rect className={styles.selected} x={x - 1} y={y - 1} width={w + 2} height={h + 2} rx={4} /> : null}
        {hl ? <rect className={`${styles.pulse} ${sev === 'error' || !sev ? styles.pulseError : styles.pulseWarn}`} x={x - 2} y={y - 2} width={w + 4} height={h + 4} rx={5} /> : null}
      </g>
    );
  }

  const dragCell = drag ? cells.find((c) => c.placementId === drag.id) : undefined;
  const noteTop = note ? rowTop(heightU, rowH, note.u) : 0;
  const noteBelow = note ? note.u > 3 : false;

  return (
    <div className={styles.elevation} style={{ width: W, height: H }}>
      <svg
        className={styles.svg}
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={`Rack ${rack?.name ?? ''}, vista ${face === 'front' ? 'frontal' : 'posterior'}, ${heightU} unidades`}
        onClick={onSvgClick}
      >
        <text className={styles.faceLabel} x={frameX + frameW / 2} y={14} textAnchor="middle">
          {face === 'front' ? 'FRENTE (pasillo frío)' : 'POSTERIOR (pasillo caliente)'}
        </text>
        <rect className={styles.frame} x={frameX} y={PAD_TOP} width={frameW} height={heightU * rowH} rx={4} />
        {elevation.rows.map((row, i) => {
          const y = PAD_TOP + i * rowH;
          return (
            <g key={row.u}>
              <rect className={i % 2 ? styles.rowAlt : styles.row} x={railX} y={y} width={railW} height={rowH} />
              <text className={styles.uNum} x={GUTTER - 6} y={y + rowH / 2} textAnchor="end" dominantBaseline="central">
                {row.u}
              </text>
            </g>
          );
        })}
        {[...highlightUnits].map((u) =>
          u >= 1 && u <= heightU ? <rect key={`hu${u}`} className={styles.hlUnit} x={railX} y={rowTop(heightU, rowH, u)} width={railW} height={rowH} /> : null,
        )}
        {/* 0U strips */}
        {Array.from({ length: zeroSlots }, (_, slot) => {
          const sx = slot === 0 ? frameX : frameX + frameW - STRIP;
          const cell = elevation.zeroU.find((z) => z.slot === slot);
          const item = cell?.itemId ? getItem(cell.itemId) : undefined;
          const lenU = item?.pdu?.lengthMm ? Math.min(heightU, item.pdu.lengthMm / 44.45) : 0;
          const h = lenU * rowH;
          const validHere = validSlots.has(slot);
          const sev = cell?.placementId ? severity.get(cell.placementId) : undefined;
          return (
            <g key={`z${slot}`} className={face === 'front' ? styles.zeroFront : undefined}>
              <rect className={validHere ? styles.zeroValid : styles.zero} x={sx + 2} y={PAD_TOP + 2} width={STRIP - 4} height={heightU * rowH - 4} rx={3} />
              {item && cell?.placementId ? (
                <g
                  data-pid={cell.placementId}
                  role="button"
                  tabIndex={0}
                  aria-label={`${item.name}, 0U, ${slot === 0 ? 'izquierda' : 'derecha'}`}
                  className={`${styles.item} ${justPlacedId === cell.placementId ? styles.seat : ''}`}
                  onKeyDown={(e) => onItemKey(e, cell.placementId as string)}
                >
                  <rect className={`${styles.box} ${styles.g_power}`} x={sx + 3} y={PAD_TOP + 3} width={STRIP - 6} height={Math.max(h - 6, rowH)} rx={3} />
                  <text className={styles.label} transform={`translate(${sx + STRIP / 2}, ${PAD_TOP + 10}) rotate(90)`} dominantBaseline="central">
                    {item.shortName}
                  </text>
                  {sev ? (
                    <g transform={`translate(${sx + STRIP / 2}, ${PAD_TOP + 3 + Math.max(h - 6, rowH) - 10})`} className={styles[`badge_${sev}`]}>
                      <circle r={8} />
                      <text textAnchor="middle" dominantBaseline="central" y={0.5}>
                        {SEVERITY_GLYPH[sev]}
                      </text>
                    </g>
                  ) : null}
                  {selectedId === cell.placementId ? <rect className={styles.selected} x={sx + 2} y={PAD_TOP + 2} width={STRIP - 4} height={Math.max(h - 6, rowH) + 2} rx={4} /> : null}
                  {highlightIds.has(cell.placementId) ? <rect className={`${styles.pulse} ${styles.pulseError}`} x={sx} y={PAD_TOP} width={STRIP} height={Math.max(h - 6, rowH) + 6} rx={5} /> : null}
                </g>
              ) : null}
              {validHere ? (
                <text className={styles.targetText} transform={`translate(${sx + STRIP / 2}, ${PAD_TOP + 14}) rotate(90)`} dominantBaseline="central">
                  aquí
                </text>
              ) : null}
            </g>
          );
        })}
        {cells.map(renderItem)}
        {/* valid drop rows */}
        {target && targetItem && targetItem.mounting !== 'zero-u'
          ? [...validUs].map((u) => {
              const top = u + targetItem.rackUnits - 1;
              return (
                <g
                  key={`t${u}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Colocar en U${u}`}
                  className={styles.target}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      props.onTapU(u);
                    }
                  }}
                >
                  <rect className={styles.targetRect} x={railX + 1} y={rowTop(heightU, rowH, u) + 1} width={railW - 2} height={rowH - 2} rx={3} />
                  <text className={styles.targetText} x={railX + railW / 2} y={rowTop(heightU, rowH, u) + rowH / 2} textAnchor="middle" dominantBaseline="central">
                    {targetItem.rackUnits > 1 ? `aquí · ocupa U${u}–U${top}` : 'aquí'}
                  </text>
                </g>
              );
            })
          : null}
        {drag && dragCell ? (
          <rect
            className={drag.valid ? styles.ghostOk : styles.ghostBad}
            x={railX + 1}
            y={rowTop(heightU, rowH, dragCell.topU) + drag.deltaRows * rowH + 1}
            width={railW - 2}
            height={(dragCell.topU - dragCell.bottomU + 1) * rowH - 2}
            rx={3}
          />
        ) : null}
      </svg>
      {note ? (
        <div
          className={styles.note}
          role="status"
          style={noteBelow ? { top: noteTop - 6, transform: 'translateY(-100%)' } : { top: noteTop + rowH + 6 }}
        >
          <strong>U{note.u}.</strong> {note.text}
        </div>
      ) : null}
    </div>
  );
}
