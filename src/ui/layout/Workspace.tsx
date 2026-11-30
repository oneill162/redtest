import { useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { Sheet } from '../overlays/Sheet';
import type { SnapPoint } from '../overlays/snap';
import styles from './Workspace.module.css';

export interface WorkspaceProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Top bar (title, toolbar). Never scrolls. */
  header?: ReactNode;
  /** Side / bottom panel content (inspector, terminal, step list). */
  panel?: ReactNode;
  /** Title of the panel (also the sheet title on phones). */
  panelTitle?: ReactNode;
  /** Panel visibility (controlled). Defaults to open. */
  panelOpen?: boolean;
  onPanelOpenChange?: (open: boolean) => void;
  /** Where the panel docks on tablet/desktop. On phones it is always a bottom sheet. */
  panelPosition?: 'right' | 'bottom';
  /** Docked panel size in px (width for right, height for bottom). Default from tokens. */
  panelSize?: number;
  /** Snap points of the phone bottom sheet. Default [0.3, 0.6, 0.92]. */
  snapPoints?: SnapPoint[];
  /** Index of the initial snap point on phones. */
  defaultSnap?: number;
  /** Content of the main area is clipped; set when it should scroll. */
  scrollMain?: boolean;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

/**
 * Full-bleed, non-scrolling area for tool screens (network canvas, terminal, assembly bench).
 * Fills the shell's main area: header on top, main area in the middle (put a canvas / SVG here and
 * size it with 100%), and an optional panel that is docked on tablet/desktop and becomes a
 * non-modal draggable bottom sheet on phones, so the work behind stays usable.
 */
export function Workspace({
  header,
  panel,
  panelTitle = 'Panel',
  panelOpen,
  onPanelOpenChange,
  panelPosition = 'right',
  panelSize,
  snapPoints = [0.3, 0.6, 0.92],
  defaultSnap = 0,
  scrollMain = false,
  className,
  style,
  children,
  ref,
  ...rest
}: WorkspaceProps) {
  const breakpoint = useBreakpoint();
  const phone = breakpoint === 'phone';
  const [internalOpen, setInternalOpen] = useState(true);
  const open = panelOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (panelOpen === undefined) setInternalOpen(next);
    onPanelOpenChange?.(next);
  };
  const hasPanel = panel !== undefined && panel !== null && panel !== false;
  const docked = hasPanel && !phone;
  const sizeStyle = panelSize ? ({ '--ws-panel-size': `${panelSize}px` } as CSSProperties) : undefined;

  return (
    <div ref={ref} className={cx(styles.workspace, className)} style={{ ...sizeStyle, ...style }} {...rest}>
      {header !== undefined && <div className={styles.header}>{header}</div>}
      <div className={cx(styles.body, panelPosition === 'bottom' && styles.bodyColumn)}>
        <div className={cx(styles.main, scrollMain && styles.scroll)}>{children}</div>
        {docked && open && (
          <aside className={cx(styles.panel, panelPosition === 'bottom' ? styles.panelBottom : styles.panelRight)} aria-label={typeof panelTitle === 'string' ? panelTitle : 'Panel'}>
            {panelTitle !== undefined && <div className={styles.panelTitle}>{panelTitle}</div>}
            <div className={styles.panelBody}>{panel}</div>
          </aside>
        )}
      </div>
      {hasPanel && phone && (
        <Sheet open={open} onClose={() => setOpen(false)} title={panelTitle} modal={false} layout="bottom" snapPoints={snapPoints} defaultSnap={defaultSnap}>
          {panel}
        </Sheet>
      )}
    </div>
  );
}
