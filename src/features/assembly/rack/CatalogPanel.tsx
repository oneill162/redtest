/** Equipment catalog grouped by type. Tap an item, then tap a highlighted position in the rack. */
import { useMemo, useState } from 'react';
import { Badge, Callout, SearchInput, Stack } from '@/ui';
import { CATEGORY_LABELS, listEquipment, supportedVoltages, type EquipmentCategory, type EquipmentModel, type Site } from './logic';
import styles from './Rack.module.css';

export interface CatalogProps {
  site: Site;
  /** Remaining stock per item for exercises; `null` = unlimited. Only items in the map are listed. */
  stock: Map<string, number> | null;
  focusIds: string[];
  activeItemId: string | null;
  onPick: (itemId: string) => void;
}

function specLine(e: EquipmentModel): string {
  const parts = [e.rackUnits === 0 ? '0U' : `${e.rackUnits}U`, `${e.weightKg} kg`];
  if (e.power) parts.push(`${e.power.typicalW} W`);
  else if (e.ups) parts.push(`${e.ups.ratedVA} VA`);
  else if (e.battery) parts.push(`${e.battery.energyWh} Wh`);
  else if (e.pdu) parts.push(Object.entries(e.pdu.ratedAmps).map(([v, a]) => `${a} A @ ${v} V`).join(' / '));
  return parts.join(' · ');
}

function sitePlus(site: Site, e: EquipmentModel): string | null {
  if (e.pdu || e.ups) {
    const volts = supportedVoltages(e);
    if (volts && volts.length > 0 && !volts.includes(site.voltage)) return `No sirve a ${site.voltage} V`;
  }
  return null;
}

export function CatalogPanel({ site, stock, focusIds, activeItemId, onPick }: CatalogProps) {
  const [query, setQuery] = useState('');
  const items = useMemo(() => listEquipment().filter((e) => (stock ? stock.has(e.id) : true)), [stock]);
  const q = query.trim().toLowerCase();
  const filtered = q ? items.filter((e) => `${e.name} ${e.shortName} ${CATEGORY_LABELS[e.category]}`.toLowerCase().includes(q)) : items;
  const groups = (Object.keys(CATEGORY_LABELS) as EquipmentCategory[])
    .map((cat) => ({ cat, list: filtered.filter((e) => e.category === cat) }))
    .filter((g) => g.list.length > 0);
  const openAll = q !== '' || stock !== null || groups.length <= 3;

  return (
    <Stack gap={3}>
      {stock ? <Callout tone="info">Este ejercicio tiene inventario limitado: solo puedes usar lo que aparece aquí.</Callout> : null}
      <SearchInput value={query} onValueChange={setQuery} placeholder="Buscar equipo…" aria-label="Buscar equipo en el catálogo" />
      {groups.map(({ cat, list }) => (
        <details key={cat} className={styles.group} open={openAll || list.some((e) => focusIds.includes(e.id))}>
          <summary className={styles.groupTitle}>
            {CATEGORY_LABELS[cat]} <span className={styles.count}>{list.length}</span>
          </summary>
          <ul className={styles.catalogList}>
            {list.map((e) => {
              const left = stock?.get(e.id);
              const out = left !== undefined && left <= 0;
              const warn = sitePlus(site, e);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className={`${styles.catItem} ${activeItemId === e.id ? styles.catActive : ''} ${focusIds.includes(e.id) ? styles.catFocus : ''}`}
                    aria-pressed={activeItemId === e.id}
                    disabled={out}
                    onClick={() => onPick(e.id)}
                  >
                    <span className={styles.catName}>{e.name}</span>
                    <span className={styles.catSpec}>{specLine(e)}</span>
                    <span className={styles.catDesc}>{e.description}</span>
                    <span className={styles.catTags}>
                      {focusIds.includes(e.id) ? <Badge tone="success" icon="Lightbulb">Úsalo ahora</Badge> : null}
                      {left !== undefined ? <Badge tone={out ? 'danger' : 'neutral'}>{out ? 'Sin stock' : `Quedan ${left}`}</Badge> : null}
                      {warn ? <Badge tone="warning" icon="TriangleAlert">{warn}</Badge> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
      {groups.length === 0 ? <p className={styles.muted}>No hay equipos que coincidan con la búsqueda.</p> : null}
    </Stack>
  );
}
