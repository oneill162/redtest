import { useState } from 'react';
import { Icon, useBreakpoint } from '@/ui';
import type { SolutionStep } from '../net/logic';
import styles from './shared.module.css';

/** "Como se calcula": worked steps from the logic layer, collapsed on phones. */
export function SolutionSteps({ steps, title = 'Cómo se calcula' }: { steps: ReadonlyArray<SolutionStep>; title?: string }) {
  const bp = useBreakpoint();
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? bp !== 'phone';
  if (steps.length === 0) return null;
  return (
    <section className={styles.steps}>
      <button type="button" className={styles.stepsToggle} aria-expanded={open} onClick={() => setUserOpen(!open)}>
        <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size="sm" />
        <span>{title}</span>
        <span className={styles.stepsCount}>{steps.length} pasos</span>
      </button>
      {open && (
        <ol className={styles.stepList}>
          {steps.map((s) => (
            <li key={s.id} className={styles.step}>
              <strong>{s.title}</strong>
              <p>{s.text}</p>
              {s.math && <pre className={styles.math}>{s.math}</pre>}
              {s.rows && s.rows.length > 0 && (
                <dl className={styles.stepRows}>
                  {s.rows.map((r, i) => (
                    <div key={i}>
                      <dt>{r.label}</dt>
                      <dd>
                        {r.value}
                        {r.note ? <small> {r.note}</small> : null}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {s.result && <p className={styles.stepResult}>{s.result}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
