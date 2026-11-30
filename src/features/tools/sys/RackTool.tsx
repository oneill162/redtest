import { useMemo } from 'react';
import { Button, Callout, Card, DataTable, Field, IconButton, KeyValue, Select, SegmentedControl, Stack, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, useToolQuery } from '../shared';
import { COMMON_RACK_SIZES, MM_PER_U, RACK_DEPTHS, RACK_FACTS, RACK_WIDTHS, devicesThatFit, fitDevices, formatNumber, lengthToUnits, unitsToLength, type RackDevice } from './logic';
import { NumField, Steps, num, pickOne } from './common';
import styles from './sys.module.css';

const DEFAULT_DEV = 'Switch 48p~1~2|Patch panel~1~2|Server 1U~1~6|Server 2U~2~4|Storage 2U~2~1|UPS 3U~3~1';
const DEFAULTS = { t: 'convert', u: '42', len: '1000', lu: 'mm', rack: '42', res: '2', dev: DEFAULT_DEV, du: '2' };
const MODES = [{ value: 'convert', label: 'Convertir' }, { value: 'plan', label: 'Planificar rack' }, { value: 'ref', label: 'Referencia' }];

interface Dev { name: string; u: string; n: string }
const parseDev = (s: string): Dev[] => s.split('|').filter(Boolean).map((x) => { const [name = '', u = '1', n = '1'] = x.split('~'); return { name, u, n }; });
const encodeDev = (d: Dev[]) => d.map((x) => `${x.name.replace(/[|~]/g, ' ')}~${x.u}~${x.n}`).join('|');
const DEV_PRESETS: Array<[string, number]> = [['Switch', 1], ['Patch panel', 1], ['Server 1U', 1], ['Server 2U', 2], ['Server 4U', 4], ['Storage 2U', 2], ['UPS 3U', 3], ['PDU 1U', 1]];

export default function RackTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = pickOne(q.t, ['convert', 'plan', 'ref'] as const, 'convert');
  const u = num(q.u);
  const len = num(q.len);
  const toLen = u !== null ? unitsToLength(u) : null;
  const toU = len !== null ? lengthToUnits(len, q.lu === 'in' ? 'in' : 'mm') : null;
  const rackU = num(q.rack) ?? 0; const reserved = num(q.res) ?? 0;
  const devs = useMemo(() => parseDev(q.dev), [q.dev]);
  const setDevs = (d: Dev[]) => set({ dev: encodeDev(d) });
  const patch = (i: number, x: Partial<Dev>) => setDevs(devs.map((d, k) => (k === i ? { ...d, ...x } : d)));
  const list: RackDevice[] = devs.map((d) => ({ name: d.name || 'Equipo', units: num(d.u) ?? 0, quantity: num(d.n) ?? 1 }));
  const fit = fitDevices(rackU, list, reserved);
  const du = num(q.du);
  const same = du !== null ? devicesThatFit(rackU, du, reserved) : null;

  // top-down list of U slots for the drawing
  const slots = useMemo(() => {
    if (!fit.ok) return [];
    const out: Array<{ u: number; label: string; cls: string }> = [];
    const byU = new Map<number, { label: string; cls: string }>();
    const reservedStart = fit.value.rackUnits - fit.value.reservedUnits;
    fit.value.placements.forEach((p, i) => {
      if (!p.fits) return;
      for (let k = p.startU; k <= p.endU; k++) byU.set(k, { label: k === p.startU ? `${p.name}${p.quantity > 1 ? ' ×' + p.quantity : ''}` : '', cls: `c${i % 4}` });
    });
    for (let k = fit.value.rackUnits; k >= 1; k--) {
      const hit = byU.get(k);
      out.push({ u: k, label: hit?.label ?? (k > reservedStart ? 'reservado' : ''), cls: hit ? hit.cls : k > reservedStart ? 'reserved' : '' });
    }
    return out;
  }, [fit]);

  return (
    <Stack gap={4}>
      <SegmentedControl fullWidth aria-label="Función" value={mode} onValueChange={(v) => set({ t: v })} options={MODES} />

      {mode === 'convert' && (
        <div className={`${styles.cols} ${styles.colsEven}`}>
          <Card padding="md" title={<>De <Term id="rack-unit">U</Term> a milímetros</>}>
            <Stack gap={3}>
              <NumField label="Unidades de rack (U)" value={q.u} onChange={(v) => set({ u: v })} unit="U" error={q.u.trim() !== '' && u === null ? 'Escribe un número.' : toLen && !toLen.ok ? toLen.error.message : undefined} />
              <div className={styles.chips}>{COMMON_RACK_SIZES.map((s) => <button key={s} type="button" className={styles.chip} aria-pressed={u === s} onClick={() => set({ u: String(s) })}>{s} U</button>)}</div>
              {toLen && toLen.ok && (
                <>
                  <BigAnswer label={`${toLen.value.units} U equivalen a`} value={`${formatNumber(toLen.value.mm, 2)} mm`} sub={`${formatNumber(toLen.value.inches, 2)} in · un equipo de ${toLen.value.units} U mide ${formatNumber(toLen.value.deviceMm, 2)} mm reales`} />
                  <Steps steps={toLen.value.steps} />
                </>
              )}
            </Stack>
          </Card>
          <Card padding="md" title="De longitud a U">
            <Stack gap={3}>
              <div className={styles.pair}>
                <NumField label="Longitud" value={q.len} onChange={(v) => set({ len: v })} error={q.len.trim() !== '' && len === null ? 'Escribe un número.' : toU && !toU.ok ? toU.error.message : undefined} />
                <Field label="Unidad"><Select value={q.lu === 'in' ? 'in' : 'mm'} onValueChange={(v) => set({ lu: v })} options={[{ value: 'mm', label: 'mm' }, { value: 'in', label: 'pulgadas' }]} /></Field>
              </div>
              {toU && toU.ok && (
                <>
                  <BigAnswer label="Caben" value={`${toU.value.wholeUnits} U`} sub={`${formatNumber(toU.value.exactUnits, 2)} U exactas · sobran ${formatNumber(toU.value.leftoverMm, 1)} mm`} />
                  <p className={styles.muted}>1 U = {MM_PER_U} mm = 1,75 in. Divide la longitud entre 44,45 mm y quédate con la parte entera.</p>
                </>
              )}
            </Stack>
          </Card>
        </div>
      )}

      {mode === 'plan' && (
        <div className={styles.cols}>
          <Card padding="md" title="Rack y equipos">
            <Stack gap={3}>
              <div className={styles.pair}>
                <Field label="Altura del rack"><Select value={String(rackU)} onValueChange={(v) => set({ rack: v })} options={COMMON_RACK_SIZES.map((s) => ({ value: String(s), label: `${s} U` }))} /></Field>
                <NumField label="U reservadas arriba" value={q.res} onChange={(v) => set({ res: v })} inputMode="numeric" hint="Crecimiento, PDU, cableado." />
              </div>
              {devs.map((d, i) => (
                <div key={i} className={styles.row}>
                  <div className={styles.rowName}><Field label={i === 0 ? 'Equipo' : <span className={styles.sr}>Equipo</span>}><TextInput value={d.name} aria-label={`Nombre ${i + 1}`} onValueChange={(v) => patch(i, { name: v })} /></Field></div>
                  <Field label={i === 0 ? 'U' : <span className={styles.sr}>U</span>}><TextInput mono inputMode="numeric" aria-label={`Altura en U ${i + 1}`} value={d.u} onValueChange={(v) => patch(i, { u: v })} /></Field>
                  <Field label={i === 0 ? 'Cant.' : <span className={styles.sr}>Cantidad</span>}><TextInput mono inputMode="numeric" aria-label={`Cantidad ${i + 1}`} value={d.n} onValueChange={(v) => patch(i, { n: v })} /></Field>
                  <IconButton label={`Quitar ${d.name || 'equipo'}`} icon="Trash2" variant="ghost" onClick={() => setDevs(devs.filter((_, k) => k !== i))} />
                </div>
              ))}
              <div className={styles.chips} role="group" aria-label="Añadir equipo">
                {DEV_PRESETS.map(([n, h]) => <button key={n} type="button" className={styles.chip} onClick={() => setDevs([...devs, { name: n, u: String(h), n: '1' }])}>+ {n}</button>)}
                <Button size="sm" variant="secondary" onClick={() => set({ dev: '' })}>Vaciar</Button>
              </div>
            </Stack>
          </Card>
          <div className={styles.results}>
            {!fit.ok && <Callout tone="warning" live>{fit.error.message}</Callout>}
            {fit.ok && (
              <>
                <BigAnswer label={fit.value.allFit ? 'Todo cabe' : 'No cabe'} value={fit.value.allFit ? `${fit.value.freeUnits} U libres` : `faltan ${fit.value.missingUnits} U`} sub={`${fit.value.usedUnits} de ${fit.value.usableUnits} U utilizables ocupadas (${fit.value.utilizationPercent.toFixed(0)} %)`} />
                {!fit.value.allFit && <Callout tone="danger">{fit.value.placements.filter((p) => !p.fits).map((p) => p.name).join(', ')} no cabe en el rack. Quita equipos, reduce las U reservadas o usa otro rack.</Callout>}
                <div role="img" aria-label="Dibujo del rack, U1 abajo" className={styles.rack}>
                  {slots.map((s) => <div key={s.u} className={`${styles.slot} ${s.cls ? styles[s.cls] : ''} ${s.label ? styles.used : ''}`}><span style={{ width: '2rem' }}>{s.u}</span>{s.label}</div>)}
                </div>
                <p className={styles.faint}>U1 está abajo. Lo pesado (UPS, storage) va abajo para bajar el centro de gravedad.</p>
                {fit.value.notes.map((n, i) => <p key={i} className={styles.faint}>{n}</p>)}
              </>
            )}
            <Card padding="md" title="¿Cuántos equipos iguales caben?" variant="sunken">
              <Stack gap={2}>
                <NumField label="Altura del equipo (U)" value={q.du} onChange={(v) => set({ du: v })} unit="U" inputMode="numeric" />
                {same && same.ok && <KeyValue dense items={[{ label: 'Caben', value: String(same.value.count) }, { label: 'U ocupadas', value: String(same.value.usedUnits) }, { label: 'U sobrantes', value: String(same.value.leftoverUnits) }]} />}
                {same && !same.ok && <Callout tone="warning">{same.error.message}</Callout>}
              </Stack>
            </Card>
          </div>
        </div>
      )}

      {mode === 'ref' && (
        <>
          <Card padding="md" title="Datos clave"><ul className={styles.notes}>{RACK_FACTS.map((f, i) => <li key={i}>{f}</li>)}</ul></Card>
          <Card padding="md" title="Anchos de rack"><DataTable caption="Anchos de rack" dense layout="auto" rows={RACK_WIDTHS} rowKey={(r) => r.id} columns={[{ id: 'n', header: 'Tipo', stacked: 'title', cell: (r) => r.name }, { id: 'v', header: 'Medida', cell: (r) => r.value }, { id: 'o', header: 'Nota', cell: (r) => r.note }]} /></Card>
          <Card padding="md" title="Profundidades"><DataTable caption="Profundidades de rack" dense layout="auto" rows={RACK_DEPTHS} rowKey={(r) => r.id} columns={[{ id: 'n', header: 'Profundidad', stacked: 'title', cell: (r) => r.name }, { id: 'o', header: 'Cuándo', cell: (r) => r.note }]} /></Card>
        </>
      )}
    </Stack>
  );
}
