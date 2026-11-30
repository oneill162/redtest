/** Pure sorting helpers for <DataTable>. */

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  column: string;
  direction: SortDirection;
}

export type SortValue = string | number | boolean | null | undefined;

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

/** Compares two cell values: empty values last, numbers numerically, text in Spanish order ("eth2" < "eth10"). */
export function compareValues(a: SortValue, b: SortValue): number {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return collator.compare(String(a), String(b));
}

/** Returns a sorted copy (stable; empty values stay last in both directions). */
export function sortRows<Row>(rows: ReadonlyArray<Row>, getValue: (row: Row) => SortValue, direction: SortDirection): Row[] {
  const factor = direction === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: getValue(row) }))
    .sort((a, b) => {
      const emptyA = a.value === null || a.value === undefined || a.value === '';
      const emptyB = b.value === null || b.value === undefined || b.value === '';
      if (emptyA !== emptyB) return emptyA ? 1 : -1;
      return compareValues(a.value, b.value) * factor || a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** Next sort state when a column header is activated: asc → desc → unsorted. */
export function nextSort(current: SortState | null, column: string): SortState | null {
  if (!current || current.column !== column) return { column, direction: 'asc' };
  if (current.direction === 'asc') return { column, direction: 'desc' };
  return null;
}
