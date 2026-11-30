import { toast } from '@/ui';

/** Copies text to the clipboard (with a fallback for insecure contexts) and confirms with a toast. */
export async function copyText(text: string, what = 'Copiado'): Promise<boolean> {
  let done = false;
  try {
    await navigator.clipboard.writeText(text);
    done = true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      done = document.execCommand('copy');
      area.remove();
    } catch {
      done = false;
    }
  }
  if (done) toast.success(what);
  else toast.error('No se pudo copiar. Selecciona el texto y cópialo a mano.');
  return done;
}
