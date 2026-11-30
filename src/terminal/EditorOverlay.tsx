import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Lock } from 'lucide-react';
import type { EditorRequest } from './controller';
import styles from './Terminal.module.css';

interface EditorOverlayProps {
  request: EditorRequest;
  /** Saved content, or null when the user cancelled / closed a read-only file. */
  onClose(result: string | null): void;
}

const INDENT = '  ';

/**
 * Stand-in for nano/vi: a text editor that covers the terminal while `io.openEditor` is pending.
 * The actions live in the title bar so they stay reachable while the on-screen keyboard is open.
 */
export function EditorOverlay({ request, onClose }: EditorOverlayProps) {
  const [text, setText] = useState(request.content);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(0, 0);
    area.scrollTop = 0;
  }, []);

  // Restore the caret after a programmatic edit (Tab → spaces).
  useLayoutEffect(() => {
    if (caretRef.current === null) return;
    areaRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [text]);

  const save = () => onClose(request.readOnly ? null : text);
  const cancel = () => onClose(null);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      save();
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !request.readOnly) {
      // Config files (YAML…) want spaces, and Tab must not move focus out of the editor.
      event.preventDefault();
      const area = event.currentTarget;
      const start = area.selectionStart;
      const end = area.selectionEnd;
      caretRef.current = start + INDENT.length;
      setText(text.slice(0, start) + INDENT + text.slice(end));
    }
  };

  return (
    <div className={styles.editor} role="dialog" aria-modal="true" aria-label={`Editor: ${request.title}`} data-terminal-editor>
      <div className={styles.editorBar}>
        <span className={styles.editorTitle} title={request.title}>
          {request.title}
        </span>
        {request.readOnly ? (
          <>
            <span className={styles.editorBadge}>
              <Lock aria-hidden />
              Solo lectura
            </span>
            <button type="button" className={styles.editorButton} onClick={cancel}>
              Cerrar
            </button>
          </>
        ) : (
          <>
            <button type="button" className={styles.editorButton} onClick={cancel}>
              Cancelar
            </button>
            <button type="button" className={`${styles.editorButton} ${styles.editorPrimary}`} onClick={save}>
              Guardar
            </button>
          </>
        )}
      </div>
      <textarea
        ref={areaRef}
        className={styles.editorText}
        value={text}
        readOnly={request.readOnly}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        aria-label={`Contenido de ${request.title}`}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        wrap="soft"
      />
    </div>
  );
}
