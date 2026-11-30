import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../internal/cx';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import { Icon, type IconName } from '../domain/Icon';
import styles from './StepList.module.css';

export type StepState = 'done' | 'current' | 'todo' | 'failed';

export interface Step {
  id: string;
  title: ReactNode;
  state: StepState;
  /** Extra content under the title: explanation, hint, validation message, a button… */
  detail?: ReactNode;
}

const STATE_LABEL: Record<StepState, string> = {
  done: 'Completado',
  current: 'En curso',
  todo: 'Pendiente',
  failed: 'Falló',
};

const STATE_ICON: Partial<Record<StepState, IconName>> = {
  done: 'Check',
  failed: 'X',
};

function Marker({ state, index }: { state: StepState; index: number }) {
  const icon = STATE_ICON[state];
  return (
    <span className={cx(styles.marker, styles[state])} aria-hidden="true">
      {icon ? <Icon name={icon} size="sm" strokeWidth={3} /> : index + 1}
    </span>
  );
}

export interface StepListProps extends Omit<HTMLAttributes<HTMLOListElement>, 'onSelect'> {
  steps: ReadonlyArray<Step>;
  /** Makes the step headers buttons (jump to a step, expand its detail). */
  onStepSelect?: (id: string) => void;
  /** Show the detail of every step, or only of the current/failed ones (default). */
  showDetail?: 'active' | 'all';
}

/**
 * Vertical ordered list of steps for guided labs and procedures. Each step shows its number or a
 * state icon plus a hidden state word, so progress never depends on colour.
 */
export function StepList({ steps, onStepSelect, showDetail = 'active', className, ...rest }: StepListProps) {
  return (
    <ol className={cx(styles.list, className)} {...rest}>
      {steps.map((step, index) => {
        const open = step.detail !== undefined && (showDetail === 'all' || step.state === 'current' || step.state === 'failed');
        const header = (
          <>
            <span className={styles.title}>{step.title}</span>
            <VisuallyHidden> — {STATE_LABEL[step.state]}</VisuallyHidden>
          </>
        );
        return (
          <li key={step.id} className={cx(styles.step, styles[`step-${step.state}`])} aria-current={step.state === 'current' ? 'step' : undefined}>
            <div className={styles.rail}>
              <Marker state={step.state} index={index} />
              {index < steps.length - 1 && <span className={styles.line} />}
            </div>
            <div className={styles.content}>
              {onStepSelect ? (
                <button type="button" className={cx(styles.header, styles.headerButton)} onClick={() => onStepSelect(step.id)}>
                  {header}
                </button>
              ) : (
                <div className={styles.header}>{header}</div>
              )}
              {open && <div className={styles.detail}>{step.detail}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export interface StepperProps extends HTMLAttributes<HTMLOListElement> {
  steps: ReadonlyArray<Pick<Step, 'id' | 'title' | 'state'>>;
  /** Hide the titles and keep only the markers (very narrow spaces). The current title is still shown. */
  compact?: boolean;
}

/**
 * Horizontal progress of a short sequence (wizard, assembly phases). Scrolls sideways on phones.
 * For steps with explanations use <StepList>.
 */
export function Stepper({ steps, compact = false, className, ...rest }: StepperProps) {
  const currentIndex = steps.findIndex((step) => step.state === 'current');
  return (
    <ol className={cx(styles.stepper, compact && styles.compact, className)} {...rest}>
      {steps.map((step, index) => (
        <li
          key={step.id}
          className={cx(styles.stepperItem, styles[`step-${step.state}`])}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <Marker state={step.state} index={index} />
          <span className={cx(styles.stepperTitle, compact && index !== currentIndex && styles.srOnly)}>
            {step.title}
            <VisuallyHidden> — {STATE_LABEL[step.state]}</VisuallyHidden>
          </span>
          {index < steps.length - 1 && <span className={styles.connector} aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}
