/** HTML overlays drawn on top of the canvas: selection actions, flow banners, storm notice, frame inspection, empty state. */
import { shortInterfaceName } from '@/sim';
import { Badge, Button, Icon, IconButton, Select, type SelectOption } from '@/ui';
import { formatSimTime } from '../state/clock';
import { useNetLab, useUi } from '../state/context';
import { CABLE_CHOICE_LABEL, CABLE_HELP, CABLE_SHORT, DROP_REASON_TEXT, LINK_STATE_LABEL } from '../state/messages';
import { deepEqual, selectDeviceNode, selectHostname, selectLink, shallowEqual, type CableChoice } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import styles from './Canvas.module.css';

const CABLE_OPTIONS: SelectOption<CableChoice>[] = (['auto', 'copper-straight', 'copper-crossover', 'fiber', 'console'] as const).map((value) => ({
  value,
  label: CABLE_CHOICE_LABEL[value],
}));

/** Actions of the selected device or cable. */
export function SelectionBar() {
  const { sim, actions, permissions, revealFaults, store } = useNetLab();
  const selection = useUi((s) => s.selection);
  const panelOpen = useUi((s) => s.panelOpen);
  const deviceId = selection?.kind === 'device' ? selection.id : '';
  const linkId = selection?.kind === 'link' ? selection.id : '';
  const node = useSimSelector(sim, (s) => (deviceId ? selectDeviceNode(s, deviceId) : null), shallowEqual, [deviceId]);
  const link = useSimSelector(sim, (s) => (linkId ? selectLink(s, linkId, { revealFaults }) : null), deepEqual, [linkId, revealFaults]);

  if (node) {
    return (
      <div className={styles.bar} role="toolbar" aria-label={`Acciones de ${node.hostname}`} data-testid="selection-bar">
        <div className={styles.barTitle}>
          <span className={styles.barName}>{node.hostname}</span>
          <span className={styles.barMeta}>{node.modelLabel}</span>
        </div>
        <IconButton icon="Move" label="Mover: luego toca el destino" onClick={() => store.getState().setMoving(node.id)} />
        {permissions.canEditTopology && (
          <IconButton icon="Cable" label="Conectar un cable desde este equipo" onClick={() => store.getState().setCable({ stage: 'port-a', deviceId: node.id })} />
        )}
        <IconButton icon="SquareTerminal" label="Abrir la CLI" onClick={() => actions.openTerminal(node.id)} />
        {permissions.canPower && (
          <IconButton icon={node.powered ? 'Power' : 'PowerOff'} label={node.powered ? 'Apagar' : 'Encender'} pressed={node.powered} onClick={() => void actions.togglePower(node.id)} />
        )}
        {permissions.canEditTopology && <IconButton icon="Trash" label="Eliminar equipo" variant="danger" onClick={() => void actions.removeDevice(node.id)} />}
        {!panelOpen && <IconButton icon="PanelBottom" label="Mostrar el panel del equipo" onClick={() => store.getState().setPanelOpen(true)} />}
      </div>
    );
  }
  if (link) {
    return (
      <div className={styles.bar} role="toolbar" aria-label="Acciones del cable" data-testid="selection-bar">
        <div className={styles.barTitle}>
          <span className={styles.barName}>
            {link.a.hostname} {link.a.short} ↔ {link.b.hostname} {link.b.short}
          </span>
          <span className={styles.barMeta}>
            {CABLE_SHORT[link.cable]} · {LINK_STATE_LABEL[link.state]}
          </span>
        </div>
        {permissions.canEditTopology && <IconButton icon="Unplug" label="Desconectar el cable" variant="danger" onClick={() => void actions.disconnect(link.id)} />}
        {!panelOpen && <IconButton icon="PanelBottom" label="Mostrar los detalles del cable" onClick={() => store.getState().setPanelOpen(true)} />}
      </div>
    );
  }
  return null;
}

/** Guides the multi-step flows (place a device, cable, move) and the one-tap tools. Returns null when idle. */
export function FlowBanner() {
  const { sim, actions, store } = useNetLab();
  const tool = useUi((s) => s.tool);
  const pendingModelId = useUi((s) => s.pendingModelId);
  const cable = useUi((s) => s.cable);
  const cableType = useUi((s) => s.cableType);
  const moving = useUi((s) => s.moving);
  const movingName = useSimSelector(sim, (s) => (moving ? selectHostname(s, moving) : ''), Object.is, [moving]);
  const anchorId = cable && (cable.stage === 'pick-b' || cable.stage === 'port-b') ? cable.a.deviceId : '';
  const anchorName = useSimSelector(sim, (s) => (anchorId ? selectHostname(s, anchorId) : ''), Object.is, [anchorId]);
  const cancel = () => store.getState().cancelFlow();

  if (moving) {
    return (
      <div className={styles.banner} role="status" data-testid="flow-banner">
        <div className={styles.bannerText}>
          <div className={styles.bannerStep}>Mover</div>
          Toca el lugar donde quieres dejar <strong>{movingName}</strong>.
        </div>
        <div className={styles.bannerActions}>
          <Button size="sm" onClick={cancel}>
            Cancelar
          </Button>
        </div>
      </div>
    );
  }

  if (pendingModelId) {
    const model = sim.getModel(pendingModelId);
    return (
      <div className={styles.banner} role="status" data-testid="flow-banner">
        <div className={styles.bannerText}>
          <div className={styles.bannerStep}>Añadir equipo</div>
          Toca el lienzo donde quieres colocar <strong>{model?.label ?? pendingModelId}</strong>.
        </div>
        <div className={styles.bannerActions}>
          <Button size="sm" icon="Crosshair" onClick={() => actions.placeModel(pendingModelId)}>
            Al centro
          </Button>
          <Button size="sm" onClick={() => store.getState().setTool('add')}>
            Otro modelo
          </Button>
          <Button size="sm" variant="primary" onClick={cancel}>
            Listo
          </Button>
        </div>
      </div>
    );
  }

  if (tool === 'cable' && cable) {
    const second = cable.stage === 'pick-b' || cable.stage === 'port-b';
    return (
      <div className={styles.banner} role="status" data-testid="flow-banner">
        <div className={styles.bannerText}>
          <div className={styles.bannerStep}>Cable · paso {second ? 2 : 1} de 2</div>
          {second ? (
            <>
              Desde{' '}
              <strong>
                {anchorName} {shortInterfaceName(cable.a.port)}
              </strong>
              . Toca el segundo equipo.
            </>
          ) : (
            <>Toca el primer equipo y elige uno de sus puertos.</>
          )}
        </div>
        <div className={styles.bannerActions}>
          <Select<CableChoice>
            size="sm"
            aria-label="Tipo de cable"
            title={CABLE_HELP[cableType]}
            options={CABLE_OPTIONS}
            value={cableType}
            onValueChange={(value) => store.getState().setCableType(value)}
          />
          {second && (
            <Button size="sm" onClick={() => store.getState().setCable({ stage: 'pick-a' })}>
              Atrás
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={cancel}>
            {second ? 'Cancelar' : 'Listo'}
          </Button>
        </div>
      </div>
    );
  }

  if (tool === 'delete' || tool === 'power') {
    return (
      <div className={styles.banner} role="status" data-testid="flow-banner">
        <div className={styles.bannerText}>
          <div className={styles.bannerStep}>{tool === 'delete' ? 'Eliminar' : 'Energía'}</div>
          {tool === 'delete' ? 'Toca el equipo o el cable que quieres quitar.' : 'Toca un equipo para encenderlo o apagarlo.'}
        </div>
        <div className={styles.bannerActions}>
          <Button size="sm" variant="primary" onClick={cancel}>
            Listo
          </Button>
        </div>
      </div>
    );
  }
  return null;
}

/** What the last step did, while in step mode. */
export function StepBanner() {
  const { actions } = useNetLab();
  const mode = useUi((s) => s.animMode);
  const info = useUi((s) => s.stepInfo);
  if (mode !== 'step') return null;
  return (
    <div className={styles.banner} role="status" aria-live="polite" data-testid="step-banner">
      <div className={styles.bannerText}>
        <div className={styles.bannerStep}>Paso a paso{info ? ` · t = ${formatSimTime(info.time)}` : ''}</div>
        {info ? info.text : 'El reloj está en pausa. Toca «Siguiente» para avanzar un evento y ver por dónde viaja cada trama.'}
      </div>
      <div className={styles.bannerActions}>
        <Button size="sm" variant="primary" icon="StepForward" onClick={() => actions.step()} data-testid="step-next">
          Siguiente
        </Button>
      </div>
    </div>
  );
}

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
