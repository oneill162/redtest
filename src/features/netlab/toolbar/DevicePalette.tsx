import { useMemo } from 'react';
import { Sheet } from '@/ui';
import type { DeviceModel } from '@/sim/types';
import { DeviceIcon } from '../canvas/DeviceIcon';
import { useNetLab, useUi } from '../state/context';
import { KIND_LABEL, speedText, visualKind, type VisualKind } from '../state/selectors';
import styles from './Toolbar.module.css';

const GROUP_ORDER: VisualKind[] = ['router', 'switch', 'l3switch', 'pc', 'server'];
const GROUP_TITLE: Record<VisualKind, string> = {
  router: 'Routers',
  switch: 'Switches',
  l3switch: 'Switches de capa 3',
  pc: 'Equipos de usuario',
  server: 'Servidores',
};

/** "24× 100 Mb/s cobre · 2× 1 Gb/s cobre · console" */
export function portSummary(model: DeviceModel): string {
  const groups = new Map<string, number>();
  for (const port of model.ports) {
    const key = port.media === 'console' ? 'console' : `${speedText(port.speedMbps)} ${port.media === 'fiber' ? 'fibra' : 'cobre'}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups.entries()].map(([key, count]) => (key === 'console' ? 'console' : `${count}× ${key}`)).join(' · ');
}

/** Sheet that lists the device models of the simulator catalog. Choosing one arms the "place" flow. */
export function DevicePalette() {
  const { sim, store } = useNetLab();
  const open = useUi((s) => s.paletteOpen);
  const groups = useMemo(() => {
    const models = sim.listModels();
    return GROUP_ORDER.map((kind) => ({ kind, models: models.filter((m) => visualKind(m.kind, m.layer3) === kind) })).filter((g) => g.models.length > 0);
  }, [sim]);

  return (
    <Sheet
      open={open}
      onClose={() => store.getState().setPaletteOpen(false)}
      title="Añadir equipo"
      description="Elige un modelo y después toca el lienzo donde lo quieres."
      snapPoints={[0.6, 0.92]}
    >
      <div className={styles.list} data-testid="device-palette">
        {groups.map((group) => (
          <div key={group.kind} className={styles.list}>
            <div className={styles.groupTitle}>{GROUP_TITLE[group.kind]}</div>
            {group.models.map((model) => (
              <button key={model.id} type="button" className={styles.item} data-model={model.id} onClick={() => store.getState().setPendingModel(model.id)}>
                <svg className={styles.modelIcon} viewBox="-34 -28 68 56" aria-hidden="true" focusable="false">
                  <DeviceIcon kind={group.kind} />
                </svg>
                <span className={styles.itemBody}>
                  <span className={styles.itemTitle}>
                    {model.label} <span className={styles.itemText}>· {KIND_LABEL[group.kind]}</span>
                  </span>
                  <span className={styles.itemText}>{model.description}</span>
                  <span className={styles.itemMeta}>{portSummary(model)}</span>
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </Sheet>
  );
}
