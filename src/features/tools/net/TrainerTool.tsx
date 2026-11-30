import { useMemo, useState } from 'react';
import { Badge, Button, Callout, Card, Field, ProgressBar, SegmentedControl, Select, Stack, TextInput } from '@/ui';
import { useCoarsePointer } from '@/ui/hooks';
import { useProgress } from '@/lib/progress';
import type { ToolProps } from '../registry';
import { NumPad, SolutionSteps, useToolQuery } from '../shared';
import { QUESTION_KINDS, QUESTION_KIND_LABELS, checkAnswer, generateQuiz, type AnswerCheck, type Difficulty, type QuestionKind } from './logic';
import styles from './net.module.css';

const ROUND = 10;
const DEFAULTS = { d: 'easy', k: 'mixed' };
const DIFF_LABEL: Record<Difficulty, string> = { easy: 'Fácil', medium: 'Medio', hard: 'Difícil' };

export default function TrainerTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const difficulty = (['easy', 'medium', 'hard'].includes(q.d) ? q.d : 'easy') as Difficulty;
  const kind = (QUESTION_KINDS as readonly string[]).includes(q.k) ? (q.k as QuestionKind) : null;
  const coarse = useCoarsePointer();

  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e6));
  const [index, setIndex] = useState(0);
  const [text, setText] = useState('');
  const [result, setResult] = useState<AnswerCheck | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [correct, setCorrect] = useState(0);
  const [streak, setStreak] = useState(0);
  const [best, setBest] = useState(0);
  const [padOn, setPadOn] = useState<boolean | null>(null);
  const [finished, setFinished] = useState(false);

  const quiz = useMemo(() => generateQuiz({ seed, count: ROUND, difficulty, kinds: kind ? [kind] : undefined }), [seed, difficulty, kind]);
  const question = quiz[index];
  const usePad = padOn ?? coarse;
  const isYesNo = question?.answerType === 'yes-no';

  const reset = () => {
    setSeed(Math.floor(Math.random() * 1e6));
    setIndex(0); setText(''); setResult(null); setShowHint(false); setCorrect(0); setStreak(0); setBest(0); setFinished(false);
  };
  const configure = (patch: Partial<typeof DEFAULTS>) => { set(patch); setTimeout(reset, 0); };

  const submit = (value = text) => {
    if (!question || result) return;
    const r = checkAnswer(question, value);
    setResult(r);
    if (r.malformed) return;
    if (r.correct) {
      setCorrect((c) => c + 1);
      setStreak((s) => { const n = s + 1; setBest((b) => Math.max(b, n)); return n; });
    } else setStreak(0);
  };
  const next = () => {
    if (index + 1 >= quiz.length) {
      useProgress.getState().complete('practice', 'subnetting-trainer', { score: correct / quiz.length });
      setFinished(true);
      return;
    }
    setIndex(index + 1); setText(''); setResult(null); setShowHint(false);
  };

  return (
    <div className={styles.cols}>
      <Card padding="md" title="Configuración">
        <Stack gap={3}>
          <SegmentedControl aria-label="Dificultad" fullWidth value={difficulty} onValueChange={(v) => configure({ d: v })} options={(Object.keys(DIFF_LABEL) as Difficulty[]).map((d) => ({ value: d, label: DIFF_LABEL[d] }))} />
          <Field label="Tipo de pregunta">
            <Select value={q.k} onValueChange={(v) => configure({ k: v })} options={[{ value: 'mixed', label: 'Mezcladas' }, ...QUESTION_KINDS.map((k) => ({ value: k, label: QUESTION_KIND_LABELS[k] }))]} />
          </Field>
          <Field label="Teclado numérico en pantalla">
            <SegmentedControl aria-label="Teclado" fullWidth value={usePad ? 'on' : 'off'} onValueChange={(v) => setPadOn(v === 'on')} options={[{ value: 'on', label: 'Sí' }, { value: 'off', label: 'Del dispositivo' }]} />
          </Field>
          <p className={styles.muted}>Rondas de {ROUND} preguntas. Tu mejor racha de esta ronda: {best}.</p>
        </Stack>
      </Card>
      <div className={styles.results}>
        {finished || !question ? (
          <Card padding="md" title="Ronda terminada">
            <Stack gap={3}>
              <p className={styles.bigNumber}>{correct} / {quiz.length}</p>
              <p className={styles.muted}>Mejor racha: {best}. {correct === quiz.length ? 'Perfecto.' : correct >= 7 ? 'Muy bien, sube la dificultad cuando te sientas cómodo.' : 'Repasa las soluciones paso a paso y repite.'}</p>
              <Button variant="primary" icon="RotateCcw" onClick={reset}>Otra ronda</Button>
            </Stack>
          </Card>
        ) : (
          <Card padding="md">
            <Stack gap={3}>
              <ProgressBar value={index + (result ? 1 : 0)} max={quiz.length} label={`Pregunta ${index + 1} de ${quiz.length}`} showValue={false} />
              <div className={styles.quizHead}>
                <Badge>{QUESTION_KIND_LABELS[question.kind]}</Badge>
                <span className={styles.muted}>Aciertos {correct} · Racha {streak}</span>
              </div>
              <p className={styles.prompt}>{question.prompt}</p>
              {isYesNo ? (
                <div className={styles.actionsRow}>
                  <Button variant="secondary" disabled={!!result} onClick={() => { setText('Sí'); submit('Sí'); }}>Sí</Button>
                  <Button variant="secondary" disabled={!!result} onClick={() => { setText('No'); submit('No'); }}>No</Button>
                </div>
              ) : (
                <>
                  <Field label="Tu respuesta" hint={question.inputHint}>
                    <TextInput
                      value={text}
                      onValueChange={setText}
                      mono
                      readOnly={usePad}
                      inputMode={usePad ? 'none' : 'decimal'}
                      spellCheck={false}
                      autoComplete="off"
                      disabled={!!result}
                      onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                    />
                  </Field>
                  {usePad && !result && <NumPad value={text} onChange={setText} keys={['.', '/', '-']} onSubmit={() => submit()} disabled={!!result} />}
                  {!usePad && !result && <Button variant="primary" onClick={() => submit()} disabled={!text.trim()}>Comprobar</Button>}
                </>
              )}
              {!result && (
                <Button variant="ghost" icon="Lightbulb" onClick={() => setShowHint(true)}>Pista</Button>
              )}
              {showHint && !result && <Callout tone="tip">{question.hint}</Callout>}
              {result && (
                <>
                  <Callout tone={result.malformed ? 'warning' : result.correct ? 'success' : 'danger'} title={result.malformed ? 'No entendí el formato (no cuenta como fallo)' : result.correct ? 'Correcto' : `Respuesta correcta: ${result.expected}`}>
                    {result.feedback}
                  </Callout>
                  {result.malformed ? (
                    <Button onClick={() => setResult(null)}>Corregir</Button>
                  ) : (
                    <>
                      <p className={styles.muted}>{question.explanation}</p>
                      <SolutionSteps title="Solución paso a paso" steps={question.steps} />
                      <Button variant="primary" iconRight="ArrowRight" onClick={next}>{index + 1 >= quiz.length ? 'Ver resultado' : 'Siguiente'}</Button>
                    </>
                  )}
                </>
              )}
            </Stack>
          </Card>
        )}
      </div>
    </div>
  );
}
