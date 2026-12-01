/** HTML overlays drawn on top of the canvas: storm notice, frame inspection, empty state. */
import { shortInterfaceName } from '@/sim';
import { Badge, Button, Icon, IconButton } from '@/ui';
import { useNetLab, useUi } from '../state/context';
import { DROP_REASON_TEXT } from '../state/messages';
import { selectHostname } from '../state/selectors';
import styles from './Canvas.module.css';

export function StormNotice() {
  const storm = useUi((s) => s.storm);
  if (!storm) return null;
  return (
    <div className={styles.storm} role="status" data-testid="storm-notice">
      <Icon name="TriangleExclamationPoint" size="sm" />
      Tormenta de tramas: hay demasiadas para dibujarlas todas.
    </div>
  );
}

/** Details of a tapped frame or of a discarded one. */
export function InspectCard() {
  const { sim, store } = useNetLab();
  const inspect = useUi((s) => s.inspect);
  // Hostnames are read at render time: the card is short-lived.
  if (!inspect) return null;
  const { frame } = inspect;
  const addresses = frame.srcIp && frame.dstIp ? `${frame.srcIp} → ${frame.dstIp}` : `${frame.srcMac} → ${frame.dstMac}`;
  return (
    <div className={styles.inspect} role="status" data-testid="inspect-card">
      <div className={styles.inspectHead}>
        <span className={styles.protoChip} data-proto={frame.protocol}>
          {frame.protocol}
        </span>
        <span className={styles.inspectTitle}>
          {inspect.kind === 'drop' ? `Descartada en ${selectHostname(sim, inspect.deviceId)}${inspect.port ? ` (${shortInterfaceName(inspect.port)})` : ''}` : `${selectHostname(sim, inspect.from.deviceId)} → ${selectHostname(sim, inspect.to.deviceId)}`}
        </span>
        <IconButton icon="X" label="Cerrar" size="sm" tooltip={false} onClick={() => store.getState().setInspect(null)} />
      </div>
      {inspect.kind === 'drop' && (
        <p>
          <Badge tone="danger" size="sm">
            {inspect.reason}
          </Badge>{' '}
          {DROP_REASON_TEXT[inspect.reason]}
        </p>
      )}
      <p className={styles.inspectInfo}>{frame.info}</p>
      <p className={styles.inspectMeta}>
        {addresses}
        {frame.vlan !== undefined ? ` · VLAN ${frame.vlan}` : ''} · {frame.sizeBytes} bytes
        {inspect.kind === 'drop' && inspect.detail ? ` · ${inspect.detail}` : ''}
      </p>
    </div>
  );
}

/** First-run teaching card for an empty network. */
export function EmptyHint() {
  const { permissions, store } = useNetLab();
  return (
    <div className={styles.empty}>
      <div className={styles.emptyCard} data-testid="empty-hint">
        <div className={styles.emptyTitle}>Tu red está vacía</div>
        <ol className={styles.steps}>
          <li className={styles.step}>
            <span className={styles.stepIcon}>
              <Icon name="Plus" size="sm" />
            </span>
            <div>
              <div className={styles.stepTitle}>1. Añade equipos</div>
              <div className={styles.stepText}>Toca «Añadir equipo», elige un modelo y toca el lienzo donde lo quieres.</div>
            </div>
          </li>
          <li className={styles.step}>
            <span className={styles.stepIcon}>
              <Icon name="Cable" size="sm" />
            </span>
            <div>
              <div className={styles.stepTitle}>2. Conéctalos con un cable</div>
              <div className={styles.stepText}>Toca «Cable», luego el primer equipo y su puerto, y después el segundo equipo y su puerto.</div>
            </div>
          </li>
          <li className={styles.step}>
            <span className={styles.stepIcon}>
              <Icon name="SquareTerminal" size="sm" />
            </span>
            <div>
              <div className={styles.stepTitle}>3. Toca un equipo para configurarlo</div>
              <div className={styles.stepText}>Se abre su panel con el resumen, la vista física y la CLI. Arrástralo (o usa «Mover») para ordenar la red.</div>
            </div>
          </li>
        </ol>
        {permissions.canEditTopology && (
          <Button variant="primary" icon="Plus" onClick={() => store.getState().setTool('add')}>
            Añadir el primer equipo
          </Button>
        )}
      </div>
    </div>
  );
}
