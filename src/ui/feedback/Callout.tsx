import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import type { Tone } from '../internal/types';
import { Icon, renderIcon, type IconLike, type IconName } from '../domain/Icon';
import tones from './tone.module.css';
import styles from './Callout.module.css';

export type CalloutTone = 'info' | 'tip' | 'warning' | 'danger' | 'success';

const TONE_CLASS: Record<CalloutTone, Tone> = {
  info: 'info',
  tip: 'primary',
  warning: 'warning',
  danger: 'danger',
  success: 'success',
};

const TONE_ICON: Record<CalloutTone, IconName> = {
  info: 'Info',
  tip: 'Lightbulb',
  warning: 'TriangleAlert',
  danger: 'CircleAlert',
  success: 'CircleCheck',
};

/** Read by screen readers before the content when there is no title. */
const TONE_WORD: Record<CalloutTone, string> = {
  info: 'Información',
  tip: 'Consejo',
  warning: 'Advertencia',
  danger: 'Peligro',
  success: 'Correcto',
};

export interface CalloutProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: CalloutTone;
  title?: ReactNode;
  /** Replaces the default icon of the tone. */
  icon?: IconLike;
  /** Buttons or links under the text. */
  actions?: ReactNode;
  /** Shows a × button. */
  onDismiss?: () => void;
  /** Announce immediately when it appears (validation results, failures). */
  live?: boolean;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

/**
 * Highlighted note inside the content: info, tip ("Consejo"), warning, danger or success.
 * Tone is conveyed by icon and word, not only by colour.
 */
export function Callout({ tone = 'info', title, icon, actions, onDismiss, live = false, className, children, ref, ...rest }: CalloutProps) {
  return (
    <div
      ref={ref}
      role={live ? (tone === 'danger' ? 'alert' : 'status') : 'note'}
      className={cx(styles.callout, tones[TONE_CLASS[tone]], className)}
      {...rest}
    >
      <span className={styles.icon}>{renderIcon(icon ?? TONE_ICON[tone], { label: TONE_WORD[tone] })}</span>
      <div className={styles.content}>
        {title !== undefined && <div className={styles.title}>{title}</div>}
        {children !== undefined && children !== null && <div className={styles.body}>{children}</div>}
        {actions !== undefined && <div className={styles.actions}>{actions}</div>}
      </div>
      {onDismiss && (
        <button type="button" className={styles.dismiss} onClick={onDismiss} aria-label="Cerrar aviso">
          <Icon name="X" size="sm" />
        </button>
      )}
    </div>
  );
}
