import { useMemo, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../internal/cx';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import { Icon } from '../domain/Icon';
import { useElementSize } from '../hooks/useElementSize';
import { nextSort, sortRows, type SortState, type SortValue } from './tableSort';
import styles from './DataTable.module.css';

export interface DataTableColumn<Row> {
  /** Column id; when `cell`/`sortValue` are omitted the row property with this name is used. */
  id: string;
  header: ReactNode;
  /** Plain-text label for the stacked layout and the sort menu when `header` is not a string. */
  label?: string;
  cell?: (row: Row, index: number) => ReactNode;
  align?: 'start' | 'center' | 'end';
  /** Monospace cells (addresses, interface names). */
  mono?: boolean;
  sortable?: boolean;
  /** Value used for sorting (default: the row property named like the column id). */
  sortValue?: (row: Row) => SortValue;
  /** CSS width of the column in table layout ("8rem", "30%"). */
  width?: string;
  /** Stacked layout: 'title' = heading of the card, 'hidden' = omitted on phones. */
  stacked?: 'title' | 'hidden';
}

export interface DataTableProps<Row> extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  columns: ReadonlyArray<DataTableColumn<Row>>;
  rows: ReadonlyArray<Row>;
  rowKey: (row: Row, index: number) => string;
  /** Accessible name of the table ("Tabla de interfaces de SW1"). */
  caption: string;
  /** Show the caption above the table (otherwise it is only read by screen readers). */
  showCaption?: boolean;
  /** Controlled sort (optional); without it the table sorts itself. */
  sort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  defaultSort?: SortState | null;
  /** Makes rows activatable (tap, Enter). */
  onRowClick?: (row: Row) => void;
  /** Highlights a row. */
  selectedKey?: string | null;
  /** Shown instead of the body when there are no rows. */
  empty?: ReactNode;
  dense?: boolean;
  /** 'auto' (default): cards when the table's container is narrower than 520px. */
  layout?: 'auto' | 'table' | 'stacked';
}

const STACK_BELOW = 520;

function defaultValue<Row>(row: Row, id: string): unknown {
  return (row as Record<string, unknown>)[id];
}

/**
 * Simple data table. In narrow containers (phones, side panels) each row turns into a card with
 * "label: value" lines, so there is never horizontal scrolling. Columns can be sortable.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  caption,
  showCaption = false,
  sort,
  onSortChange,
  defaultSort = null,
  onRowClick,
  selectedKey,
  empty,
  dense = false,
  layout = 'auto',
  className,
  ...rest
}: DataTableProps<Row>) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const stacked = layout === 'stacked' || (layout === 'auto' && size.width > 0 && size.width < STACK_BELOW);

  const [internalSort, setInternalSort] = useState<SortState | null>(defaultSort);
  const activeSort = sort === undefined ? internalSort : sort;
  const setSort = (next: SortState | null) => {
    if (sort === undefined) setInternalSort(next);
    onSortChange?.(next);
  };

  const sorted = useMemo(() => {
    if (!activeSort) return rows;
    const column = columns.find((item) => item.id === activeSort.column);
    if (!column) return rows;
    const getValue = column.sortValue ?? ((row: Row) => defaultValue(row, column.id) as SortValue);
    return sortRows(rows, getValue, activeSort.direction);
  }, [rows, columns, activeSort]);

  const labelOf = (column: DataTableColumn<Row>) => column.label ?? (typeof column.header === 'string' ? column.header : column.id);
  const renderCell = (column: DataTableColumn<Row>, row: Row, index: number): ReactNode =>
    column.cell ? column.cell(row, index) : (defaultValue(row, column.id) as ReactNode);
  const sortable = columns.filter((column) => column.sortable);

  const rowProps = (row: Row, key: string) =>
    onRowClick
      ? {
          tabIndex: 0,
          onClick: () => onRowClick(row),
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onRowClick(row);
            }
          },
          'aria-selected': selectedKey === undefined ? undefined : selectedKey === key,
        }
      : {};

  return (
    <div ref={ref} className={cx(styles.wrap, stacked && styles.stacked, dense && styles.dense, className)} {...rest}>
      {showCaption && (
        <div className={styles.caption} aria-hidden="true">
          {caption}
        </div>
      )}

      {stacked && sortable.length > 0 && rows.length > 1 && (
        <div className={styles.sortBar}>
          <label className={styles.sortLabel}>
            <span>Ordenar por</span>
            <select
              className={styles.sortSelect}
              value={activeSort?.column ?? ''}
              onChange={(event) => setSort(event.target.value ? { column: event.target.value, direction: activeSort?.direction ?? 'asc' } : null)}
            >
              <option value="">Sin ordenar</option>
              {sortable.map((column) => (
                <option key={column.id} value={column.id}>
                  {labelOf(column)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={styles.sortDirection}
            disabled={!activeSort}
            onClick={() => activeSort && setSort({ column: activeSort.column, direction: activeSort.direction === 'asc' ? 'desc' : 'asc' })}
            aria-label={activeSort?.direction === 'desc' ? 'Orden descendente. Cambiar a ascendente' : 'Orden ascendente. Cambiar a descendente'}
          >
            <Icon name={activeSort?.direction === 'desc' ? 'ArrowDown' : 'ArrowUp'} size="sm" />
          </button>
        </div>
      )}

      {/* Explicit roles keep table semantics when CSS turns rows into blocks for the stacked layout. */}
      <table role="table" className={styles.table}>
        <caption className={styles.srCaption}>{caption}</caption>
        <thead role="rowgroup" className={styles.head}>
          <tr role="row">
            {columns.map((column) => {
              const isSorted = activeSort?.column === column.id;
              const ariaSort = isSorted ? (activeSort.direction === 'asc' ? 'ascending' : 'descending') : column.sortable ? 'none' : undefined;
              return (
                <th
                  key={column.id}
                  role="columnheader"
                  scope="col"
                  aria-sort={ariaSort}
                  className={cx(styles.th, styles[`align-${column.align ?? 'start'}`])}
                  style={column.width ? { width: column.width } : undefined}
                >
                  {column.sortable ? (
                    <button type="button" className={styles.sortButton} onClick={() => setSort(nextSort(activeSort, column.id))}>
                      <span>{column.header}</span>
                      <Icon
                        name={isSorted ? (activeSort.direction === 'asc' ? 'ArrowUp' : 'ArrowDown') : 'ChevronsUpDown'}
                        size="xs"
                        className={cx(styles.sortIcon, isSorted && styles.sortIconActive)}
                      />
                      <VisuallyHidden>{isSorted ? '' : ' — ordenar'}</VisuallyHidden>
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {sorted.map((row, index) => {
            const key = rowKey(row, index);
            return (
              <tr
                key={key}
                role="row"
                className={cx(styles.row, onRowClick && styles.clickable, selectedKey === key && styles.selected)}
                {...rowProps(row, key)}
              >
                {columns.map((column) => (
                  <td
                    key={column.id}
                    role="cell"
                    data-label={labelOf(column)}
                    className={cx(
                      styles.td,
                      styles[`align-${column.align ?? 'start'}`],
                      column.mono && styles.mono,
                      column.stacked === 'title' && styles.cardTitle,
                      column.stacked === 'hidden' && styles.cardHidden,
                    )}
                  >
                    <span className={styles.cellValue}>{renderCell(column, row, index)}</span>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>

      {rows.length === 0 && <div className={styles.empty}>{empty ?? 'No hay datos para mostrar.'}</div>}
    </div>
  );
}
