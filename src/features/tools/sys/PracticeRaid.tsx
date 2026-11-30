import type { ToolProps } from '../registry';
import type { PracticeKind } from './logic';
import { PracticeTrainer } from './PracticeTrainer';

const KINDS: readonly PracticeKind[] = ['raid-capacity'];

export default function PracticeRaid({ query }: ToolProps) {
  return <PracticeTrainer id="practica-raid" query={query} kinds={KINDS} intro="Calcula la capacidad útil y la tolerancia a fallas de arrays RAID. Una ronda son 5 preguntas." />;
}
