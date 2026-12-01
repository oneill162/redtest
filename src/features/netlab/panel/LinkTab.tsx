import { Button, Callout, KeyValue, type KeyValueItem } from '@/ui';
import type { LinkId } from '@/sim/types';
import { useNetLab } from '../state/context';
import { CABLE_LABEL, downReasonText, FAULT_LABEL, LINK_STATE_LABEL, STP_STATE_LABEL } from '../state/messages';
import { deepEqual, selectLink, speedText } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import styles from './Panel.module.css';

/** Details of the selected cable: ends, type, state and — when it is down — why. */
export function LinkTab({ linkId }: { linkId: LinkId }) {
  const { sim, actions, permissions, revealFaults } = useNetLab();
  const link = useSimSelector(sim, (s) => selectLink(s, linkId, { revealFaults }), deepEqual, [linkId, revealFaults]);
  if (!link) return <p className={styles.hint}>Este cable ya no existe.</p>;

  const items: KeyValueItem[] = [
    { label: 'Extremo A', value: `${link.a.hostname} ${link.a.short}`, mono: true },
    { label: 'Extremo B', value: `${link.b.hostname} ${link.b.short}`, mono: true },
    { label: 'Cable', value: CABLE_LABEL[link.cable] },
    { label: 'Estado', value: LINK_STATE_LABEL[link.state] },
  ];
  if (link.speedMbps) items.push({ label: 'Velocidad', value: speedText(link.speedMbps) });
  const stp = link.a.stp ?? link.b.stp;
  if (stp) items.push({ label: 'Spanning tree', value: `${STP_STATE_LABEL[stp]} en ${link.a.stp ? `${link.a.hostname} ${link.a.short}` : `${link.b.hostname} ${link.b.short}`}`, mono: true });

  return (
    <div className={styles.stack} data-testid="link-tab">
      <KeyValue items={items} divided />
      {link.fault && (
        <Callout tone="warning" title={FAULT_LABEL[link.fault]}>
          Reemplaza el cable: desconéctalo y vuelve a conectar los mismos puertos.
        </Callout>
      )}
      {!link.fault && link.state === 'down' && <Callout tone="danger" title="El enlace está down">{downReasonText(link.reason)}</Callout>}
      {link.duplexMismatch && (
        <Callout tone="warning" title="Duplex mismatch">
          Un extremo trabaja en full-duplex y el otro en half-duplex: el enlace funciona, pero pierde tramas.
        </Callout>
      )}
      {link.state === 'blocked' && (
        <Callout tone="info" title="Bloqueado por spanning tree">
          STP mantiene este enlace sin reenviar tramas para que no haya un bucle. Es lo esperado cuando hay caminos redundantes.
        </Callout>
      )}
      <div className={styles.row}>
        <Button size="sm" onClick={() => actions.selectDevice(link.a.deviceId)}>
          Ir a {link.a.hostname}
        </Button>
        <Button size="sm" onClick={() => actions.selectDevice(link.b.deviceId)}>
          Ir a {link.b.hostname}
        </Button>
        {permissions.canEditTopology && (
          <Button size="sm" variant="danger" icon="Unplug" onClick={() => void actions.disconnect(link.id)}>
            Desconectar
          </Button>
        )}
      </div>
    </div>
  );
}
