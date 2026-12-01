/** Work orders: list, brief, live checklist, submit and score. */
import { useMemo } from 'react';
import { Badge, Button, Callout, Card, Grid, Icon, Page, ProgressBar, Stack, confirm, useLocalState } from '@/ui';
import { navigate } from '@/app/router';
import { useProgress } from '@/lib/progress';
import { PD_TYPES, evaluateWorkOrder, getItem, getWorkOrderSummary, listWorkOrders, referenceSolution, startWorkOrder } from './logic';
import { Bench, type BenchApi } from './Bench';
import { BASE_PATH, remainingStock, usePersistedRack } from './util';
import styles from './Rack.module.css';

export const orderProgressId = (id: string) => `rack-order-${id}`;
const LEVEL = { 1: 'Inicial', 2: 'Intermedio', 3: 'Avanzado' } as const;

export function OrdersList() {
  const orders = listWorkOrders();
  return (
    <Page title="Órdenes de trabajo" subtitle="Encargos reales de montaje: lee el pedido, arma el rack y entrégalo para que lo califiquen." back={{ to: BASE_PATH, label: 'Montaje de rack' }} width="wide">
      <Grid min="md">
        {orders.map((o) => (
          <OrderCard key={o.id} o={o} />
        ))}
      </Grid>
    </Page>
  );
}

function OrderCard({ o }: { o: ReturnType<typeof listWorkOrders>[number] }) {
  const e = useProgress((s) => s.entries[`assembly:${orderProgressId(o.id)}`]);
  return (
    <Card
      title={o.title}
      description={o.brief.length > 150 ? `${o.brief.slice(0, 150)}…` : o.brief}
      icon="ClipboardList"
      to={`${BASE_PATH}/ordenes/${o.id}`}
      aside={e ? <Badge tone="success" icon="Check">{Math.round(e.score * 100)}</Badge> : <Badge tone="neutral">Pendiente</Badge>}
      footer={
        <span className={styles.cardMeta}>
          {LEVEL[o.level]} · ~{o.minutes} min · aprueba con {o.passScore}
        </span>
      }
    />
  );
}

export function OrderScreen({ id }: { id: string }) {
  const summary = getWorkOrderSummary(id);
  if (!summary) {
    return (
      <Page title="Orden no encontrada" back={{ to: `${BASE_PATH}/ordenes`, label: 'Órdenes de trabajo' }}>
        <Callout tone="warning">No existe una orden con ese identificador. Vuelve a la lista.</Callout>
      </Page>
    );
  }
  return <OrderBench key={id} id={id} />;
}

interface Attempt {
  score: number;
  passed: boolean;
  at: number;
}

function OrderBench({ id }: { id: string }) {
  const summary = getWorkOrderSummary(id)!;
  const baseline = useMemo(() => startWorkOrder(id)!, [id]);
  const [state, setState] = usePersistedRack(`rack:order:${id}`, () => startWorkOrder(id)!);
  const [attempt, setAttempt] = useLocalState<Attempt | null>(`rack:order:${id}:last`, null);
  const result = useMemo(() => evaluateWorkOrder(id, state)!, [id, state]);
  const stock = useMemo(() => remainingStock(summary.inventory, state, baseline), [summary, state, baseline]);
  const [openCheck, setOpenCheck] = useLocalState<string>(`rack:order:${id}:open`, '');

  function submit() {
    const r = evaluateWorkOrder(id, state)!;
    setAttempt({ score: r.score, passed: r.passed, at: Date.now() });
    if (r.passed) useProgress.getState().complete('assembly', orderProgressId(id), { score: r.score / 100 });
  }

  const guide = {
    label: 'Orden',
    badge: `${result.score}`,
    render: (api: BenchApi) => (
      <Stack gap={4}>
        <Callout tone="info" title={summary.title}>
          <p>{summary.brief}</p>
        </Callout>
        <section aria-label="Objetivos">
          <h4 className={styles.sectionTitle}>Qué se pide</h4>
          <ul className={styles.list}>
            {summary.objectives.map((o) => (
              <li key={o}>{o}</li>
            ))}
            {summary.poeDemand.length ? <li>PoE a alimentar: {summary.poeDemand.map((d) => `${d.count} × ${PD_TYPES.find((p) => p.id === d.pdTypeId)?.name ?? d.pdTypeId}`).join(', ')}.</li> : null}
          </ul>
          <h4 className={styles.sectionTitle}>Condiciones</h4>
          <ul className={styles.list}>
            <li>
              Sitio: {summary.site.voltage} V, {summary.site.feeds.length === 2 ? 'feeds A y B' : 'un feed'} ({summary.site.feeds.map((f) => `${f.id}: breaker ${f.breakerAmps} A`).join(', ')}).
            </li>
            {summary.constraints.map((c) => (
              <li key={c}>{c}</li>
            ))}
            <li>Inventario: {summary.inventory.map((l) => `${l.max} × ${getItem(l.itemId)?.shortName ?? l.itemId}`).join(', ')}.</li>
          </ul>
        </section>

        <section aria-label="Lista de verificación">
          <h4 className={styles.sectionTitle}>Lista de verificación en vivo</h4>
          <ProgressBar value={result.score} max={100} label={`Puntaje (aprueba con ${result.passScore})`} showValue formatValue={(v) => `${v}/100`} tone={result.passed ? 'success' : 'info'} />
          <ul className={styles.checks}>
            {result.checks.map((c) => {
              const open = openCheck === c.id;
              return (
                <li key={c.id} className={`${styles.check} ${c.passed ? styles.checkOk : styles.checkBad}`}>
                  <button
                    type="button"
                    className={styles.checkBtn}
                    aria-expanded={open}
                    onClick={() => {
                      setOpenCheck(open ? '' : c.id);
                      if (!open && !c.passed) api.focusOn(c.placementIds, c.units);
                    }}
                  >
                    <Icon name={c.passed ? 'CircleCheck' : 'CircleX'} size="sm" />
                    <span className={styles.checkTitle}>{c.title}</span>
                    {c.critical ? <Badge tone="danger" size="sm">Crítico</Badge> : null}
                    <span className={styles.srOnly}>{c.passed ? 'Cumplido' : 'Pendiente'}</span>
                  </button>
                  {open ? (
                    <div className={styles.checkBody}>
                      <p>
                        <strong>{c.passed ? 'Cumple.' : 'Falta:'}</strong> {c.detail}
                      </p>
                      <p className={styles.muted}>
                        <strong>Por qué importa:</strong> {c.explain}
                      </p>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        {attempt ? (
          <Callout tone={attempt.passed ? 'success' : 'warning'} live title={attempt.passed ? `Orden aprobada: ${attempt.score}/100` : `Entrega no aprobada: ${attempt.score}/100`}>
            {attempt.passed ? 'Quedó registrada en tu progreso. Puedes seguir mejorando el rack y entregar otra vez.' : `Necesitas ${summary.passScore} puntos y ningún punto crítico pendiente. Revisa los puntos con ✕ arriba.`}
          </Callout>
        ) : null}
        <Button variant="primary" icon="Flag" onClick={submit}>
          Entregar para calificar
        </Button>
        <details className={styles.findingMore}>
          <summary>Pistas</summary>
          <ul className={styles.list}>
            {summary.hints.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </details>
        <Button
          size="sm"
          variant="ghost"
          icon="Eye"
          onClick={async () => {
            if (await confirm({ title: 'Ver la solución de referencia', message: 'Reemplaza tu rack por una solución que cumple todo. No cuenta como aprobada: solo se registra al entregar un rack tuyo.', confirmLabel: 'Ver solución' })) setState(referenceSolution(id)!);
          }}
        >
          Ver solución de referencia
        </Button>
      </Stack>
    ),
  };

  return (
    <Bench
      title={summary.title}
      subtitle={<Badge tone="neutral">{LEVEL[summary.level]} · {result.score}/100</Badge>}
      site={summary.site}
      state={state}
      onChange={setState}
      stock={stock}
      guide={guide}
      menuItems={[
        { id: 'list', label: 'Todas las órdenes', icon: 'ClipboardList' },
        { id: 'reset', label: 'Reiniciar esta orden', icon: 'RotateCcw', danger: true },
      ]}
      onMenu={async (m) => {
        if (m === 'list') navigate(`${BASE_PATH}/ordenes`);
        if (m === 'reset' && (await confirm({ title: 'Reiniciar la orden', message: 'El rack vuelve al punto de partida de la orden.', confirmLabel: 'Reiniciar', danger: true }))) {
          setState(startWorkOrder(id)!);
          setAttempt(null);
        }
      }}
    />
  );
}
