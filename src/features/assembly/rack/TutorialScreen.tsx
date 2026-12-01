/** Guided mounting of a small wall rack, step by step, bottom up. */
import { useEffect, useMemo } from 'react';
import { Badge, Button, Callout, Icon, ProgressBar, Stack, confirm, useLocalState } from '@/ui';
import { useProgress } from '@/lib/progress';
import { TUTORIAL_SMALL_RACK, createRack, tutorialProgress, tutorialSolution } from './logic';
import { Bench, type BenchApi } from './Bench';
import { remainingStock, usePersistedRack } from './util';
import styles from './Rack.module.css';

export const TUTORIAL_PROGRESS_ID = 'rack-tutorial';

export function TutorialScreen() {
  const t = TUTORIAL_SMALL_RACK;
  const [state, setState] = usePersistedRack('rack:tutorial', () => createRack(t.rackId));
  const prog = useMemo(() => tutorialProgress(t, state), [t, state]);
  const [hintOpen, setHintOpen] = useLocalState<string>('rack:tutorial:hint', '');
  const stock = useMemo(() => remainingStock(t.inventory, state, null), [t, state]);
  const step = t.steps[prog.currentIndex];
  const done = prog.steps.filter((s) => s.done).length;

  useEffect(() => {
    if (prog.completed && !useProgress.getState().isDone('assembly', TUTORIAL_PROGRESS_ID)) {
      useProgress.getState().complete('assembly', TUTORIAL_PROGRESS_ID, { score: 1 });
    }
  }, [prog.completed]);

  const guide = {
    label: 'Guía',
    badge: `${done}/${t.steps.length}`,
    render: (_api: BenchApi) => (
      <Stack gap={4}>
        <ProgressBar value={done} max={t.steps.length} label="Pasos completados" showValue formatValue={(v, m) => `${v} de ${m}`} />
        {prog.completed ? (
          <Callout tone="success" title="Tutorial completado">
            {t.outro}
          </Callout>
        ) : step ? (
          <Callout tone="info" title={`Paso ${prog.currentIndex + 1}: ${step.title}`}>
            <p>{step.instruction}</p>
            <p className={styles.muted}>
              <strong>Por qué:</strong> {step.why}
            </p>
            <Button size="sm" variant="secondary" icon="Lightbulb" onClick={() => setHintOpen(hintOpen === step.id ? '' : step.id)}>
              {hintOpen === step.id ? 'Ocultar pista' : 'Necesito una pista'}
            </Button>
            {hintOpen === step.id ? <p className={styles.hint}>{step.hint}</p> : null}
          </Callout>
        ) : null}
        <ol className={styles.steps}>
          {t.steps.map((s, i) => {
            const st = prog.steps[i];
            const current = i === prog.currentIndex;
            return (
              <li key={s.id} className={`${styles.stepItem} ${current ? styles.stepCurrent : ''}`} aria-current={current ? 'step' : undefined}>
                <Icon name={st?.done ? 'CircleCheck' : current ? 'Play' : 'Circle'} size="sm" />
                <span>{s.title}</span>
                <span className={styles.srOnly}>{st?.done ? ' (hecho)' : current ? ' (actual)' : ''}</span>
              </li>
            );
          })}
        </ol>
        <Button
          size="sm"
          variant="ghost"
          icon="Eye"
          onClick={async () => {
            if (await confirm({ title: 'Ver el rack resuelto', message: 'Reemplaza lo que llevas por la solución de referencia del tutorial. Puedes reiniciar después.', confirmLabel: 'Ver solución' })) setState(tutorialSolution());
          }}
        >
          Ver rack resuelto
        </Button>
      </Stack>
    ),
  };

  return (
    <Bench
      title="Tutorial: rack de pared 12U"
      subtitle={<Badge tone={prog.completed ? 'success' : 'info'}>{prog.completed ? 'Completado' : `Paso ${Math.min(prog.currentIndex + 1, t.steps.length)}/${t.steps.length}`}</Badge>}
      site={t.site}
      state={state}
      onChange={setState}
      stock={stock}
      focusItemIds={step?.focusItemIds ?? []}
      guide={guide}
      menuItems={[{ id: 'reset', label: 'Reiniciar tutorial', icon: 'RotateCcw', danger: true }]}
      onMenu={async (id) => {
        if (id === 'reset' && (await confirm({ title: 'Reiniciar el tutorial', message: 'Se vacía el rack y vuelves al paso 1. Tu progreso ya registrado se conserva.', confirmLabel: 'Reiniciar', danger: true }))) setState(createRack(t.rackId));
      }}
    />
  );
}
