/**
 * "What if these disks fail?" for the RAID tool. Works on the per-disk layout returned by `calculateRaid`.
 * Model: every member disk belongs to a redundancy group (the whole array for RAID 1/5/6, a mirror pair for
 * RAID 10, a span for RAID 50/60) that tolerates a fixed number of failures; one group beyond its limit loses the array.
 */
import type { RaidDiskLayout, RaidLevel } from './raid';

export type SurvivalStatus = 'optimal' | 'degraded' | 'lost' | 'partial';

export interface RaidSurvival {
  status: SurvivalStatus;
  /** Array disks (not spares) currently failed. */
  failedArrayDisks: number;
  /** Extra failures the array is guaranteed to survive from this state (worst case). Null when lost. */
  remainingWorstCase: number | null;
  /** True when a healthy hot spare would start the rebuild by itself. */
  spareTakesOver: boolean;
  /** Spanish summary. */
  text: string;
}

interface Group {
  members: number[];
  tolerance: number;
}

function groupsOf(level: RaidLevel, array: RaidDiskLayout[]): Group[] {
  if (level === '0' || level === 'JBOD') return array.map((d) => ({ members: [d.index], tolerance: 0 }));
  if (level === '1') return [{ members: array.map((d) => d.index), tolerance: array.length - 1 }];
  if (level === '5') return [{ members: array.map((d) => d.index), tolerance: 1 }];
  if (level === '6') return [{ members: array.map((d) => d.index), tolerance: 2 }];
  const byGroup = new Map<number, number[]>();
  for (const d of array) {
    const g = d.group ?? 0;
    byGroup.set(g, [...(byGroup.get(g) ?? []), d.index]);
  }
  const tol = (members: number[]) => (level === '10' ? members.length - 1 : level === '50' ? 1 : 2);
  return [...byGroup.values()].map((members) => ({ members, tolerance: tol(members) }));
}

export function raidSurvival(level: RaidLevel, layout: readonly RaidDiskLayout[], failed: ReadonlySet<number>): RaidSurvival {
  const array = layout.filter((d) => d.role !== 'spare');
  const spares = layout.filter((d) => d.role === 'spare');
  const failedArray = array.filter((d) => failed.has(d.index));
  const sparesAlive = spares.filter((d) => !failed.has(d.index)).length;
  const failedSpares = spares.length - sparesAlive;
  const base = { failedArrayDisks: failedArray.length };
  if (failedArray.length === 0) {
    const text = failedSpares > 0 ? 'El array sigue óptimo: solo falló un hot spare, que no guarda datos. Pero ya no tienes repuesto automático.' : 'El array está óptimo: todos los disks funcionan.';
    return { ...base, status: 'optimal', remainingWorstCase: null, spareTakesOver: false, text };
  }
  if (level === 'JBOD') {
    return { ...base, status: 'partial', remainingWorstCase: null, spareTakesOver: false, text: 'JBOD no tiene redundancia: pierdes los datos de ese disk (y los archivos que estaban en él), pero los demás disks siguen sirviendo los suyos.' };
  }
  const groups = groupsOf(level, array);
  let remaining = Infinity;
  let lost = false;
  for (const g of groups) {
    const f = g.members.filter((i) => failed.has(i)).length;
    if (f > g.tolerance) lost = true;
    remaining = Math.min(remaining, g.tolerance - f);
  }
  if (lost) {
    const why = level === '0' ? 'RAID 0 no tiene redundancia: cualquier disk que falle destruye el volumen.' : level === '10' ? 'Fallaron los dos disks de una misma pareja mirror: esa pareja ya no tiene copia y el stripe completo queda incompleto.' : level === '50' || level === '60' ? 'Un span perdió más disks de los que tolera; sin ese span el RAID 0 superior queda incompleto.' : `Fallaron más disks de los que ${level === '1' ? 'RAID 1' : `RAID ${level}`} tolera.`;
    return { ...base, status: 'lost', remainingWorstCase: null, spareTakesOver: false, text: `Datos perdidos. ${why} Hay que restaurar desde backup.` };
  }
  const spareTakesOver = sparesAlive > 0;
  const margin = remaining === 0 ? 'No tolera ninguna falla más en el peor caso: reemplaza el disk ya.' : `Aún tolera ${remaining} falla${remaining === 1 ? '' : 's'} más en el peor caso.`;
  const sp = spareTakesOver ? ' El hot spare entra en acción y empieza el rebuild automáticamente.' : ' No hay hot spare: hay que cambiar el disk a mano (hot-swap) para iniciar el rebuild.';
  return { ...base, status: 'degraded', remainingWorstCase: remaining, spareTakesOver, text: `Array degradado pero con datos íntegros. ${margin}${sp}` };
}
