/**
 * Strips shown under the toolbar: the guide of a multi-step flow (place a device, cable, move, delete, power)
 * and, in step mode, what the last step did. They are part of the header, so they never cover the canvas.
 */
import { shortInterfaceName } from '@/sim';
import { Button, Select, type SelectOption } from '@/ui';
import { formatSimTime } from '../state/clock';
import { useNetLab, useUi } from '../state/context';
import { CABLE_CHOICE_LABEL, CABLE_HELP } from '../state/messages';
import { selectHostname, type CableChoice } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import styles from './Toolbar.module.css';

const CABLE_OPTIONS: SelectOption<CableChoice>[] = (['auto', 'copper-straight', 'copper-crossover', 'fiber', 'console'] as const).map((value) => ({
  value,
  label: CABLE_CHOICE_LABEL[value],
}));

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
        <div className={`${styles.bannerActions} ${styles.bannerActionsRow}`}>
          <div className={styles.bannerSelect}>
            <Select<CableChoice>
              size="sm"
              aria-label="Tipo de cable"
              title={CABLE_HELP[cableType]}
              options={CABLE_OPTIONS}
              value={cableType}
              onValueChange={(value) => store.getState().setCableType(value)}
            />
          </div>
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
  const mode = useUi((s) => s.animMode);
  const info = useUi((s) => s.stepInfo);
  if (mode !== 'step') return null;
  return (
    <div className={styles.banner} role="status" aria-live="polite" data-testid="step-banner">
      <div className={styles.bannerText}>
        <div className={styles.bannerStep}>Paso a paso{info ? ` · t = ${formatSimTime(info.time)}` : ''}</div>
        {info ? <span className={styles.stepInfo}>{info.text}</span> : 'El reloj está en pausa. Toca «Siguiente» para avanzar un evento y ver por dónde viaja cada trama.'}
      </div>
    </div>
  );
}
