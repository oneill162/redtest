import { memo } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import styles from './Terminal.module.css';

export type KeyAction =
  | { readonly kind: 'tab' }
  | { readonly kind: 'help' }
  | { readonly kind: 'up' }
  | { readonly kind: 'down' }
  | { readonly kind: 'left' }
  | { readonly kind: 'right' }
  | { readonly kind: 'interrupt' }
  | { readonly kind: 'text'; readonly text: string };

interface KeyDef {
  readonly id: string;
  readonly label: ReactNode;
  /** Spanish description for assistive tech and tooltips. */
  readonly title: string;
  readonly action: KeyAction;
  readonly wide?: boolean;
}

/** Symbols that take two or three taps on a phone keyboard and appear in almost every command. */
const SYMBOLS: ReadonlyArray<readonly [symbol: string, name: string]> = [
  ['|', 'pipe'],
  ['/', 'barra'],
  ['-', 'guion'],
  ['.', 'punto'],
  [':', 'dos puntos'],
  ['_', 'guion bajo'],
  ['~', 'virgulilla'],
  ['>', 'mayor que'],
];

const KEYS: readonly KeyDef[] = [
  { id: 'tab', label: 'Tab', title: 'Tab: autocompletar', action: { kind: 'tab' }, wide: true },
  { id: 'help', label: '?', title: 'Signo de interrogación: ayuda del comando', action: { kind: 'help' } },
  { id: 'up', label: <ArrowUp aria-hidden />, title: 'Flecha arriba: comando anterior', action: { kind: 'up' } },
  { id: 'down', label: <ArrowDown aria-hidden />, title: 'Flecha abajo: comando siguiente', action: { kind: 'down' } },
  { id: 'interrupt', label: 'Ctrl+C', title: 'Ctrl+C: interrumpir', action: { kind: 'interrupt' }, wide: true },
  ...SYMBOLS.map(
    ([symbol, name]): KeyDef => ({
      id: `symbol-${name.replace(/\s+/g, '-')}`,
      label: symbol,
      title: `Escribir ${symbol} (${name})`,
      action: { kind: 'text', text: symbol },
    }),
  ),
  { id: 'left', label: <ArrowLeft aria-hidden />, title: 'Mover el cursor a la izquierda', action: { kind: 'left' } },
  { id: 'right', label: <ArrowRight aria-hidden />, title: 'Mover el cursor a la derecha', action: { kind: 'right' } },
];

/** Pressing a key must never move focus away from the input (that would close the on-screen keyboard). */
function keepFocus(event: SyntheticEvent): void {
  event.preventDefault();
}

interface KeyBarProps {
  onKey(action: KeyAction): void;
  /** Take the bar out of interaction (while the editor overlay covers the terminal). */
  inert?: boolean;
}

/**
 * Touch helper bar: the keys a phone keyboard hides or lacks. Horizontally scrollable, every target
 * at least --touch-target wide and tall. Keys are not tab stops: they duplicate physical keys.
 */
export const KeyBar = memo(function KeyBar({ onKey, inert = false }: KeyBarProps) {
  return (
    <div
      className={styles.keys}
      role="toolbar"
      aria-label="Teclas de ayuda de la terminal"
      inert={inert}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
    >
      {KEYS.map((key) => (
        <button
          key={key.id}
          type="button"
          tabIndex={-1}
          className={key.wide ? `${styles.key} ${styles.keyWide}` : styles.key}
          aria-label={key.title}
          title={key.title}
          data-key={key.id}
          onClick={() => onKey(key.action)}
        >
          {key.label}
        </button>
      ))}
    </div>
  );
});
