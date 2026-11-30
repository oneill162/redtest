import type { ToolProps } from '../registry';
import type { PracticeKind } from './logic';
import { PracticeTrainer } from './PracticeTrainer';

const KINDS: readonly PracticeKind[] = ['perm-octal-to-symbolic','perm-symbolic-to-octal','perm-who-can','perm-umask'];

export default function PracticePermisos({ query }: ToolProps) {
  return <PracticeTrainer id="practica-permisos" query={query} kinds={KINDS} intro="Practica octal, simbólico, quién puede qué y umask. Una ronda son 5 preguntas." />;
}
