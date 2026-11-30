import { shortInterfaceName } from '@/sim';
import { Badge, Sheet } from '@/ui';
import { useNetLab, useUi } from '../state/context';
import { CABLE_CHOICE_LABEL, MEDIA_LABEL } from '../state/messages';
import { deepEqual, selectHostname, selectPortChoices, speedText } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import styles from './Toolbar.module.css';

/**
 * Cable tool: the port list of the device that was just tapped. Free ports are buttons; ports in use show their
 * neighbour; ports whose connector does not match the cable (or the first end) are disabled with the reason.
 */
export function PortPicker() {
  const { sim, actions, store } = useNetLab();
  const cable = useUi((s) => s.cable);
  const cableType = useUi((s) => s.cableType);
  const open = cable !== null && (cable.stage === 'port-a' || cable.stage === 'port-b');
  const deviceId = cable && (cable.stage === 'port-a' || cable.stage === 'port-b') ? cable.deviceId : '';
  const other = cable?.stage === 'port-b' ? cable.a : undefined;
  const otherKey = other ? `${other.deviceId}|${other.port}` : '';

  const hostname = useSimSelector(sim, (s) => (deviceId ? selectHostname(s, deviceId) : ''), Object.is, [deviceId]);
  const otherName = useSimSelector(sim, (s) => (other ? `${selectHostname(s, other.deviceId)} ${shortInterfaceName(other.port)}` : ''), Object.is, [otherKey]);
  const ports = useSimSelector(sim, (s) => (deviceId ? selectPortChoices(s, deviceId, cableType, other) : []), deepEqual, [deviceId, cableType, otherKey]);

  const close = () => {
    const current = store.getState().cable;
    if (!current) return;
    if (current.stage === 'port-a') store.getState().setCable({ stage: 'pick-a' });
    else if (current.stage === 'port-b') store.getState().setCable({ stage: 'pick-b', a: current.a });
  };

  const free = ports.filter((p) => !p.inUse && p.fits).length;

  return (
    <Sheet
      open={open}
      onClose={close}
      title={`Puertos de ${hostname}`}
      description={other ? `Segundo extremo del cable (el primero es ${otherName}).` : 'Primer extremo del cable.'}
      snapPoints={[0.6, 0.92]}
    >
      <div className={styles.list} data-testid="port-picker">
        <p className={styles.hint}>
          Cable: {CABLE_CHOICE_LABEL[cableType]}. {free === 0 ? 'No queda ningún puerto libre que sirva para este cable.' : 'Toca un puerto libre.'}
        </p>
        {ports.map((port) => {
          const disabled = port.inUse || !port.fits;
          return (
            <button key={port.name} type="button" className={`${styles.item} ${styles.port}`} disabled={disabled} data-port={port.name} onClick={() => actions.pickPort(port.name)}>
              <span className={styles.portName}>{port.short}</span>
              <span className={styles.itemBody}>
                <span className={styles.itemText}>
                  {MEDIA_LABEL[port.media]}
                  {port.media === 'console' ? '' : ` · ${speedText(port.speedMbps)}`}
                </span>
                {port.neighbour && (
                  <span className={styles.itemMeta}>
                    → {port.neighbour.hostname} {port.neighbour.short}
                  </span>
                )}
              </span>
              {port.inUse ? (
                <Badge tone="neutral" size="sm">
                  ocupado
                </Badge>
              ) : port.fits ? (
                <Badge tone="success" size="sm">
                  libre
                </Badge>
              ) : (
                <Badge tone="warning" size="sm">
                  no encaja
                </Badge>
              )}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}
