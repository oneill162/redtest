import type { ReactNode } from 'react';
import styles from './shared.module.css';

/**
 * A 32-bit (or any length) bit string drawn as grouped cells, octet by octet.
 * `boundary` colours the first N bits as network and the rest as host.
 */
export function BitString({ bits, boundary, label, onToggle }: { bits: string; boundary?: number; label?: string; onToggle?: (index: number) => void }) {
  const clean = bits.replace(/[^01]/g, '');
  return (
    <div className={styles.bitString} role="group" aria-label={label ?? 'Bits'}>
      {Array.from({ length: Math.ceil(clean.length / 8) }, (_, o) => (
        <span key={o} className={styles.octet}>
          {clean
            .slice(o * 8, o * 8 + 8)
            .split('')
            .map((b, i) => {
              const idx = o * 8 + i;
              const cls = [styles.bit, boundary === undefined ? '' : idx < boundary ? styles.bitNet : styles.bitHost, b === '1' ? styles.bitOn : ''].join(' ');
              return onToggle ? (
                <button key={i} type="button" className={`${cls} ${styles.bitBtn}`} aria-pressed={b === '1'} aria-label={`Bit ${idx + 1}: ${b}`} onClick={() => onToggle(idx)}>
                  {b}
                </button>
              ) : (
                <span key={i} className={cls}>
                  {b}
                </span>
              );
            })}
        </span>
      ))}
    </div>
  );
}

export function BitLegend({ children }: { children?: ReactNode }) {
  return (
    <p className={styles.legend}>
      <span className={`${styles.swatch} ${styles.bitNet}`} /> parte de red
      <span className={`${styles.swatch} ${styles.bitHost}`} /> parte de host
      {children}
    </p>
  );
}
