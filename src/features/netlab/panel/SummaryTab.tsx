import { useState } from 'react';
import { Button, StatusDot, type Status } from '@/ui';
import type { DeviceId } from '@/sim/types';
import { useNetLab } from '../state/context';
import { INTERFACE_STATUS_LABEL } from '../state/messages';
import { deepEqual, KIND_LABEL, selectDeviceNode, selectInterfaceRows, shallowEqual, type InterfaceRow, type InterfaceStatus } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import styles from './Panel.module.css';

export const STATUS_DOT: Record<InterfaceStatus, Status> = {
  up: 'up',
  down: 'down',
  'admin-down': 'off',
  'err-disabled': 'warn',
  off: 'off',
};

/** Rows shown by default on devices with many ports: whatever is plugged, addressed or virtual. */
function isRelevant(row: InterfaceRow): boolean {
  return row.kind !== 'physical' || row.neighbour !== undefined || row.address !== undefined || row.status === 'up' || row.status === 'err-disabled';
}

const COLLAPSE_FROM = 9;

/** "Resumen": identity, power and the interface list (status, address, VLAN / mode, neighbour). */
export function SummaryTab({ deviceId }: { deviceId: DeviceId }) {
  const { sim, actions, permissions } = useNetLab();
  const node = useSimSelector(sim, (s) => selectDeviceNode(s, deviceId), shallowEqual, [deviceId]);
  const rows = useSimSelector(sim, (s) => selectInterfaceRows(s, deviceId), deepEqual, [deviceId]);
  const [showAll, setShowAll] = useState(false);
  if (!node) return null;

  const collapsible = rows.length >= COLLAPSE_FROM;
  const visible = collapsible && !showAll ? rows.filter(isRelevant) : rows;

  return (
    <div className={styles.stack} data-testid="summary-tab">
      <div className={styles.deviceHead}>
        <div className={styles.grow}>
          <div className={styles.deviceName}>{node.hostname}</div>
          <div className={styles.deviceModel}>
            {node.modelLabel} · {KIND_LABEL[node.kind]}
          </div>
        </div>
        <StatusDot status={node.powered ? 'up' : 'off'} label={node.powered ? 'encendido' : 'apagado'} />
        {permissions.canPower && (
          <Button size="sm" icon={node.powered ? 'PowerOff' : 'Power'} variant={node.powered ? 'secondary' : 'primary'} onClick={() => void actions.togglePower(deviceId)} data-testid="power-button">
            {node.powered ? 'Apagar' : 'Encender'}
          </Button>
        )}
      </div>

      <div className={styles.row}>
        <div className={`${styles.heading} ${styles.grow}`}>Interfaces</div>
        {collapsible && (
          <Button size="sm" variant="ghost" onClick={() => setShowAll((value) => !value)}>
            {showAll ? 'Solo las que están en uso' : `Ver las ${rows.length}`}
          </Button>
        )}
      </div>

      {visible.length === 0 ? (
        <p className={styles.hint}>Ningún puerto tiene cable ni dirección todavía. Usa la herramienta «Cable» o la pestaña «Físico» para conectar uno.</p>
      ) : (
        <ul className={styles.ifaces}>
          {visible.map((row) => (
            <li key={row.name} className={styles.iface} data-iface={row.name}>
              <span className={styles.ifaceName} title={row.name}>
                <StatusDot status={STATUS_DOT[row.status]} label={INTERFACE_STATUS_LABEL[row.status]} hideLabel />
                {row.short}
                <span className={styles.ifaceMeta}>{INTERFACE_STATUS_LABEL[row.status]}</span>
              </span>
              <span className={styles.ifaceAddress}>
                {row.address ?? <span className={styles.ifaceMeta}>sin dirección</span>}
                {row.addressSource === 'dhcp' ? <span className={styles.ifaceMeta}> (DHCP)</span> : null}
              </span>
              <span className={styles.ifaceMeta}>{row.l2 ?? (row.kind === 'physical' ? 'puerto de capa 3' : row.kind === 'svi' ? 'SVI' : row.kind)}</span>
              {row.neighbour ? (
                <button
                  type="button"
                  className={styles.neighbour}
                  onClick={() => actions.selectDevice(row.neighbour!.deviceId)}
                  aria-label={`Vecino: ${row.neighbour.hostname} ${row.neighbour.short}. Toca para ir a ese equipo.`}
                >
                  → {row.neighbour.hostname} {row.neighbour.short}
                </button>
              ) : (
                <span className={styles.ifaceMeta}>{row.kind === 'physical' ? 'sin cable' : ''}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
