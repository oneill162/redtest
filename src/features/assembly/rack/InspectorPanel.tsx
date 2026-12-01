/** Inspector of one placed piece of equipment: specs, move / remove, power cords, PoE plan and battery link. */
import { useMemo } from 'react';
import { Badge, Button, Callout, EmptyState, Field, KeyValue, NumberInput, Select, Stack, Row, type SelectOption } from '@/ui';
import {
  PD_TYPES,
  canConnectPower,
  connectAllPsus,
  connectBattery,
  connectPower,
  disconnectBattery,
  disconnectPower,
  getItem,
  listInlets,
  listOutlets,
  moveItem,
  removeItem,
  setPoeLoad,
  type ActionResult,
  type Airflow,
  type Mounting,
  type PowerFlow,
  type RackState,
  type Site,
} from './logic';
import { feedOfUnit, mountText, placementLabel } from './util';
import styles from './Rack.module.css';

const AIRFLOW: Record<Airflow, string> = {
  'front-to-back': 'frente a atrás (estándar)',
  'back-to-front': 'atrás a frente (invertido)',
  'side-to-side': 'lateral',
  'bottom-to-top': 'abajo hacia arriba',
  passive: 'pasivo (no genera calor)',
};
const MOUNTING: Record<Mounting, string> = {
  rails: 'rieles (4 postes)',
  'cage-nuts': 'orejas y cage nuts (2 postes)',
  shelf: 'sobre una shelf',
  'zero-u': 'vertical 0U',
};

export interface InspectorProps {
  state: RackState;
  site: Site;
  flow: PowerFlow;
  placementId: string | null;
  run: (action: (s: RackState) => ActionResult, label?: string) => boolean;
  onMove: (id: string) => void;
  onDeselect: () => void;
  onJump: (id: string) => void;
}

export function InspectorPanel({ state, site, flow, placementId, run, onMove, onDeselect, onJump }: InspectorProps) {
  const placement = state.placements.find((p) => p.id === placementId);
  const item = placement ? getItem(placement.itemId) : undefined;
  const inlets = useMemo(() => (placement ? listInlets(state, placement.id) : []), [state, placement]);
  const outlets = useMemo(() => (placement ? listOutlets(state, placement.id) : []), [state, placement]);

  if (!placement || !item) {
    return <EmptyState icon="MousePointer2" title="Toca un equipo del rack" description="Aquí verás sus datos, podrás moverlo, quitarlo y conectar sus cables de alimentación." />;
  }
  const id = placement.id;
  const pid = placement.id;

  const sources = state.placements.filter((p) => {
    const it = getItem(p.itemId);
    return p.id !== id && (it?.pdu || it?.ups);
  });

  function targetValue(inlet: number): string {
    const link = inlets.find((i) => i.inlet === inlet)?.link;
    if (!link) return '';
    return link.to.kind === 'feed' ? `feed:${link.to.feed}` : `unit:${link.to.placementId}`;
  }

  function onTarget(inlet: number, value: string) {
    const from = { placementId: pid, inlet };
    if (value === '') run((s) => disconnectPower(s, from));
    else if (value.startsWith('feed:')) run((s) => connectPower(s, from, { kind: 'feed', feed: value.slice(5) as 'A' | 'B' }));
    else run((s) => connectPower(s, from, { kind: 'outlet', placementId: value.slice(5) }));
  }

  const unavailable: string[] = [];
  function optionsFor(inlet: number, role: 'psu' | 'input'): SelectOption[] {
    const from = { placementId: pid, inlet };
    const current = targetValue(inlet);
    const opts: SelectOption[] = [{ value: '', label: '— sin conectar —' }];
    if (role === 'input') {
      for (const f of site.feeds) {
        const c = canConnectPower(state, from, { kind: 'feed', feed: f.id });
        const v = `feed:${f.id}`;
        opts.push({ value: v, label: `Feed ${f.id} directo (breaker ${f.breakerAmps} A)${c.ok || v === current ? '' : ' · no disponible'}`, disabled: !c.ok && v !== current });
        if (!c.ok && v !== current) unavailable.push(`Feed ${f.id}: ${c.reason}`);
      }
    }
    for (const s of sources) {
      const v = `unit:${s.id}`;
      const c = canConnectPower(state, from, { kind: 'outlet', placementId: s.id });
      const feed = feedOfUnit(flow, s.id);
      const label = `${placementLabel(state, s.id)} · Feed ${feed ?? '?'}`;
      opts.push({ value: v, label: `${label}${c.ok || v === current ? '' : ' · no disponible'}`, disabled: !c.ok && v !== current });
      if (!c.ok && v !== current) unavailable.push(`${placementLabel(state, s.id)}: ${c.reason}`);
    }
    return opts;
  }

  const dev = flow.devices.find((d) => d.placementId === id);
  const hasPower = inlets.length > 0;
  const isInput = inlets[0]?.role === 'input';
  const mount = placement.mount;
  const poeBudget = item.poe?.budgetW;

  function cableAB() {
    const byFeed = new Map<string, string>();
    for (const s of sources) {
      const f = feedOfUnit(flow, s.id) ?? '?';
      if (!byFeed.has(f)) byFeed.set(f, s.id);
    }
    let ids = [...byFeed.values()];
    if (ids.length < 2) ids = sources.map((s) => s.id).slice(0, inlets.length);
    run((s) => {
      let cur = s;
      for (const i of listInlets(s, id)) {
        const r = disconnectPower(cur, { placementId: id, inlet: i.inlet });
        if (r.ok) cur = r.state;
      }
      return connectAllPsus(cur, id, ids);
    });
  }

  return (
    <Stack gap={4}>
      <div>
        <Row gap={2} wrap>
          <h3 className={styles.inspTitle}>{item.name}</h3>
        </Row>
        <p className={styles.muted}>{item.description}</p>
        <Row gap={1} wrap>
          <Badge tone="neutral">{item.rackUnits === 0 ? '0U' : `${item.rackUnits}U`}</Badge>
          <Badge tone="info">{mountText(placement)}</Badge>
          {dev && !dev.powered ? <Badge tone="danger" icon="CircleX">Sin energía</Badge> : item.power ? <Badge tone="success" icon="Check">Con energía</Badge> : null}
        </Row>
      </div>

      <Row gap={2} wrap>
        <Button size="sm" variant="primary" icon="Move" onClick={() => onMove(id)}>
          Mover…
        </Button>
        {mount.kind === 'u' ? (
          <>
            <Button size="sm" variant="secondary" icon="ChevronUp" onClick={() => run((s) => moveItem(s, id, { ...mount, bottomU: mount.bottomU + 1 }))}>
              Subir 1U
            </Button>
            <Button size="sm" variant="secondary" icon="ChevronDown" onClick={() => run((s) => moveItem(s, id, { ...mount, bottomU: mount.bottomU - 1 }))}>
              Bajar 1U
            </Button>
            {item.mounting !== 'rails' ? (
              <Button size="sm" variant="secondary" icon="ArrowUpDown" onClick={() => run((s) => moveItem(s, id, { ...mount, face: mount.face === 'front' ? 'rear' : 'front' }))}>
                Montar en {mount.face === 'front' ? 'posterior' : 'frente'}
              </Button>
            ) : null}
          </>
        ) : null}
        <Button
          size="sm"
          variant="danger"
          icon="Trash2"
          onClick={() => {
            if (run((s) => removeItem(s, id))) onDeselect();
          }}
        >
          Quitar
        </Button>
      </Row>

      <KeyValue
        dense
        divided
        items={[
          { label: 'Profundidad', value: `${item.depthMm} mm` },
          { label: 'Peso', value: `${item.weightKg} kg` },
          ...(item.power ? [{ label: 'Consumo típico / máx.', value: `${item.power.typicalW} / ${item.power.maxW} W` }, { label: 'Fuentes (PSU)', value: `${item.power.psuCount} · ${item.power.inlet}` }] : []),
          ...(item.ups ? [{ label: 'Capacidad', value: `${item.ups.ratedVA} VA / ${item.ups.ratedW} W · ${item.ups.topology === 'online' ? 'online' : 'line-interactive'}` }] : []),
          ...(item.pdu ? [{ label: 'Corriente nominal', value: Object.entries(item.pdu.ratedAmps).map(([v, a]) => `${a} A a ${v} V`).join(' · ') }] : []),
          ...(item.poe ? [{ label: 'PoE', value: `${item.poe.standard} · hasta Class ${item.poe.maxClass} · ${item.poe.budgetW} W` }] : []),
          { label: 'Montaje', value: MOUNTING[item.mounting] },
          { label: 'Flujo de aire', value: AIRFLOW[item.airflow] },
        ]}
      />

      {hasPower ? (
        <section aria-label="Conexiones de alimentación">
          <h4 className={styles.sectionTitle}>{isInput ? 'Entrada de alimentación' : 'Cables de alimentación'}</h4>
          <Stack gap={3}>
            {inlets.map((i) => {
              const psu = dev?.psus.find((p) => p.inlet === i.inlet);
              return (
                <Field key={i.inlet} label={isInput ? `Entrada (${String(i.plug)})` : `PSU ${i.inlet + 1} (${String(i.plug)})`} hint={psu?.connected ? `Alimentada por Feed ${psu.feed ?? '?'}${psu.upsId ? ' vía UPS' : ''}.` : 'Sin cable: esta fuente no recibe energía.'}>
                  <Select value={targetValue(i.inlet)} onValueChange={(v) => onTarget(i.inlet, v)} options={optionsFor(i.inlet, i.role)} />
                </Field>
              );
            })}
            {!isInput && inlets.length >= 2 && sources.length >= 1 ? (
              <Button size="sm" variant="secondary" icon="Plug" onClick={cableAB}>
                Cablear cada PSU a una fuente distinta
              </Button>
            ) : null}
            {unavailable.length > 0 ? (
              <Callout tone="info" title="Por qué algunas fuentes no están disponibles">
                <ul className={styles.list}>
                  {[...new Set(unavailable)].slice(0, 4).map((u) => (
                    <li key={u}>{u}</li>
                  ))}
                </ul>
              </Callout>
            ) : null}
          </Stack>
        </section>
      ) : null}

      {outlets.length > 0 ? (
        <section aria-label="Salidas">
          <h4 className={styles.sectionTitle}>
            Salidas: {outlets.filter((o) => o.usedBy).length} de {outlets.length} en uso
          </h4>
          <ul className={styles.list}>
            {outlets
              .filter((o) => o.usedBy)
              .map((o) => (
                <li key={o.outlet}>
                  Salida {o.outlet + 1} ({o.type}):{' '}
                  <button type="button" className={styles.linkBtn} onClick={() => onJump(o.usedBy!.placementId)}>
                    {placementLabel(state, o.usedBy!.placementId)}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {item.poe ? (
        <section aria-label="Plan PoE">
          <h4 className={styles.sectionTitle}>Dispositivos PoE planeados (presupuesto {poeBudget} W)</h4>
          <Stack gap={2}>
            {PD_TYPES.map((pd) => {
              const count = placement.poe?.find((l) => l.pdTypeId === pd.id)?.count ?? 0;
              return (
                <Field key={pd.id} label={`${pd.name} · reserva ${pd.pseWatts} W`}>
                  <NumberInput
                    value={count}
                    min={0}
                    max={96}
                    onValueChange={(v) => {
                      const next = (placement.poe ?? []).filter((l) => l.pdTypeId !== pd.id);
                      next.push({ pdTypeId: pd.id, count: v ?? 0 });
                      run((s) => setPoeLoad(s, id, next));
                    }}
                  />
                </Field>
              );
            })}
          </Stack>
        </section>
      ) : null}

      {item.battery ? (
        <section aria-label="Battery pack">
          <h4 className={styles.sectionTitle}>Conexión al UPS</h4>
          <Field label="UPS que alimenta" hint="Un battery pack suma minutos de autonomía al UPS compatible. Móntalo pegado al UPS.">
            <Select
              value={state.batteryLinks.find((b) => b.packId === id)?.upsId ?? ''}
              onValueChange={(v) => (v ? run((s) => connectBattery(s, id, v)) : run((s) => disconnectBattery(s, id)))}
              options={[
                { value: '', label: '— sin conectar —' },
                ...state.placements.filter((p) => getItem(p.itemId)?.ups).map((p) => ({ value: p.id, label: placementLabel(state, p.id) })),
              ]}
            />
          </Field>
        </section>
      ) : null}
    </Stack>
  );
}
