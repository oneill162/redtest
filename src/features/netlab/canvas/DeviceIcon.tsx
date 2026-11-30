import type { VisualKind } from '../state/selectors';
import styles from './Canvas.module.css';

/**
 * Schematic symbol of a device kind, drawn around (0, 0) inside the node box (64 × 52 world units).
 * Shapes follow the usual network-diagram conventions so they read without colour:
 * router = disc with crossed arrows, switch = flat box with opposed arrows, layer-3 switch = the switch
 * box with a router disc inside, PC = monitor, server = tower with drive bays.
 */
export function DeviceIcon({ kind }: { kind: VisualKind }) {
  switch (kind) {
    case 'router':
      return (
        <g className={styles.icon}>
          <circle r={22} className={styles.iconBody} />
          <path d="M-14 0h28M0-14v28" className={styles.iconStroke} />
          <path d="M-14 0l5-4M-14 0l5 4M14 0l-5-4M14 0l-5 4M0-14l-4 5M0-14l4 5M0 14l-4-5M0 14l4-5" className={styles.iconStroke} />
        </g>
      );
    case 'switch':
      return (
        <g className={styles.icon}>
          <rect x={-28} y={-15} width={56} height={30} rx={5} className={styles.iconBody} />
          <path d="M-18-6h22M18 6h-22" className={styles.iconStroke} />
          <path d="M4-6l-5-4M4-6l-5 4M-4 6l5-4M-4 6l5 4" className={styles.iconStroke} />
        </g>
      );
    case 'l3switch':
      return (
        <g className={styles.icon}>
          <rect x={-28} y={-18} width={56} height={36} rx={5} className={styles.iconBody} />
          <circle r={12} className={styles.iconInner} />
          <path d="M-8 0h16M0-8v16" className={styles.iconStroke} />
          <path d="M-22-11h8M22-11h-8M-22 11h8M22 11h-8" className={styles.iconStroke} />
        </g>
      );
    case 'pc':
      return (
        <g className={styles.icon}>
          <rect x={-22} y={-20} width={44} height={29} rx={4} className={styles.iconBody} />
          <rect x={-17} y={-15} width={34} height={19} rx={2} className={styles.iconInner} />
          <path d="M-5 9v7M5 9v7M-13 17h26" className={styles.iconStroke} />
        </g>
      );
    case 'server':
      return (
        <g className={styles.icon}>
          <rect x={-17} y={-23} width={34} height={46} rx={4} className={styles.iconBody} />
          <path d="M-11-12h14M-11-2h14M-11 8h14" className={styles.iconStroke} />
          <circle cx={9} cy={-12} r={1.8} className={styles.iconDot} />
          <circle cx={9} cy={-2} r={1.8} className={styles.iconDot} />
          <circle cx={9} cy={8} r={1.8} className={styles.iconDot} />
        </g>
      );
  }
}
