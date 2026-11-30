import { useMemo } from 'react';
import { Button, Callout, Card, DataTable, Field, IconButton, KeyValue, Select, SegmentedControl, Stack, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, useToolQuery } from '../shared';
import { AVAILABILITY_TARGETS, PERIOD_LABELS, availabilityFromDowntime, availabilityFromMtbf, downtimeForAvailability, evaluateAvailabilityTree, formatNumber, type AvailabilityNode, type DowntimeResult, type Period } from './logic';
import { NumField, Steps, num, pickOne } from './common';
import styles from './sys.module.css';

const DEFAULT_ST = 'Load balancer~99.99~2|App server~99.9~2|Base de datos~99.95~2';
const DEFAULTS = { t: 'nines', p: '99.9', dt: '45', dp: 'month', st: DEFAULT_ST, mtbf: '8760', mttr: '4' };
const MODES = [{ value: 'nines', label: 'Nueves' }, { value: 'downtime', label: 'Desde caída' }, { value: 'compose', label: 'Serie / paralelo' }, { value: 'mtbf', label: 'MTBF' }];
const PERIODS: Period[] = ['day', 'week', 'month', 'year'];
interface Stage { name: string; a: string; n: string }
const parseStages = (st: string): Stage[] => st.split('|').filter(Boolean).map((s) => { const [name = '', a = '', n = '1'] = s.split('~'); return { name, a, n }; });
const encodeStages = (s: Stage[]) => s.map((x) => `${x.name.replace(/[|~]/g, ' ')}~${x.a}~${x.n}`).join('|');

function DowntimeTable({ r }: { r: DowntimeResult }) {
  return (
    <Stack gap={2}>
      <DataTable caption="Caída permitida" dense layout="table" rows={r.rows} rowKey={(x) => x.period} columns={[
        { id: 'p', header: 'Periodo', cell: (x) => PERIOD_LABELS[x.period] },
        { id: 't', header: 'Caída máxima permitida', mono: true, align: 'end', cell: (x) => x.text },
      ]} />
      <p className={styles.muted}>{r.ninesText}</p>
    </Stack>
  );
}

export default function AvailabilityTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = pickOne(q.t, ['nines', 'downtime', 'compose', 'mtbf'] as const, 'nines');
  const p = num(q.p);
  const nines = p !== null ? downtimeForAvailability(p) : null;
  const dt = num(q.dt);
  const dp = pickOne(q.dp, PERIODS, 'month');
  const fromDt = dt !== null ? availabilityFromDowntime(dt * 60, dp) : null;
  const stages = useMemo(() => parseStages(q.st), [q.st]);
  const setStages = (s: Stage[]) => set({ st: encodeStages(s) });
  const patch = (i: number, x: Partial<Stage>) => setStages(stages.map((s, k) => (k === i ? { ...s, ...x } : s)));
  const tree = useMemo((): { node: AvailabilityNode | null; err: string | null } => {
    if (stages.length === 0) return { node: null, err: 'Añade al menos una etapa.' };
    const items: AvailabilityNode[] = [];
    for (const s of stages) {
      const a = num(s.a); const n = num(s.n);
      if (a === null || a < 0 || a > 100) return { node: null, err: `La disponibilidad de "${s.name || 'etapa'}" debe ser un número entre 0 y 100.` };
      if (n === null || !Number.isInteger(n) || n < 1 || n > 10) return { node: null, err: `Las réplicas de "${s.name || 'etapa'}" deben ser un entero entre 1 y 10.` };
      const comp = (k: number): AvailabilityNode => ({ type: 'component', name: n > 1 ? `${s.name} ${k + 1}` : s.name || 'Etapa', percent: a });
      items.push(n === 1 ? comp(0) : { type: 'parallel', name: s.name || 'Etapa', items: Array.from({ length: n }, (_, k) => comp(k)) });
    }
    return { node: { type: 'serial', name: 'Servicio completo', items }, err: null };
  }, [stages]);
  const total = tree.node ? evaluateAvailabilityTree(tree.node) : null;
  const totalDown = total && total.ok ? downtimeForAvailability(total.value.percent) : null;
  const mtbf = num(q.mtbf); const mttr = num(q.mttr);
  const mt = mtbf !== null && mttr !== null ? availabilityFromMtbf(mtbf, mttr) : null;

  return (
    <Stack gap={4}>
      <SegmentedControl fullWidth aria-label="Función" value={mode} onValueChange={(v) => set({ t: v })} options={MODES} />

      {mode === 'nines' && (
        <div className={styles.cols}>
          <Card padding="md" title="Disponibilidad objetivo">
            <Stack gap={3}>
              <NumField label={<><Term id="sla">SLA</Term> de disponibilidad</>} value={q.p} onChange={(v) => set({ p: v })} unit="%" error={q.p.trim() !== '' && p === null ? 'Escribe un porcentaje, por ejemplo 99,95.' : nines && !nines.ok ? nines.error.message : undefined} />
              <div className={styles.chips}>{AVAILABILITY_TARGETS.map((t) => <button key={t.percent} type="button" className={styles.chip} aria-pressed={p === t.percent} onClick={() => set({ p: String(t.percent) })}>{t.percent} %</button>)}</div>
            </Stack>
          </Card>
          <div className={styles.results}>
            {nines && nines.ok && (
              <>
                <BigAnswer label={`Caída permitida al año con ${formatNumber(nines.value.percent, 5)} %`} value={nines.value.rows.find((r) => r.period === 'year')!.text} />
                <DowntimeTable r={nines.value} />
                <Steps steps={nines.value.steps} />
              </>
            )}
          </div>
          <Card padding="md" title="Tabla de nueves">
            <DataTable caption="Niveles de disponibilidad habituales" dense layout="auto" rows={AVAILABILITY_TARGETS} rowKey={(t) => String(t.percent)} onRowClick={(t) => set({ p: String(t.percent) })} columns={[
              { id: 'p', header: 'Disponibilidad', mono: true, stacked: 'title', cell: (t) => `${t.percent} %` },
              { id: 'y', header: 'Caída al año', mono: true, cell: (t) => { const r = downtimeForAvailability(t.percent); return r.ok ? r.value.rows.find((x) => x.period === 'year')!.text : ''; } },
              { id: 'm', header: 'Al mes', mono: true, cell: (t) => { const r = downtimeForAvailability(t.percent); return r.ok ? r.value.rows.find((x) => x.period === 'month')!.text : ''; } },
              { id: 'u', header: 'Uso típico', cell: (t) => t.typicalUse },
            ]} />
            <p className={styles.faint}>Convención: año de 365 días y mes = un doceavo del año.</p>
          </Card>
        </div>
      )}

      {mode === 'downtime' && (
        <div className={styles.cols}>
          <Card padding="md" title="¿Qué disponibilidad tuve?">
            <Stack gap={3}>
              <NumField label="Tiempo caído" value={q.dt} onChange={(v) => set({ dt: v })} unit="min" error={q.dt.trim() !== '' && dt === null ? 'Escribe los minutos de caída.' : undefined} />
              <Field label="En un periodo de"><Select value={dp} onValueChange={(v) => set({ dp: v })} options={PERIODS.map((x) => ({ value: x, label: { day: 'un día', week: 'una semana', month: 'un mes', year: 'un año' }[x] }))} /></Field>
            </Stack>
          </Card>
          <div className={styles.results}>
            {fromDt && !fromDt.ok && <Callout tone="warning" live>{fromDt.error.message}</Callout>}
            {fromDt && fromDt.ok && (
              <>
                <BigAnswer label="Disponibilidad medida" value={`${formatNumber(fromDt.value.percent, 4)} %`} />
                <Steps steps={fromDt.value.steps} />
              </>
            )}
          </div>
        </div>
      )}

      {mode === 'compose' && (
        <Stack gap={4}>
          <Card padding="md" title="Etapas en serie, con réplicas en paralelo" description="Cada etapa es un componente; si tiene varias réplicas, basta con que una funcione.">
            <Stack gap={3}>
              {stages.map((s, i) => (
                <div key={i} className={styles.row}>
                  <div className={styles.rowName}><Field label={i === 0 ? 'Etapa' : <span className={styles.sr}>Etapa</span>}><TextInput value={s.name} aria-label={`Nombre etapa ${i + 1}`} onValueChange={(v) => patch(i, { name: v })} /></Field></div>
                  <Field label={i === 0 ? 'Disp. (%)' : <span className={styles.sr}>Disponibilidad</span>}><TextInput mono inputMode="decimal" aria-label={`Disponibilidad etapa ${i + 1}`} value={s.a} onValueChange={(v) => patch(i, { a: v })} /></Field>
                  <Field label={i === 0 ? 'Réplicas' : <span className={styles.sr}>Réplicas</span>}><TextInput mono inputMode="numeric" aria-label={`Réplicas etapa ${i + 1}`} value={s.n} onValueChange={(v) => patch(i, { n: v })} /></Field>
                  <IconButton label={`Quitar ${s.name || 'etapa'}`} icon="Trash2" variant="ghost" onClick={() => setStages(stages.filter((_, k) => k !== i))} />
                </div>
              ))}
              <div className={styles.chips}>
                <Button size="sm" variant="secondary" icon="Plus" onClick={() => setStages([...stages, { name: 'Nueva etapa', a: '99.9', n: '1' }])}>Añadir etapa</Button>
                <button type="button" className={styles.chip} onClick={() => set({ st: 'Server único~99.9~1' })}>Un solo server</button>
                <button type="button" className={styles.chip} onClick={() => set({ st: DEFAULT_ST })}>Tres capas redundantes</button>
                <button type="button" className={styles.chip} onClick={() => set({ st: 'Router~99.9~1|Switch~99.95~1|Server~99.9~1|Disk array~99.9~1' })}>Todo en serie</button>
              </div>
              {tree.err && <Callout tone="warning" live>{tree.err}</Callout>}
            </Stack>
          </Card>
          {total && total.ok && (
            <div className={styles.cols}>
              <Card padding="md" title="Diagrama">
                <div className={styles.stages}>
                  {total.value.children.map((c, i) => (
                    <div key={i} style={{ display: 'contents' }}>
                      {i > 0 && <span className={styles.stageArrow} aria-hidden>→</span>}
                      <div className={styles.stage}>
                        <strong>{c.name.replace(/ \d+$/, '')}</strong>
                        {c.type === 'parallel' ? c.children.map((r, k) => <span key={k} className={styles.replica}>{formatNumber(r.percent, 3)} %</span>) : <span className={styles.replica}>{formatNumber(c.percent, 3)} %</span>}
                        <span className={styles.faint}>etapa: {formatNumber(c.percent, 4)} %</span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
              <div className={styles.results}>
                <BigAnswer label="Disponibilidad del servicio completo" value={`${formatNumber(total.value.percent, 5)} %`} sub={totalDown && totalDown.ok ? `Caída ≈ ${totalDown.value.rows.find((r) => r.period === 'year')!.text} al año` : undefined} />
                {totalDown && totalDown.ok && <DowntimeTable r={totalDown.value} />}
                <KeyValue dense items={[
                  { label: 'Serie', value: 'A = A₁ × A₂ × … (todas deben funcionar)' },
                  { label: 'Paralelo', value: 'A = 1 − (1−A₁)(1−A₂)… (basta una)' },
                ]} />
                <Callout tone="info" title="Supuestos">Las fallas se consideran independientes y el failover instantáneo y perfecto. En la realidad una caída compartida (misma energía, mismo switch, mismo bug) rompe la independencia: el resultado es un techo teórico.</Callout>
              </div>
            </div>
          )}
        </Stack>
      )}

      {mode === 'mtbf' && (
        <div className={styles.cols}>
          <Card padding="md" title={<><Term id="mtbf">MTBF</Term> y <Term id="mttr">MTTR</Term></>}>
            <Stack gap={3}>
              <NumField label="MTBF: horas entre fallas" value={q.mtbf} onChange={(v) => set({ mtbf: v })} unit="h" />
              <NumField label="MTTR: horas para reparar" value={q.mttr} onChange={(v) => set({ mttr: v })} unit="h" />
              <div className={styles.chips}>
                <button type="button" className={styles.chip} onClick={() => set({ mtbf: '8760', mttr: '4' })}>1 falla al año, 4 h de reparación</button>
                <button type="button" className={styles.chip} onClick={() => set({ mtbf: '8760', mttr: '0.5' })}>Con repuesto en sitio: 30 min</button>
              </div>
            </Stack>
          </Card>
          <div className={styles.results}>
            {mt && !mt.ok && <Callout tone="warning" live>{mt.error.message}</Callout>}
            {mt && mt.ok && (
              <>
                <BigAnswer label="Disponibilidad" value={`${formatNumber(mt.value.percent, 4)} %`} sub="A = MTBF ÷ (MTBF + MTTR)" />
                <DowntimeTable r={mt.value.downtime} />
                <p className={styles.muted}>Reducir el MTTR (repuestos a mano, hot-swap, procedimientos probados) mejora la disponibilidad tanto como alargar el MTBF.</p>
                <Steps steps={mt.value.steps} />
              </>
            )}
          </div>
        </div>
      )}
    </Stack>
  );
}
