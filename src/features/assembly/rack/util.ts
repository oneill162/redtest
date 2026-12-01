/** UI-side helpers for the rack module (labels, persistence, small derived data). Logic lives in ./logic. */
import { useMemo } from 'react';
import { useLocalState } from '@/ui';
import {
  getItem,
  sanitizeState,
  type Finding,
  type FeedId,
  type InventoryLine,
  type Placement,
  type PowerFlow,
  type RackState,
  type Severity,
  type Site,
} from './logic';

export const BASE_PATH = 'ensamblaje/rack';

export const FEED_LETTER: Record<FeedId, string> = { A: 'A', B: 'B' };

export const SEVERITY_LABEL: Record<Severity, string> = { error: 'Error', warn: 'Aviso', info: 'Nota' };
export const SEVERITY_ICON: Record<Severity, string> = { error: 'CircleX', warn: 'TriangleAlert', info: 'Info' };
export const SEVERITY_RANK: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

export function mountText(p: Placement): string {
  if (p.mount.kind === 'zero-u') return `0U, lado ${p.mount.slot === 0 ? 'izquierdo' : 'derecho'}`;
  return `U${p.mount.bottomU}, ${p.mount.face === 'front' ? 'frente' : 'posterior'}`;
}

/** "Switch 24p · U12" style label for a placement. */
export function placementLabel(state: RackState, id: string): string {
  const p = state.placements.find((x) => x.id === id);
  if (!p) return id;
  const item = getItem(p.itemId);
  const where = p.mount.kind === 'zero-u' ? `0U-${p.mount.slot + 1}` : `U${p.mount.bottomU}`;
  return `${item?.shortName ?? p.itemId} · ${where}`;
}

/** Worst finding severity per placement id (for the badges on the elevation). */
export function severityByPlacement(findings: Finding[]): Map<string, Severity> {
  const map = new Map<string, Severity>();
  for (const f of findings) {
    for (const id of f.placementIds) {
      const prev = map.get(id);
      if (!prev || SEVERITY_RANK[f.severity] < SEVERITY_RANK[prev]) map.set(id, f.severity);
    }
  }
  return map;
}

/** Site feed that ultimately supplies a PDU / UPS (following the UPS chain). */
export function feedOfUnit(flow: PowerFlow, id: string, depth = 0): FeedId | null {
  const unit = flow.units.find((u) => u.placementId === id);
  if (!unit || depth > 4) return null;
  if (unit.feed) return unit.feed;
  return unit.upsId ? feedOfUnit(flow, unit.upsId, depth + 1) : null;
}

/** Items added on top of a baseline rack, per catalog id (the starting equipment of an order is free). */
export function addedCounts(state: RackState, baseline: RackState | null): Map<string, number> {
  const count = new Map<string, number>();
  for (const p of state.placements) count.set(p.itemId, (count.get(p.itemId) ?? 0) + 1);
  if (baseline) for (const p of baseline.placements) count.set(p.itemId, (count.get(p.itemId) ?? 0) - 1);
  return count;
}

export function remainingStock(inventory: InventoryLine[], state: RackState, baseline: RackState | null): Map<string, number> {
  const used = addedCounts(state, baseline);
  return new Map(inventory.map((l) => [l.itemId, Math.max(0, l.max - Math.max(0, used.get(l.itemId) ?? 0))]));
}

export interface SavedRack {
  id: string;
  name: string;
  savedAt: number;
  site: Site;
  state: RackState;
}

/** Rack state persisted on the device. Loaded states go through `sanitizeState`. */
export function usePersistedRack(key: string, make: () => RackState): [RackState, (next: RackState) => void, () => void] {
  const initial = useMemo(make, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [raw, setRaw, reset] = useLocalState<RackState>(key, initial);
  const state = useMemo(() => (raw && Array.isArray(raw.placements) ? sanitizeState(raw) : initial), [raw, initial]);
  void reset;
  return [state, setRaw, () => setRaw(make())];
}

export function formatNumber(n: number, digits = 0): string {
  return n.toLocaleString('es', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
