/** "Energía" view: feeds, PDUs and UPS against the 80 % line, A/B tree and failure scenarios. */
import { useMemo, useState } from 'react';
import { Badge, Callout, SegmentedControl, Stack } from '@/ui';
import { computePowerFlow, computeStats, getItem, type FeedId, type PowerFlow, type RackState, type Site } from './logic';
import { feedOfUnit, formatNumber, placementLabel } from './util';
import styles from './Rack.module.css';

function LoadBar({ label, value, rating, detail }: { label: string; value: number; rating: number; detail: string }) {
  const pct = rating > 0 ? value / rating : 0;
  const level = pct > 1 ? 'danger' : pct > 0.8 ? 'warn' : 'ok';
  const text = level === 'danger' ? 'Sobrecarga' : level === 'warn' ? 'Sobre el 80 %' : 'Dentro del límite';
  return (
    <div className={styles.loadRow}>
      <div className={styles.loadHead}>
        <span className={styles.loadLabel}>{label}</span>
        <span className={`${styles.loadState} ${styles[`lv_${level}`]}`}>{level === 'ok' ? '✓' : level === 'warn' ? '!' : '✕'} {text}</span>
      </div>
      <div className={styles.bar} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)} aria-valuetext={`${Math.round(pct * 100)} % de la corriente nominal. ${text}`}>
        <div className={`${styles.barFill} ${styles[`fill_${level}`]}`} style={{ width: `${Math.min(100, pct * 100)}%` }} />
        <div className={styles.line80} aria-hidden />
        <span className={styles.line80Label} aria-hidden>
          80 %
        </span>
      </div>
      <div className={styles.loadDetail}>{detail}</div>
    </div>
  );
}

type Scenario = 'normal' | 'feed-A' | 'feed-B' | 'outage';

function Tree({ state, flow, feed }: { state: RackState; flow: PowerFlow; feed: FeedId }) {
  const roots = flow.units.filter((u) => u.feed === feed);
  const devicesOn = (unitId: string) => flow.devices.filter((d) => d.psus.some((p) => p.sourceId === unitId));
  const render = (unitId: string, depth: number) => {
    const u = flow.units.find((x) => x.placementId === unitId)!;
    const children = flow.units.filter((x) => x.upsId === unitId);
    return (
      <li key={unitId}>
        <strong>{placementLabel(state, unitId)}</strong> · {formatNumber(u.outputAmps, 1)} A
        <ul className={styles.tree}>
          {children.map((c) => (depth < 3 ? render(c.placementId, depth + 1) : null))}
          {devicesOn(unitId).map((d) => (
            <li key={d.placementId}>
              {placementLabel(state, d.placementId)} <span className={styles.muted}>({d.psus.length > 1 ? `PSU ${d.psus.filter((p) => p.sourceId === unitId).map((p) => p.inlet + 1).join(',')}` : '1 PSU'})</span>
            </li>
          ))}
        </ul>
      </li>
    );
  };
  return roots.length ? <ul className={styles.tree}>{roots.map((r) => render(r.placementId, 0))}</ul> : <p className={styles.muted}>Nada conectado a este feed todavía.</p>;
}

export function EnergyPanel({ state, site }: { state: RackState; site: Site }) {
  const [scenario, setScenario] = useState<Scenario>('normal');
  const stats = useMemo(() => computeStats(state, site), [state, site]);
  const flow = useMemo(
    () =>
      computePowerFlow(state, site, {
        basis: 'peak',
        scenario: scenario === 'outage' ? 'outage' : scenario === 'normal' ? 'normal' : 'feed-down',
        failedFeeds: scenario === 'feed-A' ? ['A'] : scenario === 'feed-B' ? ['B'] : [],
      }),
    [state, site, scenario],
  );
  const normal = useMemo(() => computePowerFlow(state, site, { basis: 'typical', scenario: 'normal' }), [state, site]);
  const hasB = site.feeds.some((f) => f.id === 'B');
  const options = [
    { value: 'normal', label: 'Normal' },
    ...site.feeds.map((f) => ({ value: `feed-${f.id}`, label: `Falla ${f.id}` })),
    { value: 'outage', label: 'Corte' },
  ];
  const down = flow.devices.filter((d) => !d.powered);
  const hasEquipment = state.placements.length > 0;

  return (
    <Stack gap={4}>
      <div>
        <p className={styles.muted}>
          Escenario de prueba: ¿qué pasa si falla un feed o se va la luz? La carga mostrada es la <strong>pico</strong>.
        </p>
        <SegmentedControl aria-label="Escenario de energía" value={scenario} onValueChange={(v) => setScenario(v as Scenario)} options={options} fullWidth />
      </div>

      {scenario !== 'normal' ? (
        down.length === 0 ? (
          <Callout tone="success" title="Todo sigue encendido">
            {scenario === 'outage' ? 'Todo el equipo cuelga de un UPS: aguanta con batería durante el tiempo estimado abajo.' : 'La redundancia A/B funciona: la otra ruta lleva toda la carga.'}
          </Callout>
        ) : (
          <Callout tone="danger" title={`Se apagan ${down.length} equipo(s)`}>
            {down.map((d) => placementLabel(state, d.placementId)).join(', ')}. {scenario === 'outage' ? 'Sin UPS, un corte apaga todo al instante.' : 'No tenían una fuente en la otra ruta o la ruta restante no aguanta.'}
          </Callout>
        )
      ) : down.length > 0 && hasEquipment ? (
        <Callout tone="warning" title={`${down.length} equipo(s) sin energía`}>
          {down.map((d) => placementLabel(state, d.placementId)).join(', ')}. Conecta cada PSU en la pestaña Equipo.
        </Callout>
      ) : null}

      <section aria-label="Feeds">
        <h4 className={styles.sectionTitle}>Feeds del sitio ({site.voltage} V)</h4>
        <Stack gap={3}>
          {flow.feeds.map((f) => {
            const st = stats.feeds.find((x) => x.feed === f.feed);
            return f.live ? (
              <LoadBar
                key={f.feed}
                label={`Feed ${f.feed} · breaker ${f.breakerAmps} A`}
                value={f.amps}
                rating={f.breakerAmps}
                detail={`${formatNumber(f.amps, 1)} A (${formatNumber(f.load.watts)} W) · límite 80 % = ${formatNumber(f.breakerAmps * 0.8, 1)} A${st && site.feeds.length > 1 ? ` · si falla el otro feed: ${formatNumber(st.failoverPeakAmps, 1)} A` : ''}`}
              />
            ) : (
              <p key={f.feed} className={styles.loadDown}>
                ✕ Feed {f.feed}: sin energía en este escenario.
              </p>
            );
          })}
        </Stack>
      </section>

      <section aria-label="PDU">
        <h4 className={styles.sectionTitle}>PDU</h4>
        {stats.pdus.length === 0 ? <p className={styles.muted}>No hay PDU en el rack.</p> : null}
        <Stack gap={3}>
          {stats.pdus.map((p) => {
            const u = flow.units.find((x) => x.placementId === p.placementId);
            const amps = u?.outputAmps ?? 0;
            const live = u?.live ?? false;
            return live || scenario === 'normal' ? (
              <LoadBar
                key={p.placementId}
                label={`${placementLabel(state, p.placementId)} · Feed ${feedOfUnit(normal, p.placementId) ?? '—'} · ${p.ratedAmps} A`}
                value={amps}
                rating={p.ratedAmps}
                detail={`${formatNumber(amps, 1)} A · salidas ${p.outletsUsed}/${p.outletsTotal} · límite 80 % = ${formatNumber(p.limitAmps, 1)} A`}
              />
            ) : (
              <p key={p.placementId} className={styles.loadDown}>
                ✕ {placementLabel(state, p.placementId)}: sin energía en este escenario.
              </p>
            );
          })}
        </Stack>
      </section>

      <section aria-label="UPS">
        <h4 className={styles.sectionTitle}>UPS y autonomía</h4>
        {stats.upses.length === 0 ? <p className={styles.muted}>No hay UPS. Sin UPS, cualquier corte apaga el equipo de golpe.</p> : null}
        <Stack gap={3}>
          {stats.upses.map((u) => {
            const model = getItem(state.placements.find((p) => p.id === u.placementId)?.itemId ?? '');
            const short = u.runtimeMin !== null && u.runtimeMin < 10;
            return (
              <div key={u.placementId}>
                <LoadBar
                  label={`${placementLabel(state, u.placementId)} · ${u.ratedVA} VA / ${u.ratedW} W`}
                  value={u.peakRatio}
                  rating={1}
                  detail={`Carga pico ${formatNumber(u.peak.watts)} W / ${formatNumber(u.peak.va)} VA${model?.ups?.topology ? ` · ${model.ups.topology}` : ''}`}
                />
                <p className={styles.runtime}>
                  Autonomía estimada:{' '}
                  <strong>{u.runtimeMin === null ? 'sin carga' : `${formatNumber(u.runtimeMin, 0)} min`}</strong> con carga típica
                  {u.runtimePeakMin !== null ? <>, <strong>{formatNumber(u.runtimePeakMin, 0)} min</strong> al pico</> : null}.{' '}
                  {short ? <Badge tone="warning" icon="TriangleAlert">Menos de 10 min</Badge> : <Badge tone="neutral">Regla práctica: ≥ 10 min</Badge>}
                </p>
              </div>
            );
          })}
        </Stack>
        <p className={styles.muted}>Estimación de planificación, no una hoja de datos real.</p>
      </section>

      <section aria-label="Vista A/B">
        <h4 className={styles.sectionTitle}>Vista de feeds {hasB ? 'A / B' : ''}</h4>
        <div className={styles.abGrid}>
          {site.feeds.map((f) => (
            <div key={f.id} className={`${styles.abCol} ${f.id === 'A' ? styles.abA : styles.abB}`}>
              <div className={styles.abHead}>Feed {f.id}</div>
              <Tree state={state} flow={normal} feed={f.id} />
            </div>
          ))}
        </div>
        {!hasB ? <p className={styles.muted}>Este sitio tiene un solo feed: no hay redundancia de ruta.</p> : null}
      </section>
    </Stack>
  );
}
