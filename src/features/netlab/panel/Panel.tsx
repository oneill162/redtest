/**
 * Side panel: tabs for the selected device (Resumen / Físico / CLI + extras), details of the selected cable,
 * and the host's global tabs. Rendered inside the Workspace docked panel (tablet / desktop) or inside the phone
 * bottom sheet; `placement` only changes how the surrounding padding is undone.
 */
import { useId, useMemo } from 'react';
import { EmptyState, TabPanel, Tabs, type TabItem } from '@/ui';
import type { DeviceId } from '@/sim/types';
import { useNetLab, useUi } from '../state/context';
import { selectDeviceNode, selectLink, shallowEqual } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import type { Selection } from '../state/uiStore';
import type { NetLabPanelTab, PanelTabContext } from '../types';
import { cx } from '../util';
import { LinkTab } from './LinkTab';
import { deviceTabs, TAB_LINK } from './tabs';
import styles from './Panel.module.css';

export interface PanelProps {
  placement: 'dock' | 'sheet';
  hostTabs: readonly NetLabPanelTab[];
  onCommand?: (deviceId: DeviceId, line: string) => void;
}

/** Tabs available for a selection: built-in device tabs, device-scoped host tabs, then global host tabs. */
export function tabsFor(selection: Selection, hostTabs: readonly NetLabPanelTab[], builtIn: readonly NetLabPanelTab[]): NetLabPanelTab[] {
  const global = hostTabs.filter((tab) => tab.scope === 'global');
  if (selection?.kind === 'device') return [...builtIn, ...hostTabs.filter((tab) => tab.scope === 'device'), ...global];
  if (selection?.kind === 'link') {
    const linkId = selection.id;
    return [{ id: TAB_LINK, label: 'Cable', icon: 'Cable', scope: 'global', render: () => <LinkTab linkId={linkId} /> }, ...global];
  }
  return global;
}

/** Tab to show: the remembered one when it exists for this selection, else the first. */
export function activeTabId(tabs: readonly NetLabPanelTab[], wanted: string): string | null {
  if (tabs.length === 0) return null;
  return tabs.some((tab) => tab.id === wanted) ? wanted : tabs[0]!.id;
}

/** Heading of the panel: what is selected. */
export function PanelTitle({ fallback = 'Panel' }: { fallback?: string }) {
  const { sim, revealFaults } = useNetLab();
  const selection = useUi((s) => s.selection);
  const deviceId = selection?.kind === 'device' ? selection.id : '';
  const linkId = selection?.kind === 'link' ? selection.id : '';
  const node = useSimSelector(sim, (s) => (deviceId ? selectDeviceNode(s, deviceId) : null), shallowEqual, [deviceId]);
  const linkText = useSimSelector(
    sim,
    (s) => {
      const link = linkId ? selectLink(s, linkId, { revealFaults }) : null;
      return link ? `${link.a.hostname} ${link.a.short} ↔ ${link.b.hostname} ${link.b.short}` : '';
    },
    Object.is,
    [linkId, revealFaults],
  );
  if (node) {
    return (
      <span className={styles.titleText}>
        {node.hostname} <span className={styles.titleMeta}>· {node.modelLabel}</span>
      </span>
    );
  }
  if (linkText) return <span className={styles.titleText}>{linkText}</span>;
  return <span className={styles.titleText}>{fallback}</span>;
}

export function Panel({ placement, hostTabs, onCommand }: PanelProps) {
  const { sim, permissions, compact, store } = useNetLab();
  const selection = useUi((s) => s.selection);
  const wanted = useUi((s) => s.panelTab);
  const idBase = useId();

  const builtIn = useMemo(() => deviceTabs({ onCommand }), [onCommand]);
  const tabs = useMemo(() => tabsFor(selection, hostTabs, builtIn), [selection, hostTabs, builtIn]);
  const active = activeTabId(tabs, wanted);
  const context: PanelTabContext = {
    sim,
    deviceId: selection?.kind === 'device' ? selection.id : null,
    permissions,
    compact,
  };
  const items: TabItem[] = tabs.map((tab) => ({ id: tab.id, label: tab.label, icon: tab.icon, badge: tab.badge }));

  return (
    <div className={cx(styles.panel, placement === 'dock' ? styles.inDock : styles.inSheet)} data-testid="netlab-panel">
      {tabs.length === 0 || active === null ? (
        <div className={styles.body}>
          <EmptyState compact icon="MousePointer2" title="Nada seleccionado" description="Toca un equipo o un cable del lienzo para ver sus detalles aquí." />
        </div>
      ) : (
        <>
          {tabs.length > 1 && (
            <Tabs
              className={styles.tabs}
              tabs={items}
              value={active}
              onValueChange={(id) => store.getState().setPanelTab(id)}
              aria-label="Vistas del panel"
              idBase={idBase}
              size="sm"
              fullWidth={tabs.length <= 4}
            />
          )}
          {tabs.map((tab) => (
            <TabPanel key={tab.id} idBase={idBase} tab={tab.id} active={tab.id === active} className={cx(styles.body, tab.flush && styles.flush)}>
              {tab.id === active ? tab.render(context) : null}
            </TabPanel>
          ))}
        </>
      )}
    </div>
  );
}
