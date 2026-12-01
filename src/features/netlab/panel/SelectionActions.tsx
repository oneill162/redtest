/** Actions of the selected device or cable, shown in the header of the panel (dock title / phone sheet header). */
import { IconButton } from '@/ui';
import { useNetLab, useUi } from '../state/context';
import { deepEqual, selectDeviceNode, selectLink, shallowEqual } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import styles from './Panel.module.css';

export function SelectionActions() {
  const { sim, actions, permissions, revealFaults, store, compact } = useNetLab();
  const selection = useUi((s) => s.selection);
  const deviceId = selection?.kind === 'device' ? selection.id : '';
  const linkId = selection?.kind === 'link' ? selection.id : '';
  const node = useSimSelector(sim, (s) => (deviceId ? selectDeviceNode(s, deviceId) : null), shallowEqual, [deviceId]);
  const link = useSimSelector(sim, (s) => (linkId ? selectLink(s, linkId, { revealFaults }) : null), deepEqual, [linkId, revealFaults]);

  /** Flows that need taps on the canvas: on a phone the sheet gets out of the way. */
  const startFlow = (start: () => void) => {
    start();
    if (compact) store.getState().setPanelOpen(false);
  };

  if (node) {
    return (
      <div className={styles.actions} role="toolbar" aria-label={`Acciones de ${node.hostname}`} data-testid="selection-bar" data-no-drag="">
        <IconButton icon="Move" label="Mover: luego toca el destino" tooltip="bottom" onClick={() => startFlow(() => store.getState().setMoving(node.id))} />
        {permissions.canEditTopology && (
          <IconButton
            icon="Cable"
            label="Conectar un cable desde este equipo"
            tooltip="bottom"
            onClick={() => startFlow(() => store.getState().setCable({ stage: 'port-a', deviceId: node.id }))}
          />
        )}
        {permissions.canPower && (
          <IconButton
            icon={node.powered ? 'Power' : 'PowerOff'}
            label={node.powered ? 'Apagar' : 'Encender'}
            tooltip="bottom"
            pressed={node.powered}
            onClick={() => void actions.togglePower(node.id)}
          />
        )}
        {permissions.canEditTopology && <IconButton icon="Trash" label="Eliminar equipo" tooltip="bottom" variant="danger" onClick={() => void actions.removeDevice(node.id)} />}
      </div>
    );
  }
  if (link && permissions.canEditTopology) {
    return (
      <div className={styles.actions} role="toolbar" aria-label="Acciones del cable" data-testid="selection-bar" data-no-drag="">
        <IconButton icon="Unplug" label="Desconectar el cable" tooltip="bottom" variant="danger" onClick={() => void actions.disconnect(link.id)} />
      </div>
    );
  }
  return null;
}
