import type { ToolProps } from '../registry';
import type { PracticeKind } from './logic';
import { PracticeTrainer } from './PracticeTrainer';

const KINDS: readonly PracticeKind[] = ['unit-conversion'];

export default function PracticeUnidades({ query }: ToolProps) {
  return <PracticeTrainer id="practica-unidades" query={query} kinds={KINDS} intro="Convierte entre unidades decimales y binarias de almacenamiento. Una ronda son 5 preguntas." />;
}
