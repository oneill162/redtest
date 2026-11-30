/**
 * Promise-based confirmation dialog.
 *
 *   if (await confirm({ title: '¿Eliminar el switch SW1?', message: 'Se quitarán sus 3 cables.', confirmLabel: 'Eliminar', danger: true })) { … }
 *
 * <ConfirmHost> (mounted in the shell) renders the dialog. Without a host it falls back to window.confirm.
 */
import type { ReactNode } from 'react';

export interface ConfirmOptions {
  title: string;
  /** Explains the consequence in one or two sentences. */
  message?: ReactNode;
  /** Label of the confirming button: say what it does ("Eliminar", "Reiniciar lab"). Default "Aceptar". */
  confirmLabel?: string;
  /** Default "Cancelar". */
  cancelLabel?: string;
  /** Destructive action: red confirm button and focus starts on Cancel. */
  danger?: boolean;
}

export interface ConfirmRequest extends ConfirmOptions {
  id: number;
  resolve: (accepted: boolean) => void;
}

let requests: ConfirmRequest[] = [];
let counter = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export const confirmStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): ConfirmRequest[] {
    return requests;
  },
  /** Resolves the oldest request (the one on screen). */
  settle(id: number, accepted: boolean): void {
    const request = requests.find((item) => item.id === id);
    if (!request) return;
    requests = requests.filter((item) => item.id !== id);
    request.resolve(accepted);
    emit();
  },
  hasHost(): boolean {
    return listeners.size > 0;
  },
};

/** Asks the learner to confirm; resolves true (confirmed) or false (cancelled / dismissed). */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  if (!confirmStore.hasHost()) {
    const text = typeof options.message === 'string' ? `${options.title}\n\n${options.message}` : options.title;
    const fallback = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(text) : false;
    return Promise.resolve(fallback);
  }
  return new Promise<boolean>((resolve) => {
    requests = [...requests, { ...options, id: ++counter, resolve }];
    emit();
  });
}
