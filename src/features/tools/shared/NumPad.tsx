import { Icon } from '@/ui';
import styles from './shared.module.css';

export interface NumPadProps {
  value: string;
  onChange: (value: string) => void;
  /** Extra keys shown in the left slot (default "."). */
  keys?: ReadonlyArray<string>;
  onSubmit?: () => void;
  submitLabel?: string;
  disabled?: boolean;
}

/** On-screen numeric pad that suits IPv4 entry: digits, dot, slash, backspace and a submit key. */
export function NumPad({ value, onChange, keys = ['.', '/'], onSubmit, submitLabel = 'Comprobar', disabled }: NumPadProps) {
  const press = (k: string) => onChange(value + k);
  return (
    <div className={styles.pad} role="group" aria-label="Teclado numérico">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
        <button key={k} type="button" className={styles.padKey} disabled={disabled} onClick={() => press(k)}>
          {k}
        </button>
      ))}
      <button type="button" className={styles.padKey} disabled={disabled} onClick={() => press(keys[0] ?? '.')}>
        {keys[0] ?? '.'}
      </button>
      <button type="button" className={styles.padKey} disabled={disabled} onClick={() => press('0')}>
        0
      </button>
      <button type="button" className={styles.padKey} disabled={disabled} aria-label="Borrar último carácter" onClick={() => onChange(value.slice(0, -1))}>
        <Icon name="Undo2" size="md" />
      </button>
      {keys.slice(1).map((k) => (
        <button key={k} type="button" className={styles.padKey} disabled={disabled} onClick={() => press(k)}>
          {k}
        </button>
      ))}
      <button type="button" className={styles.padKey} disabled={disabled} onClick={() => press(' ')}>
        espacio
      </button>
      <button type="button" className={styles.padKey} disabled={disabled} aria-label="Borrar todo" onClick={() => onChange('')}>
        C
      </button>
      {onSubmit && (
        <button type="button" className={`${styles.padKey} ${styles.padSubmit}`} disabled={disabled} onClick={onSubmit}>
          {submitLabel}
        </button>
      )}
    </div>
  );
}
