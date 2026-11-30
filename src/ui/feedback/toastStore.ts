/**
 * Toast queue (framework-free). At most `maxVisible` toasts are shown; the rest wait their turn.
 *
 *   import { toast } from '@/ui';
 *   toast.success('Configuración guardada');
 *   toast.error('No hay ruta hacia 10.0.2.1', { action: { label: 'Ver tabla', onClick: openRoutes } });
 */
import type { ReactNode } from 'react';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastOptions {
  /** Reuse an id to update a toast in place instead of stacking a new one. */
  id?: string;
  /** Bold first line. */
  title?: string;
  /** Milliseconds on screen; 0 keeps it until dismissed. Defaults depend on the tone. */
  duration?: number;
  /** One optional action button. */
  action?: { label: string; onClick: () => void };
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  message: ReactNode;
  title?: string;
  duration: number;
  action?: ToastOptions['action'];
  /** 'closing' while the exit animation plays. */
  state: 'open' | 'closing';
  /** How many times the same message was sent while visible ("×3"). */
  count: number;
}

export interface ToastSnapshot {
  visible: ToastItem[];
  queued: number;
}

export interface ToastStoreOptions {
  maxVisible?: number;
  /** Time allowed for the exit animation before the toast is removed for good. */
  exitMs?: number;
}

export const DEFAULT_DURATION: Record<ToastTone, number> = {
  success: 4000,
  info: 5000,
  warning: 7000,
  error: 8000,
};

export interface ToastStore {
  show: (tone: ToastTone, message: ReactNode, options?: ToastOptions) => string;
  /** Starts the exit of one toast (or all of them when no id is given). */
  dismiss: (id?: string) => void;
  /** Removes immediately (called by the host when the exit animation ends). */
  remove: (id: string) => void;
  /** Pause / resume auto-dismiss (pointer over the toast, focus inside it). */
  pause: (id: string) => void;
  resume: (id: string) => void;
  clear: () => void;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ToastSnapshot;
}

export function createToastStore(options: ToastStoreOptions = {}): ToastStore {
  const { maxVisible = 3, exitMs = 400 } = options;
  let visible: ToastItem[] = [];
  let queue: ToastItem[] = [];
  let snapshot: ToastSnapshot = { visible, queued: 0 };
  let counter = 0;
  const listeners = new Set<() => void>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const exitTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const emit = () => {
    snapshot = { visible, queued: queue.length };
    for (const listener of listeners) listener();
  };

  const stopTimer = (id: string) => {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
  };

  const startTimer = (item: ToastItem) => {
    stopTimer(item.id);
    if (item.duration > 0) timers.set(item.id, setTimeout(() => dismiss(item.id), item.duration));
  };

  const promote = () => {
    while (visible.length < maxVisible && queue.length > 0) {
      const next = queue[0];
      queue = queue.slice(1);
      visible = [...visible, next];
      startTimer(next);
    }
  };

  function remove(id: string): void {
    stopTimer(id);
    const exit = exitTimers.get(id);
    if (exit) clearTimeout(exit);
    exitTimers.delete(id);
    const before = visible.length + queue.length;
    visible = visible.filter((item) => item.id !== id);
    queue = queue.filter((item) => item.id !== id);
    if (visible.length + queue.length === before) return;
    promote();
    emit();
  }

  function dismiss(id?: string): void {
    if (id === undefined) {
      queue = [];
      for (const item of visible) dismiss(item.id);
      emit();
      return;
    }
    if (queue.some((item) => item.id === id)) {
      queue = queue.filter((item) => item.id !== id);
      emit();
      return;
    }
    const target = visible.find((item) => item.id === id);
    if (!target || target.state === 'closing') return;
    stopTimer(id);
    visible = visible.map((item) => (item.id === id ? { ...item, state: 'closing' } : item));
    if (exitMs <= 0) {
      remove(id);
      return;
    }
    exitTimers.set(id, setTimeout(() => remove(id), exitMs));
    emit();
  }

  function show(tone: ToastTone, message: ReactNode, opts: ToastOptions = {}): string {
    const duration = opts.duration ?? DEFAULT_DURATION[tone] + (opts.action ? 2000 : 0);

    // Same id: update in place.
    if (opts.id !== undefined) {
      const patch = (item: ToastItem): ToastItem =>
        item.id === opts.id ? { ...item, tone, message, title: opts.title, action: opts.action, duration, state: 'open' } : item;
      const shown = visible.find((item) => item.id === opts.id);
      if (shown) {
        const exit = exitTimers.get(shown.id);
        if (exit) clearTimeout(exit);
        exitTimers.delete(shown.id);
        visible = visible.map(patch);
        startTimer(visible.find((item) => item.id === opts.id)!);
        emit();
        return shown.id;
      }
      if (queue.some((item) => item.id === opts.id)) {
        queue = queue.map(patch);
        emit();
        return opts.id;
      }
    }

    // Same text again while it is still on screen: count it instead of stacking copies.
    if (typeof message === 'string') {
      const same = visible.find(
        (item) => item.state === 'open' && item.tone === tone && item.message === message && item.title === opts.title,
      );
      if (same && opts.id === undefined) {
        visible = visible.map((item) => (item.id === same.id ? { ...item, count: item.count + 1, duration } : item));
        startTimer({ ...same, duration });
        emit();
        return same.id;
      }
    }

    const item: ToastItem = {
      id: opts.id ?? `toast-${++counter}`,
      tone,
      message,
      title: opts.title,
      duration,
      action: opts.action,
      state: 'open',
      count: 1,
    };
    queue = [...queue, item];
    promote();
    emit();
    return item.id;
  }

  return {
    show,
    dismiss,
    remove,
    pause: stopTimer,
    resume: (id) => {
      const item = visible.find((entry) => entry.id === id);
      if (item && item.state === 'open') startTimer(item);
    },
    clear: () => {
      for (const timer of timers.values()) clearTimeout(timer);
      for (const timer of exitTimers.values()) clearTimeout(timer);
      timers.clear();
      exitTimers.clear();
      visible = [];
      queue = [];
      emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
  };
}

/** App-wide store rendered by <ToastHost> (mounted in the shell). */
export const toastStore = createToastStore();

/** Show a toast from anywhere (components, stores, plain modules). Returns the toast id. */
export const toast = {
  success: (message: ReactNode, options?: ToastOptions) => toastStore.show('success', message, options),
  error: (message: ReactNode, options?: ToastOptions) => toastStore.show('error', message, options),
  info: (message: ReactNode, options?: ToastOptions) => toastStore.show('info', message, options),
  warning: (message: ReactNode, options?: ToastOptions) => toastStore.show('warning', message, options),
  dismiss: (id?: string) => toastStore.dismiss(id),
};
