/**
 * The rack workbench shared by every mode: header, summary strip, elevation, and a tabbed side panel
 * (docked on tablet / desktop, bottom sheet on phones). Modes only decide the site, the stock and the guide tab.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, IconButton, Menu, SegmentedControl, Tabs, Workspace, toast, useBreakpoint, useElementSize, useLocalState, useReducedMotion, Icon, type MenuItem } from '@/ui';
import {
  computePowerFlow,
  computeStats,
  getItem,
  getRack,
  moveItem,
  placeItem,
  validBottomUs,
  validateRack,
  type ActionResult,
  type Face,
  type Finding,
  type RackState,
  type Site,
} from './logic';
import { CatalogPanel } from './CatalogPanel';
import { EnergyPanel } from './EnergyPanel';
import { InspectorPanel } from './InspectorPanel';
import { ReviewPanel } from './ReviewPanel';
import { Summary } from './Summary';
import { BASE_ROW_PX, Elevation, PAD_TOP, rowTop, type Target } from './Elevation';
import { BASE_PATH, severityByPlacement, placementLabel } from './util';
import styles from './Rack.module.css';

type TabId = 'guide' | 'catalog' | 'equip' | 'energy' | 'review';

export interface BenchApi {
  state: RackState;
  site: Site;
  /** Highlights equipment / units on the rack and scrolls to them. */
  focusOn: (ids: string[], units: number[]) => void;
  openTab: (tab: TabId) => void;
}

export interface BenchProps {
  title: string;
  subtitle?: ReactNode;
  site: Site;
  state: RackState;
  onChange: (next: RackState) => void;
  /** Remaining stock per catalog id; `null` = unlimited. */
  stock: Map<string, number> | null;
  focusItemIds?: string[];
  guide?: { label: string; badge?: ReactNode; render: (api: BenchApi) => ReactNode };
  menuItems?: MenuItem[];
  onMenu?: (id: string) => void;
  headerExtra?: ReactNode;
}

const ZOOMS = [0.75, 1, 1.4];

export function Bench({ title, subtitle, site, state, onChange, stock, focusItemIds = [], guide, menuItems, onMenu, headerExtra }: BenchProps) {
  const breakpoint = useBreakpoint();
  const phone = breakpoint === 'phone';
  const reduced = useReducedMotion();
  const rack = getRack(state.rackId);
  const heightU = rack?.heightU ?? 12;

  const [face, setFace] = useState<Face>('front');
  const [zoomIdx, setZoomIdx] = useLocalState<number>('rack:zoom', 1);
  const rowH = Math.round(BASE_ROW_PX * (ZOOMS[zoomIdx] ?? 1));
  const [tab, setTab] = useState<TabId>(guide ? 'guide' : 'catalog');
  const [panelOpen, setPanelOpen] = useState(!phone);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [note, setNote] = useState<{ u: number; text: string } | null>(null);
  const [highlight, setHighlight] = useState<{ ids: string[]; units: number[] } | null>(null);
  const [activeFinding, setActiveFinding] = useState<string | null>(null);
  const [justPlaced, setJustPlaced] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [wrapRef, wrapSize] = useElementSize<HTMLDivElement>();

  const findings = useMemo(() => validateRack(state, site), [state, site]);
  const stats = useMemo(() => computeStats(state, site), [state, site]);
  const flow = useMemo(() => computePowerFlow(state, site, { basis: 'typical', scenario: 'normal' }), [state, site]);
  const severity = useMemo(() => severityByPlacement(findings), [findings]);
  const unpowered = useMemo(() => new Set(stats.unpoweredIds), [stats]);

  // Drop selection / target when the equipment disappears (loading another rack, remove…).
  useEffect(() => {
    if (selectedId && !state.placements.some((p) => p.id === selectedId)) setSelectedId(null);
    if (target?.ignoreId && !state.placements.some((p) => p.id === target.ignoreId)) setTarget(null);
  }, [state, selectedId, target]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && target) setTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target]);

  useEffect(() => {
    if (!justPlaced) return;
    const t = window.setTimeout(() => setJustPlaced(null), 700);
    return () => window.clearTimeout(t);
  }, [justPlaced]);

  useEffect(() => {
    if (!highlight) return;
    const t = window.setTimeout(() => setHighlight(null), 5000);
    return () => window.clearTimeout(t);
  }, [highlight]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 9000);
    return () => window.clearTimeout(t);
  }, [note]);

  const scrollToU = useCallback(
    (u: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const top = Math.max(0, rowTop(heightU, rowH, Math.min(heightU, u)) - 90);
      el.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' });
    },
    [heightU, rowH, reduced],
  );

  const focusOn = useCallback(
    (ids: string[], units: number[]) => {
      setHighlight({ ids, units });
      const all = [...units];
      for (const id of ids) {
        const p = state.placements.find((x) => x.id === id);
        const item = p ? getItem(p.itemId) : undefined;
        if (p && p.mount.kind === 'u' && item) all.push(p.mount.bottomU + Math.max(0, item.rackUnits - 1));
      }
      if (all.length) scrollToU(Math.max(...all));
    },
    [state, scrollToU],
  );

  /** Runs a logic action; on refusal explains why next to the thing and keeps the state. */
  const run = useCallback(
    (action: (s: RackState) => ActionResult): boolean => {
      const r = action(state);
      if (!r.ok) {
        toast.warning(r.reason, { title: 'No se pudo' });
        if (r.placementIds.length || r.units.length) setHighlight({ ids: r.placementIds, units: r.units });
        return false;
      }
      setHighlight(null);
      onChange(r.state);
      return true;
    },
    [state, onChange],
  );

  function pick(itemId: string) {
    const item = getItem(itemId);
    if (!item) return;
    setSelectedId(null);
    setNote(null);
    setTarget({ kind: 'new', itemId });
    if (item.mounting === 'zero-u') setFace('rear');
    if (phone) setPanelOpen(false);
    if (item.mounting !== 'zero-u' && validBottomUs(state, itemId, face).length === 0) {
      setNote({ u: heightU, text: `No hay ninguna posición libre en esta cara para ${item.shortName}. Prueba la otra cara o libera espacio.` });
    }
  }

  function startMove(id: string) {
    const p = state.placements.find((x) => x.id === id);
    if (!p) return;
    setTarget({ kind: 'move', itemId: p.itemId, ignoreId: id });
    if (p.mount.kind === 'u') setFace(p.mount.face);
    else setFace('rear');
    if (phone) setPanelOpen(false);
  }

  function finishPlacement(result: ActionResult, u: number): void {
    if (!result.ok) {
      setNote({ u, text: result.reason });
      setHighlight({ ids: result.placementIds, units: result.units });
      return;
    }
    setNote(null);
    setHighlight(null);
    onChange(result.state);
    setJustPlaced(result.placementId ?? null);
    setSelectedId(result.placementId ?? null);
    setTarget(null);
  }

  function onTapU(u: number) {
    if (!target) return;
    const mount = { kind: 'u' as const, bottomU: u, face };
    finishPlacement(target.kind === 'new' ? placeItem(state, target.itemId, mount) : moveItem(state, target.ignoreId as string, mount), u);
  }

  function onTapSlot(slot: number) {
    if (!target) return;
    const mount = { kind: 'zero-u' as const, slot };
    finishPlacement(target.kind === 'new' ? placeItem(state, target.itemId, mount) : moveItem(state, target.ignoreId as string, mount), 1);
  }

  function onSelect(id: string | null) {
    setSelectedId(id);
    if (id) {
      setTab('equip');
      if (phone) setPanelOpen(true);
    }
  }

  function openTab(next: TabId) {
    setTab(next);
    setPanelOpen(true);
  }

  function focusFinding(f: Finding, key: string) {
    setActiveFinding(key);
    focusOn(f.placementIds, f.units);
  }

  const targetItem = target ? getItem(target.itemId) : undefined;
  const hasBlank = stock === null || [...stock.keys()].some((k) => getItem(k)?.category === 'blanking');
  const issues = findings.filter((f) => f.severity !== 'info').length;

  const tabs = [
    ...(guide ? [{ id: 'guide' as const, label: guide.label, icon: 'BookOpen', badge: guide.badge }] : []),
    { id: 'catalog' as const, label: 'Catálogo', icon: 'Package' },
    { id: 'equip' as const, label: 'Equipo', icon: 'Server' },
    { id: 'energy' as const, label: 'Energía', icon: 'Zap' },
    { id: 'review' as const, label: 'Revisión', icon: 'ListChecks', badge: issues > 0 ? issues : undefined },
  ];
  const tabIds = tabs.map((t) => t.id as string);
  const activeTab = (tabIds.includes(tab) ? tab : 'catalog') as TabId;

  const api: BenchApi = { state, site, focusOn, openTab };

  const panel = (
    <div className={styles.panel}>
      <Tabs tabs={tabs} value={activeTab} onValueChange={(v) => setTab(v as TabId)} aria-label="Herramientas del rack" fullWidth size="sm" />
      <div className={styles.panelBody}>
        {activeTab === 'guide' && guide ? guide.render(api) : null}
        {activeTab === 'catalog' ? <CatalogPanel site={site} stock={stock} focusIds={focusItemIds} activeItemId={target?.kind === 'new' ? target.itemId : null} onPick={pick} /> : null}
        {activeTab === 'equip' ? (
          <InspectorPanel
            state={state}
            site={site}
            flow={flow}
            placementId={selectedId}
            run={run}
            onMove={startMove}
            onDeselect={() => setSelectedId(null)}
            onJump={(id) => {
              setSelectedId(id);
              focusOn([id], []);
            }}
          />
        ) : null}
        {activeTab === 'energy' ? <EnergyPanel state={state} site={site} /> : null}
        {activeTab === 'review' ? <ReviewPanel state={state} findings={findings} activeKey={activeFinding} canFill={hasBlank} onFocus={focusFinding} onChange={onChange} run={run} /> : null}
      </div>
    </div>
  );

  const header = (
    <div className={styles.header}>
      <div className={styles.headerRow}>
        <Button to={BASE_PATH} variant="ghost" size="sm" icon="ArrowLeft" aria-label="Volver a los modos de montaje de rack">
          <span className={styles.hideSm}>Modos</span>
        </Button>
        <div className={styles.headerTitle}>
          <strong>{title}</strong>
          {subtitle ? <span className={styles.headerSub}>{subtitle}</span> : null}
        </div>
        {headerExtra}
        {menuItems && onMenu ? <Menu trigger={<IconButton label="Más acciones" icon="Ellipsis" />} items={menuItems} onSelect={onMenu} placement="bottom-end" aria-label="Acciones del rack" /> : null}
      </div>
      <div className={styles.headerRow}>
        <SegmentedControl
          aria-label="Cara del rack"
          size="sm"
          value={face}
          onValueChange={(v) => setFace(v as Face)}
          options={[
            { value: 'front', label: 'Frente' },
            { value: 'rear', label: 'Posterior' },
          ]}
        />
        <IconButton label="Alejar (U más pequeñas)" icon="ZoomOut" size="sm" disabled={zoomIdx <= 0} onClick={() => setZoomIdx(Math.max(0, zoomIdx - 1))} />
        <IconButton label="Acercar (U más grandes)" icon="ZoomIn" size="sm" disabled={zoomIdx >= ZOOMS.length - 1} onClick={() => setZoomIdx(Math.min(ZOOMS.length - 1, zoomIdx + 1))} />
        <span className={styles.grow} />
        <Button size="sm" variant="primary" icon="Plus" onClick={() => openTab('catalog')}>
          Equipo
        </Button>
      </div>
    </div>
  );

  return (
    <Workspace header={header} panel={panel} panelTitle="Herramientas" panelOpen={panelOpen} onPanelOpenChange={setPanelOpen} panelSize={420} snapPoints={[0.3, 0.6, 0.92]}>
      <div className={styles.stage}>
        <Summary stats={stats} findings={findings} onOpenReview={() => openTab('review')} />
        <div ref={scrollRef} className={styles.scroll} style={{ paddingBottom: phone ? (panelOpen ? '45dvh' : 'calc(var(--touch-target) + var(--space-4))') : 'var(--space-4)' }}>
          {target && targetItem ? (
            <div className={styles.banner} role="status">
              <Icon name="Move" size="sm" />
              <span>
                {target.kind === 'new' ? 'Colocando' : 'Moviendo'} <strong>{targetItem.shortName}</strong> ({targetItem.rackUnits === 0 ? '0U' : `${targetItem.rackUnits}U`}, cara {face === 'front' ? 'frontal' : 'posterior'}):{' '}
                {targetItem.mounting === 'zero-u' ? 'toca una columna 0U resaltada.' : 'toca una posición verde.'} Si tocas una no válida, te explico por qué.
              </span>
              <Button size="sm" variant="secondary" onClick={() => setTarget(null)}>
                Cancelar
              </Button>
            </div>
          ) : null}
          <div ref={wrapRef} className={styles.rackWrap}>
            <Elevation
              state={state}
              face={face}
              rowH={rowH}
              width={Math.min(wrapSize.width || 320, 640)}
              flow={flow}
              unpowered={unpowered}
              selectedId={selectedId}
              highlightIds={new Set(highlight?.ids ?? [])}
              highlightUnits={new Set(highlight?.units ?? [])}
              severity={severity}
              target={target}
              note={note}
              justPlacedId={justPlaced}
              onSelect={onSelect}
              onTapU={onTapU}
              onTapSlot={onTapSlot}
              onDropMove={(id, bottomU) => run((s) => moveItem(s, id, { kind: 'u', bottomU, face }))}
              onRefuse={(u, text) => setNote({ u, text })}
            />
          </div>
          {state.placements.length === 0 ? <p className={styles.emptyHint}>Rack vacío. Abre el catálogo, toca un equipo y luego toca la U donde va. Se monta de abajo hacia arriba: lo más pesado abajo.</p> : null}
          <p className={styles.srOnly} aria-live="polite">
            {selectedId ? `Seleccionado: ${placementLabel(state, selectedId)}` : ''}
          </p>
        </div>
        {phone && !panelOpen ? (
          <nav className={styles.dock} aria-label="Herramientas del rack">
            {tabs.map((t) => (
              <button key={t.id} type="button" className={styles.dockBtn} onClick={() => openTab(t.id)} aria-label={t.label}>
                <Icon name={t.icon} size="sm" />
                <span>{t.label}</span>
                {t.badge ? <Badge tone="warning" size="sm">{t.badge}</Badge> : null}
              </button>
            ))}
          </nav>
        ) : null}
      </div>
    </Workspace>
  );
}

export { PAD_TOP };
