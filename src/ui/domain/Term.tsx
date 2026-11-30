import type { ReactNode } from 'react';
import { Link } from '@/app/router';
import { getTerm } from '@/content/glossary';
import { cx } from '../internal/cx';
import { Popover } from '../overlays/Popover';
import { Icon } from './Icon';
import styles from './Term.module.css';

const warned = new Set<string>();

export interface TermProps {
  /** Glossary id (kebab-case English term): "default-gateway". */
  id: string;
  /** Text shown in the sentence; defaults to the glossary term. */
  children?: ReactNode;
  className?: string;
}

/**
 * Inline glossary term: dotted underline; tap or focus opens a popover with the Spanish definition,
 * aliases and a link to the glossary. Unknown ids render plain text (and warn once in dev).
 */
export function Term({ id, children, className }: TermProps) {
  const entry = getTerm(id);
  if (!entry) {
    if (import.meta.env?.DEV && !warned.has(id)) {
      warned.add(id);
      console.warn(`[Term] "${id}" is not in the glossary.`);
    }
    return <>{children ?? id}</>;
  }
  return (
    <Popover
      title={entry.term}
      placement="bottom"
      content={(close) => (
        <div className={styles.body}>
          <p>{entry.definition}</p>
          {entry.aka && entry.aka.length > 0 && (
            <p className={styles.aka}>
              <span>También: </span>
              {entry.aka.join(', ')}
            </p>
          )}
          <Link to={`aprender/glosario/${entry.id}`} className={styles.more} onClick={close}>
            Ver en el glosario <Icon name="ArrowRight" size="xs" />
          </Link>
        </div>
      )}
    >
      <button type="button" className={cx(styles.term, className)} aria-label={undefined}>
        {children ?? entry.term}
      </button>
    </Popover>
  );
}
