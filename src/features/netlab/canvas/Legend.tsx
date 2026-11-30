import type { ReactNode } from 'react';
import type { ProtocolLabel } from '@/sim/api';
import type { CableType } from '@/sim/types';
import { CABLE_LABEL } from '../state/messages';
import type { LedState, LinkVisualState } from '../state/selectors';
import styles from './Canvas.module.css';

const STATES: { state: LinkVisualState; led: LedState; text: string }[] = [
  { state: 'up', led: 'up', text: 'up: línea continua, LED verde' },
  { state: 'down', led: 'down', text: 'down: línea discontinua, LED rojo y ✕' },
  { state: 'blocked', led: 'blocked', text: 'bloqueado por STP: línea punteada, LED ámbar' },
  { state: 'faulty', led: 'up', text: 'con fallas: raya y punto, marca !' },
];

const CABLES: CableType[] = ['copper-straight', 'copper-crossover', 'fiber', 'console'];
const PROTOCOLS: ProtocolLabel[] = ['ARP', 'ICMP', 'TCP', 'UDP', 'DHCP', 'DNS', 'OSPF'];

function Sample({ state = 'up', cable = 'copper-straight', led }: { state?: LinkVisualState; cable?: CableType; led?: LedState }) {
  return (
    <svg className={styles.legendSample} viewBox="0 0 52 16" aria-hidden="true" focusable="false">
      <g className={styles.link} data-state={state} data-cable={cable}>
        <line className={styles.linkLine} x1={6} y1={8} x2={46} y2={8} />
        {cable === 'copper-crossover' && <path className={styles.crossMark} d="M22 4l8 8M30 4l-8 8" />}
        {led && <circle className={styles.led} data-led={led} cx={6} cy={8} r={4} />}
        {led && <circle className={styles.led} data-led={led} cx={46} cy={8} r={4} />}
      </g>
    </svg>
  );
}

function Row({ sample, children }: { sample: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.legendRow}>
      {sample}
      <span>{children}</span>
    </div>
  );
}

/** Explains link colours, dash patterns, LEDs and packet colours. */
export function Legend() {
  return (
    <div className={styles.legend} data-testid="legend">
      <div className={styles.legendGroup}>
        <div className={styles.legendHeading}>Estado del enlace</div>
        {STATES.map((item) => (
          <Row key={item.state} sample={<Sample state={item.state} led={item.led} />}>
            {item.text}
          </Row>
        ))}
        <Row sample={<Sample led="off" state="down" />}>LED apagado: equipo sin energía</Row>
      </div>
      <div className={styles.legendGroup}>
        <div className={styles.legendHeading}>Tipo de cable</div>
        {CABLES.map((cable) => (
          <Row key={cable} sample={<Sample cable={cable} />}>
            {CABLE_LABEL[cable]}
            {cable === 'copper-crossover' ? ' (marca ✕ al centro)' : cable === 'fiber' ? ' (línea gruesa)' : cable === 'console' ? ' (línea fina)' : ''}
          </Row>
        ))}
      </div>
      <div className={styles.legendGroup}>
        <div className={styles.legendHeading}>Tramas</div>
        <div className={styles.legendProtos}>
          {PROTOCOLS.map((proto) => (
            <span key={proto} className={styles.protoChip} data-proto={proto}>
              {proto}
            </span>
          ))}
        </div>
        <span>Toca una trama o una marca ✕ roja para ver qué lleva y por qué se descartó.</span>
      </div>
    </div>
  );
}
