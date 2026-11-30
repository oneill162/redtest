import { useMemo } from 'react';
import { Button, Callout, Card, DataTable, Field, IconButton, KeyValue, Select, Stack, SegmentedControl, Switch, TextInput, Term } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, useToolQuery } from '../shared';
import { COMMON_CIRCUITS, calculatePower, checkCircuit, estimateUpsRuntime, formatNumber, sizeUps, type EquipmentItem } from './logic';
import { NumField, Steps, num, pct } from './common';
import styles from './sys.module.css';

interface Row { name: string; watts: string; qty: string }
const DEFAULT_EQ = 'Server 1U~350~4|Switch 48p~150~2|Firewall 1U~100~1|Storage 2U~500~1';
const DEFAULTS = { eq: DEFAULT_EQ, circ: '230/16', red: '0', tariff: '', avg: '70', grow: '20', bv: '12', bah: '9', bn: '16', health: '100', chem: 'agm' };
const EQUIP_PRESETS: Array<{ name: string; watts: number }> = [
  { name: 'Server 1U', watts: 350 }, { name: 'Server 2U', watts: 600 }, { name: 'Switch 24p', watts: 60 }, { name: 'Switch 48p', watts: 150 },
  { name: 'Router', watts: 50 }, { name: 'Firewall 1U', watts: 100 }, { name: 'Storage 2U', watts: 500 }, { name: 'NAS 4 bahías', watts: 60 },
];

function parseRows(eq: string): Row[] {
  return eq.split('|').filter((s) => s !== '').map((s) => {
    const [name = '', watts = '', qty = '1'] = s.split('~');
    return { name, watts, qty };
  });
}
const encodeRows = (rows: Row[]) => rows.map((r) => `${r.name.replace(/[|~]/g, ' ')}~${r.watts}~${r.qty}`).join('|');

function Gauge({ label, value, text, line, lineLabel }: { label: string; value: number; text: string; line?: number; lineLabel?: string }) {
  const tone = line !== undefined && value > 100 ? 'danger' : line !== undefined && value > line ? 'warning' : '';
  return (
    <div>
      <div className={styles.gaugeLabel}><span>{label}</span><b className={styles.mono}>{text}</b></div>
      <div className={styles.gauge} role="img" aria-label={`${label}: ${text}${line !== undefined && value > line ? ', sobre la línea de ' + line + ' %' : ''}`}>
        <div className={`${styles.gaugeFill} ${tone ? styles[tone] : ''}`} style={{ width: pct(value) }} />
        {line !== undefined && <div className={styles.gaugeLine} style={{ left: `${line}%` }} title={lineLabel} />}
      </div>
    </div>
  );
}

export default function PowerTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const rows = useMemo(() => parseRows(q.eq), [q.eq]);
  const setRows = (next: Row[]) => set({ eq: encodeRows(next) });
  const patchRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const valid = rows.map((r) => { const w = num(r.watts); const n = num(r.qty); return w !== null && w >= 0 && n !== null && n >= 1 && Number.isInteger(n); });
  const items: EquipmentItem[] = rows.filter((_, i) => valid[i]).map((r) => ({ name: r.name || 'Equipo', watts: num(r.watts) ?? 0, quantity: num(r.qty) ?? 1 }));
  const tariff = num(q.tariff);
  const avg = num(q.avg) ?? 100;
  const power = useMemo(() => (items.length > 0 ? calculatePower({ items, averageLoadPercent: avg, ...(tariff ? { tariffPerKwh: tariff } : {}) }) : null), [q.eq, avg, tariff]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = power && power.ok ? power.value : null;

  const [cv, cb] = q.circ.split('/').map(Number);
  const circuit = p ? checkCircuit({ loadVa: p.totalVa, voltage: cv ?? 230, breakerAmps: cb ?? 16, redundantFeeds: q.red === '1' }) : null;
  const c = circuit && circuit.ok ? circuit.value : null;
  const grow = num(q.grow) ?? 20;
  const ups = p ? sizeUps({ loadWatts: p.totalWatts, loadVa: p.totalVa, growthPercent: grow }) : null;
  const u = ups && ups.ok ? ups.value : null;
  const bv = num(q.bv); const bah = num(q.bah); const bn = num(q.bn); const health = num(q.health) ?? 100;
  const runtime = p && bv && bah && bn ? estimateUpsRuntime({ loadWatts: p.totalWatts, batteryVoltage: bv, batteryAh: bah, batteryCount: bn, batteryHealthPercent: health, peukertExponent: q.chem === 'li' ? 1.05 : 1.25 }) : null;
  const rt = runtime && runtime.ok ? runtime.value : null;

  return (
    <Stack gap={4}>
      <div className={styles.cols}>
        <Card padding="md" title="Equipos" description="Watts reales de cada unidad (placa o medidor).">
          <Stack gap={3}>
            {rows.map((r, i) => (
              <div key={i} className={styles.row}>
                <div className={styles.rowName}><Field label={i === 0 ? 'Nombre' : <span className={styles.sr}>Nombre</span>}><TextInput value={r.name} aria-label={`Nombre del equipo ${i + 1}`} onValueChange={(v) => patchRow(i, { name: v })} /></Field></div>
                <Field label={i === 0 ? 'Watts' : <span className={styles.sr}>Watts</span>} error={!valid[i] && (num(r.watts) === null || num(r.watts)! < 0) ? 'Número' : undefined}><TextInput mono inputMode="decimal" aria-label={`Watts del equipo ${i + 1}`} value={r.watts} onValueChange={(v) => patchRow(i, { watts: v })} /></Field>
                <Field label={i === 0 ? 'Cant.' : <span className={styles.sr}>Cantidad</span>} error={!valid[i] && num(r.qty) === null ? 'Entero' : undefined}><TextInput mono inputMode="numeric" aria-label={`Cantidad del equipo ${i + 1}`} value={r.qty} onValueChange={(v) => patchRow(i, { qty: v })} /></Field>
                <IconButton label={`Quitar ${r.name || 'equipo'}`} icon="Trash2" variant="ghost" onClick={() => setRows(rows.filter((_, k) => k !== i))} />
              </div>
            ))}
            <div className={styles.chips} role="group" aria-label="Añadir equipo típico">
              {EQUIP_PRESETS.map((e) => <button key={e.name} type="button" className={styles.chip} onClick={() => setRows([...rows, { name: e.name, watts: String(e.watts), qty: '1' }])}>+ {e.name} {e.watts} W</button>)}
              <Button size="sm" variant="secondary" icon="Plus" onClick={() => setRows([...rows, { name: 'Equipo', watts: '100', qty: '1' }])}>Fila vacía</Button>
            </div>
            <p className={styles.faint}>Los watts de los presets son valores típicos de referencia; el consumo real depende del modelo y de la carga.</p>
          </Stack>
        </Card>

        <div className={styles.results}>
          {!p && <Callout tone="warning" live>Añade al menos un equipo con watts y cantidad válidos.</Callout>}
          {p && (
            <>
              <BigAnswer label="Carga total" value={`${formatNumber(p.totalWatts, 0)} W`} sub={`${formatNumber(p.totalVa, 0)} VA · factor de potencia ${p.powerFactor.toFixed(2)}`} />
              <KeyValue dense items={[
                ...p.amps.map((a) => ({ label: 'Corriente', value: a.text })),
                { label: <><Term id="btu">BTU/h</Term> de calor</>, value: formatNumber(p.btuPerHour, 0) },
                { label: 'Refrigeración necesaria', value: `${formatNumber(p.coolingKw, 2)} kW · ${formatNumber(p.coolingTons, 2)} toneladas` },
              ]} />
              <Card padding="md" title="Reparto de la carga" variant="sunken">
                <Stack gap={2}>
                  {p.items.map((it, i) => <Gauge key={i} label={`${it.name} × ${it.quantity}`} value={it.sharePercent} text={`${formatNumber(it.totalWatts, 0)} W · ${it.sharePercent.toFixed(0)} %`} />)}
                </Stack>
              </Card>
              {p.notes.map((n, i) => <p key={i} className={styles.faint}>{n}</p>)}
            </>
          )}
        </div>
      </div>

      {p && (
        <Card padding="md" title="Circuito o PDU: la línea del 80 %" description="Una carga continua no debe pasar del 80 % del breaker.">
          <Stack gap={3}>
            <div className={styles.pair}>
              <Field label="Circuito">
                <Select value={q.circ} onValueChange={(v) => set({ circ: v })} options={COMMON_CIRCUITS.map((x) => ({ value: `${x.voltage}/${x.breakerAmps}`, label: `${x.label} · ${x.connector}` }))} />
              </Field>
              <Field label="Alimentación">
                <Switch checked={q.red === '1'} onCheckedChange={(on) => set({ red: on ? '1' : '0' })} description="Dos PDUs A+B: cada una debe aguantar todo sola.">Redundante A+B</Switch>
              </Field>
            </div>
            {c && (
              <>
                <Gauge label={`Carga sobre el breaker de ${c.breakerAmps} A`} value={c.utilizationPercent} text={`${c.loadAmps.toFixed(1)} A · ${c.utilizationPercent.toFixed(0)} %`} line={80} lineLabel="Límite del 80 %" />
                <div className={`${styles.verdict} ${c.status === 'ok' ? styles.good : c.status === 'overload' ? styles.bad : styles.warn}`} role="status">
                  <strong>{c.status === 'ok' ? 'Dentro del límite' : c.status === 'overload' ? 'Sobrecarga' : 'Pasa del 80 %'}</strong>
                  <span>{c.statusText}</span>
                  <span className={styles.faint}>Límite continuo: {c.continuousLimitAmps.toFixed(1)} A ({formatNumber(c.continuousLimitVa, 0)} VA). Margen: {c.headroomAmps.toFixed(1)} A.</span>
                </div>
                {c.redundant && <p className={styles.muted}>{c.redundant.note}</p>}
                <Steps steps={c.steps} />
              </>
            )}
          </Stack>
        </Card>
      )}

      {p && (
        <Card padding="md" title={<><Term id="ups">UPS</Term>: tamaño y autonomía</>}>
          <Stack gap={3}>
            <NumField label="Margen de crecimiento (%)" value={q.grow} onChange={(v) => set({ grow: v })} unit="%" hint="Regla práctica: 20-30 % para crecer sin cambiar la UPS." />
            {u && (
              <>
                <div className={`${styles.verdict} ${u.recommended ? styles.good : styles.warn}`}>
                  <strong>{u.recommended ? `UPS recomendada: ${formatNumber(u.recommended.va, 0)} VA / ${formatNumber(u.recommended.watts, 0)} W` : 'Supera las UPS estándar de la lista'}</strong>
                  <span>Necesitas al menos {formatNumber(u.minimumUpsVa, 0)} VA (límite que manda: {u.limitingFactor === 'watts' ? 'watts' : 'VA'}).</span>
                </div>
                {u.recommended && <Gauge label="Carga de la UPS con el crecimiento" value={u.recommended.loadPercentWithGrowth} text={`hoy ${u.recommended.loadPercentToday.toFixed(0)} % → ${u.recommended.loadPercentWithGrowth.toFixed(0)} %`} line={80} lineLabel="80 % de la UPS" />}
                <Steps steps={u.steps} title="Cómo se dimensiona la UPS" />
              </>
            )}
            <Divider2 />
            <strong>Autonomía estimada</strong>
            <div className={styles.trio}>
              <NumField label="V por batería" value={q.bv} onChange={(v) => set({ bv: v })} />
              <NumField label="Ah por batería" value={q.bah} onChange={(v) => set({ bah: v })} />
              <NumField label="Baterías" value={q.bn} onChange={(v) => set({ bn: v })} inputMode="numeric" />
            </div>
            <div className={styles.pair}>
              <Field label="Química">
                <SegmentedControl fullWidth aria-label="Química de batería" value={q.chem} onValueChange={(v) => set({ chem: v })} options={[{ value: 'agm', label: 'Plomo (AGM)' }, { value: 'li', label: 'Litio' }]} />
              </Field>
              <NumField label="Salud de la batería (%)" value={q.health} onChange={(v) => set({ health: v })} unit="%" />
            </div>
            {rt ? (
              <>
                <BigAnswer label="Autonomía a plena carga actual" value={`≈ ${rt.estimatedText}`} sub={`Estimación. Con descarga lenta (ideal): ${rt.idealText}.`} />
                <Callout tone="warning" title="Es una estimación, no una promesa">
                  <ul className={styles.notes}>{rt.caveats.map((cv2, i) => <li key={i}>{cv2}</li>)}</ul>
                </Callout>
                <ul className={styles.notes}>{rt.model.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                <Steps steps={rt.steps} />
              </>
            ) : <Callout tone="info">Escribe voltaje, Ah y cantidad de baterías para estimar cuánto aguanta. Las UPS grandes usan muchas baterías en serie y paralelo.</Callout>}
          </Stack>
        </Card>
      )}

      {p && (
        <Card padding="md" title="Energía y costo mensual">
          <Stack gap={3}>
            <div className={styles.pair}>
              <NumField label="Carga promedio (%)" value={q.avg} onChange={(v) => set({ avg: v })} unit="%" hint="Los servers rara vez trabajan al 100 %." />
              <NumField label="Tarifa por kWh" value={q.tariff} onChange={(v) => set({ tariff: v })} placeholder="0,15" hint="Opcional, en tu moneda." />
            </div>
            <DataTable caption="Consumo de energía" dense layout="table" rows={[
              { k: 'Por día', v: `${formatNumber(p.energy.kwhPerDay, 1)} kWh` },
              { k: 'Por mes', v: `${formatNumber(p.energy.kwhPerMonth, 0)} kWh${p.energy.costPerMonth !== null ? ` · ${formatNumber(p.energy.costPerMonth, 2)}` : ''}` },
              { k: 'Por año', v: `${formatNumber(p.energy.kwhPerYear, 0)} kWh${p.energy.costPerYear !== null ? ` · ${formatNumber(p.energy.costPerYear, 2)}` : ''}` },
            ]} rowKey={(r) => r.k} columns={[{ id: 'k', header: 'Periodo', cell: (r) => r.k }, { id: 'v', header: 'Energía y costo', mono: true, cell: (r) => r.v }]} />
            <Steps steps={p.steps} />
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

function Divider2() {
  return <hr style={{ border: 0, borderTop: 'var(--border-width) solid var(--color-border)', width: '100%' }} />;
}


