import { useCallback, useState } from 'react';

export interface Disclosure {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
  setOpen: (open: boolean) => void;
}

/**
 * Open/closed state for modals, sheets, menus and collapsible areas.
 *   const help = useDisclosure();
 *   <Button onClick={help.open}>Ayuda</Button> <Modal open={help.isOpen} onClose={help.close} … />
 */
export function useDisclosure(initial = false): Disclosure {
  const [isOpen, setOpen] = useState(initial);
  const open = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  return { isOpen, open, close, toggle, setOpen };
}
