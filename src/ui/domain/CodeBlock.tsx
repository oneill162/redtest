import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { cx } from '../internal/cx';
import { IconButton } from '../actions/IconButton';
import styles from './CodeBlock.module.css';

export interface CodeBlockProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The text. In `cli` mode every line is a command unless it is marked as output. */
  code: string;
  /** 'cli' renders a prompt before each command line and dims the output lines. */
  mode?: 'plain' | 'cli';
  /** Prompt shown in cli mode ("$", "Router#"). */
  prompt?: string;
  /** In cli mode, lines starting with this prefix are output, not commands (prefix is not shown). Default "> ". */
  outputPrefix?: string;
  /** Small caption above the block ("Linux", "IOS"). */
  title?: string;
  /** Hide the copy button. */
  noCopy?: boolean;
  /** Wrap long lines instead of scrolling horizontally. */
  wrap?: boolean;
}

/** Text a learner copies from a cli block: commands only, without prompts or output. */
export function commandsOf(code: string, outputPrefix = '> '): string {
  return code
    .split('\n')
    .filter((line) => !line.startsWith(outputPrefix))
    .join('\n')
    .trim();
}

/** Monospace block with a copy button; `mode="cli"` separates prompt, command and output. */
export function CodeBlock({ code, mode = 'plain', prompt = '$', outputPrefix = '> ', title, noCopy = false, wrap = false, className, ...rest }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const text = mode === 'cli' ? commandsOf(code, outputPrefix) : code;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const lines = code.split('\n');
  return (
    <div className={cx(styles.block, className)} {...rest}>
      {(title || !noCopy) && (
        <div className={styles.bar}>
          <span className={styles.title}>{title}</span>
          {!noCopy && (
            <IconButton
              size="sm"
              label={copied ? 'Copiado' : 'Copiar'}
              icon={copied ? 'Check' : 'Copy'}
              onClick={copy}
              tooltip={false}
            />
          )}
        </div>
      )}
      <pre className={cx(styles.pre, wrap && styles.wrap)} tabIndex={0}>
        <code>
          {mode === 'cli'
            ? lines.map((line, i) => {
                const output = line.startsWith(outputPrefix);
                return (
                  <span key={i} className={styles.line}>
                    {output ? (
                      <span className={styles.output}>{line.slice(outputPrefix.length)}</span>
                    ) : (
                      <>
                        <span className={styles.prompt} aria-hidden="true">
                          {prompt}{' '}
                        </span>
                        <span className={styles.command}>{line}</span>
                      </>
                    )}
                    {'\n'}
                  </span>
                );
              })
            : code}
        </code>
      </pre>
      <span className={styles.live} role="status" aria-live="polite">
        {copied ? 'Copiado al portapapeles' : ''}
      </span>
    </div>
  );
}
