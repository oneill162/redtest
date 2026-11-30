import { useRef, useSyncExternalStore } from 'react';
import { Button } from '../actions/Button';
import { confirmStore, type ConfirmRequest } from './confirmStore';
import { Modal } from './Modal';

/** Renders the dialogs requested with `confirm()`. Mounted once by the app shell. */
export function ConfirmHost() {
  const requests = useSyncExternalStore(confirmStore.subscribe, confirmStore.getSnapshot, confirmStore.getSnapshot);
  const current = requests[0];
  // Keep the last request around so the dialog keeps its text while it animates out.
  const last = useRef<ConfirmRequest | undefined>(undefined);
  if (current) last.current = current;
  const shown = current ?? last.current;
  if (!shown) return null;

  const settle = (accepted: boolean) => confirmStore.settle(shown.id, accepted);

  return (
    <Modal
      key={shown.id}
      open={current !== undefined}
      onClose={() => settle(false)}
      title={shown.title}
      role="alertdialog"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => settle(false)} data-autofocus={shown.danger ? '' : undefined}>
            {shown.cancelLabel ?? 'Cancelar'}
          </Button>
          <Button
            variant={shown.danger ? 'danger' : 'primary'}
            onClick={() => settle(true)}
            data-autofocus={shown.danger ? undefined : ''}
          >
            {shown.confirmLabel ?? 'Aceptar'}
          </Button>
        </>
      }
    >
      {shown.message}
    </Modal>
  );
}
