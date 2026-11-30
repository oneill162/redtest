import { useMemo, useState } from 'react';
import { Badge, Button, Callout, Card, Stack } from '@/ui';
import { useProgress } from '@/lib/progress';
import { checkFlashcard, type Flashcard } from './logic';
import styles from './net.module.css';

export interface FlashQuizProps {
  /** Progress id recorded with `useProgress.complete('practice', id, { score })`. */
  progressId: string;
  title: string;
  make: (seed: number) => Flashcard[];
}

/** Multiple-choice round: 10 cards, score, explanation after each answer, progress recorded at the end. */
export function FlashQuiz({ progressId, title, make }: FlashQuizProps) {
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e6));
  const cards = useMemo(() => make(seed), [make, seed]);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);

  const card = cards[index];
  const check = card && picked !== null ? checkFlashcard(card, picked) : null;

  const answer = (choice: string) => {
    if (picked !== null || !card) return;
    setPicked(choice);
    if (checkFlashcard(card, choice).correct) setScore((s) => s + 1);
  };
  const next = () => {
    if (index + 1 >= cards.length) {
      useProgress.getState().complete('practice', progressId, { score: cards.length ? score / cards.length : 0 });
      setDone(true);
    } else {
      setIndex(index + 1);
      setPicked(null);
    }
  };
  const restart = () => {
    setSeed(Math.floor(Math.random() * 1e6));
    setIndex(0);
    setPicked(null);
    setScore(0);
    setDone(false);
  };

  if (done || !card) {
    return (
      <Card padding="md" title={`${title}: ronda terminada`}>
        <Stack gap={3}>
          <p className={styles.bigNumber}>{score} / {cards.length}</p>
          <p className={styles.muted}>{score === cards.length ? 'Perfecto.' : score >= cards.length * 0.7 ? 'Bien, repasa los fallos y repite.' : 'Sigue practicando: cada ronda trae preguntas distintas.'}</p>
          <Button variant="primary" icon="RotateCcw" onClick={restart}>Otra ronda</Button>
        </Stack>
      </Card>
    );
  }

  return (
    <Card padding="md">
      <Stack gap={3}>
        <div className={styles.quizHead}>
          <Badge>{title}</Badge>
          <span className={styles.muted}>Pregunta {index + 1} de {cards.length} · Aciertos: {score}</span>
        </div>
        <p className={styles.prompt}>{card.prompt}</p>
        <div className={styles.choices}>
          {card.choices.map((c) => {
            const isAnswer = check !== null && checkFlashcard(card, c).correct;
            const cls = [styles.choice, check ? (isAnswer ? styles.right : c === picked ? styles.wrong : '') : ''].join(' ');
            return (
              <button key={c} type="button" className={cls} disabled={picked !== null} onClick={() => answer(c)}>
                {c}
                {check && isAnswer ? ' ✓' : ''}
                {check && !isAnswer && c === picked ? ' ✗' : ''}
              </button>
            );
          })}
        </div>
        {check && (
          <>
            <Callout tone={check.correct ? 'success' : 'danger'} title={check.correct ? 'Correcto' : `Respuesta correcta: ${check.expected}`}>{check.explanation}</Callout>
            <Button variant="primary" iconRight="ArrowRight" onClick={next}>{index + 1 >= cards.length ? 'Ver resultado' : 'Siguiente'}</Button>
          </>
        )}
      </Stack>
    </Card>
  );
}
