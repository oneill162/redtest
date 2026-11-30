import { useSyncExternalStore } from 'react';
import { cx } from '../internal/cx';
import { Icon, type IconName } from '../domain/Icon';
import { FLOATING_ATTR } from '../overlays/focusTrap';
import { toastStore, type ToastStore, type ToastTone } from './toastStore';
import styles from './ToastHost.module.css';

const ICONS: Record<ToastTone, IconName> = {
  success: 'CircleCheck',
  error: 'CircleX',
  warning: 'TriangleAlert',
  info: 'Info',
};

const TONE_LABEL: Record<ToastTone, string> = {
  success: 'Listo',
  error: 'Error',
  warning: 'Atención',
  info: 'Aviso',
};

/**
 * Renders the toast queue. Mounted once by the app shell; feature code only calls `toast.*`.
 * The region is always present and aria-live, so screen readers announce each new message.
 */
export function ToastHost({ store = toastStore }: { store?: ToastStore }) {
  const { visible, queued } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const floating = { [FLOATING_ATTR]: '9999' };

  return (
    <div className={styles.host} role="region" aria-label="Notificaciones" aria-live="polite" aria-relevant="additions text" {...floating}>
      {visible.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'error' ? 'alert' : 'status'}
          className={cx(styles.toast, styles[item.tone])}
          data-state={item.state}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget && item.state === 'closing') store.remove(item.id);
          }}
          onPointerEnter={() => store.pause(item.id)}
          onPointerLeave={() => store.resume(item.id)}
          onFocus={() => store.pause(item.id)}
          onBlur={() => store.resume(item.id)}
        >
          <span className={styles.icon}>
            <Icon name={ICONS[item.tone]} label={TONE_LABEL[item.tone]} />
          </span>
          <div className={styles.text}>
            {item.title && <div className={styles.title}>{item.title}</div>}
            <div className={styles.message}>
              {item.message}
              {item.count > 1 && <span className={styles.count}> ×{item.count}</span>}
            </div>
          </div>
          {item.action && (
            <button
              type="button"
              className={styles.action}
              onClick={() => {
                item.action?.onClick();
                store.dismiss(item.id);
              }}
            >
              {item.action.label}
            </button>
          )}
          <button type="button" className={styles.close} aria-label="Cerrar notificación" onClick={() => store.dismiss(item.id)}>
            <Icon name="X" size="sm" />
          </button>
        </div>
      ))}
      {queued > 0 && <div className={styles.more}>+{queued} más</div>}
    </div>
  );
}
