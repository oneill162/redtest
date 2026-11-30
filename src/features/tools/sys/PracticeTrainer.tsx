import { useMemo, useState } from 'react';
import { Button, Callout, Card, Field, SegmentedControl, Stack, TextInput } from '@/ui';
import { useProgress } from '@/lib/progress';
import { useToolQuery } from '../shared';
import { checkAnswer, generateQuiz, type PracticeCheck, type PracticeKind, type PracticeQuestion } from './logic';
import { Steps, num } from './common';
import styles from './sys.module.css';

const ROUND = 5;

interface Props {
  /** Tool id, used for the progress record. */
  id: string;
  query: Record<string, string>;
  kinds: readonly PracticeKind[];
  intro: string;
}

function newSeed(): string {
  return String(Math.floor(Math.random() * 1_000_000));
}

export function PracticeTrainer({ id, query, kinds, intro }: Props) {
  const [q, set] = useToolQuery(query, { seed: '', d: '2' });
  const [seed] = useState(() => q.seed || newSeed());
  const [round, setRound] = useState(0);
  const difficulty = (q.d === '1' || q.d === '3' ? Number(q.d) : 2) as 1 | 2 | 3;
  const roundSeed = round === 0 ? seed : `${seed}-${round}`;
  const quiz = useMemo<PracticeQuestion[]>(() => generateQuiz({ seed: roundSeed, count: ROUND, kinds, difficulty }), [roundSeed, kinds, difficulty]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [checked, setChecked] = useState<PracticeCheck | null>(null);
  const [results, setResults] = useState<boolean[]>([]);
  const [hint, setHint] = useState(false);
  const [done, setDone] = useState(false);
  const complete = useProgress((s) => s.complete);

  const question = quiz[index]!;
  const score = results.filter(Boolean).length;

  const reset = (nextRound: number, nextDifficulty?: string) => {
    setRound(nextRound); setIndex(0); setAnswer(''); setChecked(null); setResults([]); setHint(false); setDone(false);
    if (nextDifficulty) set({ d: nextDifficulty });
  };
  const submit = (value: string) => {
    if (checked) return;
    const r = checkAnswer(question, value);
    if (value.trim() === '') { setChecked(null); return; }
    setChecked(r);
    setAnswer(value);
    setResults((prev) => [...prev, r.correct]);
  };
  const next = () => {
    if (index + 1 >= quiz.length) {
      setDone(true);
      complete('practice', id, { score: (results.filter(Boolean).length) / quiz.length });
      return;
    }
    setIndex(index + 1); setAnswer(''); setChecked(null); setHint(false);
  };

  if (done) {
    return (
      <Card padding="md" title="Ronda terminada">
        <Stack gap={3}>
          <p className={styles.big}>{score} / {quiz.length}</p>
          <p className={styles.muted}>{score === quiz.length ? '¡Perfecto! Sube la dificultad para un reto mayor.' : score >= 3 ? 'Buen resultado. Repasa los pasos de las que fallaste y vuelve a intentarlo.' : 'Sigue practicando: lee cada solución paso a paso, el método importa más que el resultado.'}</p>
          <div className={styles.dots} aria-label="Resultados">{results.map((ok, i) => <span key={i} className={`${styles.qdot} ${ok ? styles.ok : styles.no}`} title={ok ? 'Acertada' : 'Fallada'} />)}</div>
          <div className={styles.chips}>
            <Button variant="primary" onClick={() => reset(round + 1)}>Otra ronda</Button>
            {difficulty < 3 && <Button variant="secondary" onClick={() => reset(round + 1, String(difficulty + 1))}>Subir dificultad</Button>}
          </div>
        </Stack>
      </Card>
    );
  }

  const isChoice = question.format === 'choice';
  const mode = question.format === 'number' ? 'decimal' : question.kind === 'perm-symbolic-to-octal' || question.kind === 'perm-umask' ? 'numeric' : 'text';

  return (
    <Stack gap={4}>
      <p className={styles.muted}>{intro}</p>
      <div className={styles.quizHead}>
        <div className={styles.dots} role="img" aria-label={`Pregunta ${index + 1} de ${quiz.length}, ${score} correctas`}>
          {quiz.map((_, i) => <span key={i} className={`${styles.qdot} ${i === index ? styles.cur : ''} ${i < results.length ? (results[i] ? styles.ok : styles.no) : ''}`} />)}
        </div>
        <SegmentedControl aria-label="Dificultad" size="sm" value={String(difficulty)} onValueChange={(v) => reset(round + 1, v)} options={[{ value: '1', label: 'Fácil' }, { value: '2', label: 'Media' }, { value: '3', label: 'Difícil' }]} />
      </div>
      <Card padding="md" title={`Pregunta ${index + 1} de ${quiz.length}`}>
        <Stack gap={3}>
          <p className={styles.prompt}>{question.prompt}</p>
          {isChoice ? (
            <div className={styles.choices} role="group" aria-label="Opciones">
              {question.choices!.map((c) => {
                const cls = checked ? (c.id === question.expectedChoiceId ? styles.right : c.id === answer ? styles.wrong : '') : '';
                return <button key={c.id} type="button" className={`${styles.choice} ${cls}`} disabled={checked !== null} onClick={() => submit(c.id)}>{c.label}</button>;
              })}
            </div>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); submit(answer); }}>
              <Stack gap={3}>
                <Field label="Tu respuesta" hint={question.unit ? `En ${question.unit}` : undefined}>
                  <TextInput mono inputMode={mode} value={answer} disabled={checked !== null} onValueChange={setAnswer} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" />
                </Field>
                {!checked && <div className={styles.chips}><Button type="submit" variant="primary" disabled={answer.trim() === '' || (question.format === 'number' && num(answer) === null)}>Comprobar</Button></div>}
              </Stack>
            </form>
          )}
          {!checked && (
            <div>
              <Button size="sm" variant="ghost" icon="Lightbulb" onClick={() => setHint(!hint)}>{hint ? 'Ocultar pista' : 'Pista'}</Button>
              {hint && <p className={styles.muted}>{question.hint}</p>}
            </div>
          )}
          {checked && (
            <>
              <div className={`${styles.verdict} ${checked.correct ? styles.good : styles.bad}`} role="status"><strong>{checked.correct ? '¡Correcto!' : 'Todavía no'}</strong><span>{checked.feedback}</span></div>
              <p className={styles.muted}>{checked.explanation}</p>
              <Steps steps={checked.solution} title="Solución paso a paso" />
              <div className={styles.chips}><Button variant="primary" onClick={next}>{index + 1 >= quiz.length ? 'Ver resultado' : 'Siguiente'}</Button></div>
            </>
          )}
        </Stack>
      </Card>
      {!checked && <Callout tone="info">Acertar no es lo único que cuenta: después de cada respuesta verás la solución trabajada.</Callout>}
    </Stack>
  );
}
