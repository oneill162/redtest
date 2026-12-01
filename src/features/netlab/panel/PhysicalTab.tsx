import { useEffect, useRef, useState } from 'react';
import { Button, KeyValue, StatusDot, type KeyValueItem } from '@/ui';
import type { DeviceId, PortMedia } from '@/sim/types';
import { useNetLab } from '../state/context';
import { CABLE_LABEL, downReasonText, INTERFACE_STATUS_LABEL, MEDIA_LABEL, STP_STATE_LABEL } from '../state/messages';
import { deepEqual, selectDeviceNode, selectPorts, shallowEqual, speedText, type PortView } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import { tokenMs } from '../util';
import { STATUS_DOT } from './SummaryTab';
import styles from './Panel.module.css';

/** Schematic connector: RJ-45 jack, fibre pair or console jack; filled in the cable colour when something is plugged. */
function Jack({ media, plugged }: { media: PortMedia; plugged: boolean }) {
  if (media === 'fiber') {
    return (
      <svg className={styles.jack} viewBox="0 0 22 18" aria-hidden="true" focusable="false">
        <rect className={styles.jackBody} x={1} y={3} width={20} height={12} rx={2} />
        <circle className={plugged ? styles.jackPlug : styles.jackBody} cx={7.5} cy={9} r={2.6} />
        <circle className={plugged ? styles.jackPlug : styles.jackBody} cx={14.5} cy={9} r={2.6} />
      </svg>
    );
  }
  return (
    <svg className={styles.jack} viewBox="0 0 22 18" aria-hidden="true" focusable="false">
      <path className={styles.jackBody} d={media === 'console' ? 'M3 2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z' : 'M1 2h20v11h-5v3H6v-3H1z'} />
      {plugged && <rect className={styles.jackPlug} x={5} y={5} width={12} height={7} rx={1} />}
    </svg>
  );
}

function portDetails(port: PortView): KeyValueItem[] {
  const items: KeyValueItem[] = [
    { label: 'Puerto', value: port.name, mono: true },
    { label: 'Tipo', value: port.media === 'console' ? MEDIA_LABEL.console : `${MEDIA_LABEL[port.media]} · hasta ${speedText(port.speedMbps)}` },
    {
      label: 'Estado',
      value: <StatusDot status={STATUS_DOT[port.status]} label={INTERFACE_STATUS_LABEL[port.status]} />,
    },
  ];
  if (port.downReason) items.push({ label: 'Motivo', value: downReasonText(port.downReason) });
  if (port.errDisabled) items.push({ label: 'err-disabled', value: port.errDisabled, mono: true });
  if (port.stp) items.push({ label: 'Spanning tree', value: STP_STATE_LABEL[port.stp], mono: true });
  if (port.negotiated) items.push({ label: 'Negociado', value: port.negotiated });
  if (port.l2) items.push({ label: 'Modo', value: port.l2 });
  if (port.address) items.push({ label: 'Dirección', value: port.address, mono: true });
  if (port.mac) items.push({ label: 'MAC', value: port.mac, mono: true });
  if (port.cable) items.push({ label: 'Cable', value: CABLE_LABEL[port.cable] });
  return items;
}

/**
 * "Físico": the faceplate of the device drawn from its model. Every port is a touch target with a link /
 * activity LED; tapping one shows its details and lets the learner plug or unplug a cable right there.
 */
export function PhysicalTab({ deviceId }: { deviceId: DeviceId }) {
  const { sim, actions, permissions, revealFaults } = useNetLab();
  const node = useSimSelector(sim, (s) => selectDeviceNode(s, deviceId), shallowEqual, [deviceId]);
  const ports = useSimSelector(sim, (s) => selectPorts(s, deviceId, { revealFaults }), deepEqual, [deviceId, revealFaults]);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const leds = useRef(new Map<string, HTMLElement>());

  // Activity: blink the LED of the port a frame leaves from or arrives at (no React render involved).
  useEffect(() => {
    const blinkMs = tokenMs('--dur-fast', 120);
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const blink = (port: string) => {
      const element = leds.current.get(port);
      if (!element) return;
      element.setAttribute('data-blink', '');
      const previous = timers.get(port);
      if (previous) clearTimeout(previous);
      timers.set(
        port,
        setTimeout(() => {
          timers.delete(port);
          leds.current.get(port)?.removeAttribute('data-blink');
        }, blinkMs),
      );
    };
    const off = sim.onEvent((event) => {
      if (event.type === 'frame-tx' && event.from.deviceId === deviceId) blink(event.from.port);
      else if (event.type === 'frame-rx' && event.at.deviceId === deviceId) blink(event.at.port);
    });
    return () => {
      off();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [sim, deviceId]);

  if (!node) return null;
  const selected = ports.find((p) => p.name === selectedName) ?? null;
  const data = ports.filter((p) => p.media !== 'console');
  const management = ports.filter((p) => p.media === 'console');
  const rows = data.length > 10 ? 2 : 1;

  const portButton = (port: PortView) => (
    <button
      key={port.name}
      type="button"
      className={styles.portButton}
      aria-pressed={selected?.name === port.name}
      aria-label={`${port.name}, ${INTERFACE_STATUS_LABEL[port.status]}${port.neighbour ? `, conectado a ${port.neighbour.hostname} ${port.neighbour.short}` : ', sin cable'}`}
      data-port={port.name}
      data-connected={port.neighbour !== undefined}
      data-cable={port.cable}
      onClick={() => setSelectedName(port.name === selectedName ? null : port.name)}
    >
      <span
        className={styles.portLed}
        data-led={port.led}
        ref={(element) => {
          if (element) leds.current.set(port.name, element);
          else leds.current.delete(port.name);
        }}
      />
      <Jack media={port.media} plugged={port.neighbour !== undefined} />
      <span className={styles.portCaption}>{port.short}</span>
    </button>
  );

  return (
    <div className={styles.stack} data-testid="physical-tab">
      <div className={styles.faceplateScroll}>
        <div className={styles.faceplate} data-powered={node.powered} role="group" aria-label={`Panel frontal de ${node.hostname}`}>
          <div className={styles.chassisInfo}>
            <span className={styles.chassisName}>{node.modelLabel}</span>
            <span className={styles.powerLed}>
              <StatusDot status={node.powered ? 'up' : 'off'} label={node.powered ? 'PWR' : 'sin energía'} />
            </span>
          </div>
          <div className={styles.ports} data-rows={rows}>
            {data.map(portButton)}
          </div>
          {management.length > 0 && <div className={styles.ports}>{management.map(portButton)}</div>}
        </div>
      </div>

      {selected ? (
        <div className={`${styles.portDetail} ${styles.stack}`} data-testid="port-detail">
          <KeyValue items={portDetails(selected)} dense />
          <div className={styles.row}>
            {selected.neighbour ? (
              <>
                <Button size="sm" icon="ArrowRight" onClick={() => actions.selectDevice(selected.neighbour!.deviceId)}>
                  Ir a {selected.neighbour.hostname} {selected.neighbour.short}
                </Button>
                {permissions.canEditTopology && (
                  <Button size="sm" variant="danger" icon="Unplug" onClick={() => void actions.disconnect(selected.neighbour!.linkId)} data-testid="port-disconnect">
                    Desconectar
                  </Button>
                )}
              </>
            ) : permissions.canEditTopology ? (
              <Button size="sm" variant="primary" icon="Cable" onClick={() => actions.startCableFrom({ deviceId, port: selected.name })} data-testid="port-connect">
                Conectar un cable desde aquí
              </Button>
            ) : (
              <span className={styles.hint}>Este puerto no tiene cable.</span>
            )}
          </div>
        </div>
      ) : (
        <p className={styles.hint}>Toca un puerto para ver su estado y conectar o desconectar un cable. El LED indica enlace (verde up, rojo down, ámbar STP) y parpadea con el tráfico.</p>
      )}
    </div>
  );
}
