import type { ToolProps } from '../registry';
import type { PracticeKind } from './logic';
import { PracticeTrainer } from './PracticeTrainer';

const KINDS: readonly PracticeKind[] = ['cron-read'];

export default function PracticeCron({ query }: ToolProps) {
  return <PracticeTrainer id="practica-cron" query={query} kinds={KINDS} intro="Lee expresiones cron y di cuándo se ejecutan. Una ronda son 5 preguntas." />;
}
