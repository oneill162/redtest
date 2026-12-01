import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type {
  ChangeEvent,
  ClipboardEvent,
  CSSProperties,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  Ref,
} from 'react';
import { ArrowDownToLine } from 'lucide-react';
import type { ShellSession, TextStyle } from '@/shell/types';
import type { Line, ScrollBuffer, Segment } from './buffer';
import { getTerminalController } from './controller';
import { EditorOverlay } from './EditorOverlay';
import { KeyBar } from './KeyBar';
import type { KeyAction } from './KeyBar';
import { computeKeyboardInset } from './text';
import styles from './Terminal.module.css';

export interface TerminalHandle {
  /** Focus the input line (opens the on-screen keyboard when called from a user gesture). */
  focus(): void;
  /** Clear the scrollback (same as Ctrl+L). */
  clear(): void;
  /**
   * Type and execute a command as if the user had done it (guided labs). Resolves when the command
   * has finished. If another command is running, the line waits its turn like pasted input.
   */
  run(line: string): Promise<void>;
  /** Print a line into the scrollback from outside the shell (hints, lab messages). */
  print(text: string, style?: TextStyle): void;
}

export interface TerminalProps {
  /** The shell to render. Each session keeps its own scrollback and history for as long as the object lives. */
  session: ShellSession;
  /** Font size: a number of pixels or any CSS length. Defaults to --text-sm. */
  fontSize?: number | string;
  /** Focus the input when mounted (and when `session` changes). */
  autoFocus?: boolean;
  /** Called after each executed command has finished (not for empty lines nor readLine answers). */
  onCommand?: (line: string) => void;
  className?: string;
  ref?: Ref<TerminalHandle>;
}

const PROBE_TEXT = '0'.repeat(40);
/** iOS zooms the page when a focused input has a font smaller than this. */
const IOS_MIN_INPUT_FONT = 16;
/** Pixels from the bottom within which the view still counts as "at the end". */
const STICK_THRESHOLD = 24;
/** Height the terminal keeps even when the on-screen keyboard would cover more. */
const MIN_VISIBLE_HEIGHT = 132;

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function renderSegments(segs: readonly Segment[]): ReactNode {
  return segs.map((seg, i) =>
    seg.style === 'normal' ? (
      seg.text
    ) : (
      <span key={i} className={styles.seg} data-style={seg.style}>
        {seg.text}
      </span>
    ),
  );
}

const LineView = memo(function LineView({ line }: { line: Line }) {
  return <div className={styles.line}>{line.segs.length === 0 ? <br /> : renderSegments(line.segs)}</div>;
});

interface OutputProps {
  buffer: ScrollBuffer;
  /** Only here to invalidate the memo: the buffer object itself is mutable. */
  version: number;
  /** The unterminated last line is drawn in the input row instead. */
  skipLast: boolean;
}

const Output = memo(function Output({ buffer, skipLast }: OutputProps) {
  const lines = buffer.lines;
  const count = skipLast ? lines.length - 1 : lines.length;
  const items: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const line = lines[i]!;
    items.push(<LineView key={line.id} line={line} />);
  }
  return (
    <div role="log" aria-live="polite" aria-relevant="additions" aria-label="Salida de la terminal">
      {items}
    </div>
  );
});

/**
 * Touch-first terminal emulator for any ShellSession: scrollback with selectable text, an inline
 * real <input> (so phone keyboards open), history, completion, instant "?" help, multi-line paste,
 * a helper key bar and an editor overlay for `io.openEditor`.
 */
export function Terminal({ session, fontSize, autoFocus = false, onCommand, className, ref }: TerminalProps) {
  const ctrl = getTerminalController(session);
  useSyncExternalStore(ctrl.subscribe, ctrl.getVersion, ctrl.getVersion);

  const rootRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);

  /** Follow new output. Turned off when the user scrolls up, back on at the bottom or on any input. */
  const stickRef = useRef(true);
  const [scrolledUp, setScrolledUp] = useState(false);
  /** Caret wanted while the input is not focused (helper keys used with the keyboard closed). */
  const blurredCaretRef = useRef<number | null>(null);
  /** The physical "?" key already asked the shell and it declined: do not ask again on the input event. */
  const helpDeclinedRef = useRef(false);
  const [metrics, setMetrics] = useState<{ lineHeight: number; inputScale: number | null }>({
    lineHeight: 0,
    inputScale: null,
  });

  // ── helpers ──────────────────────────────────────────────────────────────

  const scrollToEnd = useCallback(() => {
    const screen = screenRef.current;
    if (screen) screen.scrollTop = screen.scrollHeight;
  }, []);

  const follow = useCallback(() => {
    stickRef.current = true;
    setScrolledUp(false);
    scrollToEnd();
  }, [scrollToEnd]);

  const focusInput = useCallback(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const caretOf = (input: HTMLInputElement): [start: number, end: number] => {
    if (document.activeElement !== input && blurredCaretRef.current !== null) {
      return [blurredCaretRef.current, blurredCaretRef.current];
    }
    const start = input.selectionStart ?? input.value.length;
    return [start, input.selectionEnd ?? start];
  };

  // ── session attachment ───────────────────────────────────────────────────

  useLayoutEffect(() => {
    stickRef.current = true;
    setScrolledUp(false);
    blurredCaretRef.current = null;
    return ctrl.attach();
  }, [ctrl]);

  const onCommandRef = useRef(onCommand);
  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);
  useEffect(() => ctrl.onCommand((line) => onCommandRef.current?.(line)), [ctrl]);

  useEffect(() => {
    if (autoFocus) focusInput();
  }, [autoFocus, ctrl, focusInput]);

  useImperativeHandle(
    ref,
    () => ({
      focus: focusInput,
      clear: () => ctrl.clearScreen(),
      run: (line: string) => {
        stickRef.current = true;
        return ctrl.run(line);
      },
      print: (text: string, style?: TextStyle) => ctrl.print(text, style),
    }),
    [ctrl, focusInput],
  );

  // ── measuring: columns, line height, iOS input scale ─────────────────────

  useLayoutEffect(() => {
    const screen = screenRef.current;
    const probe = probeRef.current;
    if (!screen || !probe) return;
    const ios = isIOS();

    const measure = () => {
      const probeRect = probe.getBoundingClientRect();
      const charWidth = probeRect.width / PROBE_TEXT.length;
      if (!(charWidth > 0)) return; // not laid out (hidden, or a test environment without layout)
      const style = getComputedStyle(screen);
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const width = screen.clientWidth - padding;
      if (width > 0) ctrl.setColumns(Math.max(10, Math.floor((width + 0.5) / charWidth)));

      const fontPx = parseFloat(style.fontSize) || 0;
      const inputScale = ios && fontPx > 0 && fontPx < IOS_MIN_INPUT_FONT ? fontPx / IOS_MIN_INPUT_FONT : null;
      const lineHeight = probeRect.height;
      setMetrics((prev) =>
        prev.lineHeight === lineHeight && prev.inputScale === inputScale ? prev : { lineHeight, inputScale },
      );
      if (stickRef.current) screen.scrollTop = screen.scrollHeight;
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(screen);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [ctrl, fontSize]);

  // ── scrolling ────────────────────────────────────────────────────────────

  // After every render: keep the end in view while following.
  useLayoutEffect(() => {
    if (stickRef.current) scrollToEnd();
  });

  const onScroll = () => {
    const screen = screenRef.current;
    if (!screen) return;
    const atEnd = screen.scrollHeight - screen.scrollTop - screen.clientHeight <= STICK_THRESHOLD;
    stickRef.current = atEnd;
    setScrolledUp(!atEnd);
  };

  // ── caret after programmatic edits ───────────────────────────────────────

  useLayoutEffect(() => {
    const caret = ctrl.consumeCaret();
    const input = inputRef.current;
    if (caret === null || !input) return;
    if (document.activeElement === input) {
      input.setSelectionRange(caret, caret);
      blurredCaretRef.current = null;
    } else {
      // Do not touch the selection of an unfocused input: on iOS that focuses it and opens the keyboard.
      blurredCaretRef.current = caret;
    }
  });

  // ── on-screen keyboard: lift the frame above it ──────────────────────────

  useEffect(() => {
    const root = rootRef.current;
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!root || !viewport) return;
    let frame = 0;
    let applied = 0;

    const update = () => {
      frame = 0;
      const active = document.activeElement;
      const typing = active instanceof HTMLElement && root.contains(active) && active.matches('input, textarea');
      let inset = 0;
      if (typing) {
        const rect = root.getBoundingClientRect();
        inset = computeKeyboardInset({
          rootTop: rect.top,
          rootBottom: rect.bottom,
          viewportOffsetTop: viewport.offsetTop,
          viewportHeight: viewport.height,
          viewportScale: viewport.scale,
          layoutHeight: window.innerHeight,
          minVisible: MIN_VISIBLE_HEIGHT,
        });
      }
      if (inset === applied) return;
      applied = inset;
      root.style.setProperty('--term-kb-inset', `${inset}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    root.addEventListener('focusin', schedule);
    root.addEventListener('focusout', schedule);
    // The host can resize the terminal while the keyboard is up (a bottom sheet growing to full height when the
    // input is focused): measure again, or the inset computed half-way through that animation would stick.
    // The inset only moves the inner frame, never the root box, so this cannot loop.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(root);
    return () => {
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('scroll', schedule);
      root.removeEventListener('focusin', schedule);
      root.removeEventListener('focusout', schedule);
    };
  }, []);

  // ── editor overlay focus hand-over ───────────────────────────────────────

  const editorOpen = ctrl.editor !== null;
  const hadEditorRef = useRef(false);
  useLayoutEffect(() => {
    if (hadEditorRef.current && !editorOpen) focusInput();
    hadEditorRef.current = editorOpen;
  }, [editorOpen, focusInput]);

  // ── actions shared by the physical keyboard and the helper keys ──────────

  const typeText = (text: string) => {
    const input = inputRef.current;
    if (!input) return;
    const [start, end] = caretOf(input);
    ctrl.insert(text, start, end);
  };

  const askHelp = (): boolean => {
    const input = inputRef.current;
    if (!input) return false;
    return ctrl.help(caretOf(input)[0]);
  };

  const moveCaret = (delta: number) => {
    const input = inputRef.current;
    if (!input) return;
    const [start] = caretOf(input);
    ctrl.edit(ctrl.input, start + delta);
  };

  const onKey = (action: KeyAction) => {
    const input = inputRef.current;
    follow();
    switch (action.kind) {
      case 'tab':
        if (input) ctrl.complete(caretOf(input)[0]);
        break;
      case 'help':
        if (!askHelp()) typeText('?');
        break;
      case 'up':
        ctrl.historyPrev();
        break;
      case 'down':
        ctrl.historyNext();
        break;
      case 'left':
        moveCaret(-1);
        break;
      case 'right':
        moveCaret(1);
        break;
      case 'interrupt':
        ctrl.interrupt();
        break;
      case 'text':
        typeText(action.text);
        break;
    }
  };
  // KeyBar is memoized; give it a stable callback that always sees the latest render.
  const onKeyRef = useRef(onKey);
  useLayoutEffect(() => {
    onKeyRef.current = onKey;
  });
  const handleKey = useCallback((action: KeyAction) => onKeyRef.current(action), []);

  // ── input events ─────────────────────────────────────────────────────────

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const input = event.currentTarget;
    const value = input.value;
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? start;

    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      switch (event.key.toLowerCase()) {
        case 'c':
          if (ctrl.mode === 'idle' && start !== end) return; // a selection in the line: let the browser copy it
          event.preventDefault();
          if (!event.repeat) {
            follow();
            ctrl.interrupt();
          }
          return;
        case 'l':
          event.preventDefault();
          ctrl.clearScreen();
          follow();
          return;
        case 'a':
          event.preventDefault();
          input.setSelectionRange(0, 0);
          return;
        case 'e':
          event.preventDefault();
          input.setSelectionRange(value.length, value.length);
          return;
        case 'u':
          event.preventDefault();
          ctrl.edit(value.slice(start), 0);
          return;
        case 'k':
          event.preventDefault();
          ctrl.edit(value.slice(0, start), start);
          return;
        default:
          return;
      }
    }
    if (event.metaKey) return;

    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        follow();
        ctrl.submit();
        return;
      case 'Tab':
        if (event.shiftKey) return; // Shift+Tab still leaves the terminal
        event.preventDefault();
        follow();
        ctrl.complete(start);
        return;
      case 'ArrowUp':
        event.preventDefault();
        follow();
        ctrl.historyPrev();
        return;
      case 'ArrowDown':
        event.preventDefault();
        follow();
        ctrl.historyNext();
        return;
      case '?':
        if (ctrl.mode !== 'idle' || !session.instantHelp) return;
        follow();
        if (ctrl.help(start)) event.preventDefault();
        else helpDeclinedRef.current = true;
        return;
      default:
        return;
    }
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const value = input.value;
    const declined = helpDeclinedRef.current;
    helpDeclinedRef.current = false;
    blurredCaretRef.current = null;
    if (stickRef.current === false) follow();

    // On-screen keyboards give no usable keydown: detect a freshly typed "?" from the value itself.
    if (!declined && ctrl.mode === 'idle' && session.instantHelp && value.length === ctrl.input.length + 1) {
      const at = (input.selectionStart ?? value.length) - 1;
      if (at >= 0 && value[at] === '?' && value.slice(0, at) + value.slice(at + 1) === ctrl.input && ctrl.help(at)) {
        return; // the controlled value (without the "?") is restored by React
      }
    }
    ctrl.setInput(value);
  };

  const onInputPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    if (!/[\r\n]/.test(text)) return; // single line: the browser inserts it
    event.preventDefault();
    const input = event.currentTarget;
    follow();
    ctrl.paste(text, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length);
  };

  // Implicit submission: the "send"/"go" key of keyboards that do not emit a usable Enter keydown.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    follow();
    ctrl.submit();
  };

  // ── pointer / keyboard on the rest of the terminal ───────────────────────

  const onScreenClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === inputRef.current) return;
    const selection = window.getSelection();
    // The user just selected text to copy it: focusing the input would throw the selection away.
    if (selection && !selection.isCollapsed && selection.toString() !== '') return;
    focusInput();
  };

  // Keys pressed while focus is on the terminal but not in the input (e.g. after selecting text).
  const onRootKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target === inputRef.current || ctrl.editor || target.closest('button, [data-terminal-editor]')) return;
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.key.toLowerCase() !== 'c') return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return; // copy
      event.preventDefault();
      if (!event.repeat) ctrl.interrupt();
      focusInput();
      return;
    }
    if (event.metaKey || event.altKey) return;
    // Typing anywhere in the terminal goes to the input line, like a real terminal.
    if (event.key.length === 1 || event.key === 'Enter' || event.key === 'Backspace' || event.key === 'ArrowUp') {
      focusInput();
    }
  };

  // ── render ───────────────────────────────────────────────────────────────

  const { buffer, mode, read } = ctrl;
  const hoistOpenLine = mode !== 'idle' && buffer.open;
  const openLine = hoistOpenLine ? buffer.openLine : null;
  const masked = mode === 'reading' && read?.mask === true;
  const promptText = mode === 'idle' ? ctrl.prompt : mode === 'reading' ? (read?.prompt ?? '') : '';
  const basis = Math.max(8, Math.min(ctrl.input.length + 2, ctrl.columns));

  const rootStyle: Record<string, string> = {};
  if (fontSize !== undefined) rootStyle['--term-font-size'] = typeof fontSize === 'number' ? `${fontSize}px` : fontSize;
  if (metrics.inputScale !== null && metrics.lineHeight > 0) {
    rootStyle['--term-input-scale'] = String(metrics.inputScale);
    rootStyle['--term-input-font'] = `${IOS_MIN_INPUT_FONT}px`;
    rootStyle['--term-line-h'] = `${metrics.lineHeight}px`;
  }
  const scaledInput = '--term-input-scale' in rootStyle;

  const inputLabel =
    mode === 'reading'
      ? promptText.trim() || 'Respuesta para el comando'
      : mode === 'running'
        ? 'Comando en ejecución. Ctrl+C para interrumpir.'
        : 'Línea de comandos';

  return (
    <div
      ref={rootRef}
      className={className ? `${styles.root} ${className}` : styles.root}
      style={rootStyle as CSSProperties}
      tabIndex={-1}
      data-mode={mode}
      data-scaled-input={scaledInput ? '' : undefined}
      onKeyDown={onRootKeyDown}
    >
      <div className={styles.frame}>
        <div className={styles.screenWrap} inert={editorOpen}>
          <div ref={screenRef} className={styles.screen} onScroll={onScroll} onClick={onScreenClick}>
            <Output buffer={buffer} version={buffer.version} skipLast={hoistOpenLine} />
            <form className={styles.inputRow} onSubmit={onSubmit} autoComplete="off" noValidate>
              {(openLine || promptText !== '') && (
                <span className={styles.prefix} data-prefix>
                  {openLine ? renderSegments(openLine.segs) : null}
                  {promptText !== '' ? (
                    <span className={styles.seg} data-style="prompt">
                      {promptText}
                    </span>
                  ) : null}
                </span>
              )}
              <span className={styles.inputWrap} style={{ '--term-input-basis': `${basis}ch` } as CSSProperties}>
                <input
                  ref={inputRef}
                  className={masked ? `${styles.input} ${styles.masked}` : styles.input}
                  type="text"
                  inputMode="text"
                  value={ctrl.input}
                  onChange={onInputChange}
                  onKeyDown={onInputKeyDown}
                  onPaste={onInputPaste}
                  aria-label={inputLabel}
                  aria-busy={mode === 'running'}
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="send"
                  data-masked={masked ? '' : undefined}
                  data-1p-ignore=""
                  data-lpignore="true"
                  data-form-type="other"
                />
              </span>
            </form>
          </div>
          {scrolledUp && (
            <button
              type="button"
              className={styles.jump}
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={follow}
            >
              <ArrowDownToLine aria-hidden />
              Ir al final
            </button>
          )}
        </div>
        <KeyBar onKey={handleKey} inert={editorOpen} />
        {ctrl.editor && (
          <EditorOverlay key={ctrl.editor.id} request={ctrl.editor} onClose={(result) => ctrl.closeEditor(result)} />
        )}
      </div>
      <span ref={probeRef} className={styles.probe} aria-hidden="true">
        {PROBE_TEXT}
      </span>
    </div>
  );
}
