import { memo, type KeyboardEvent } from 'react';
import type { LinkId } from '@/sim/types';
import { ledKey, useNetLab, useUi } from '../state/context';
import { CABLE_SHORT, LINK_STATE_LABEL } from '../state/messages';
import { deepEqual, selectLink, selectLinkBend, type LinkEndView, type LinkVisualState } from '../state/selectors';
import { useSimSelector } from '../state/simStore';
import { LED_RADIUS, linkGeometry, linkPath, type Point } from './geometry';
import styles from './Canvas.module.css';

export interface LinkLineProps {
  id: LinkId;
  /** Slot among the cables that join the same two devices. */
  index: number;
  count: number;
  orientation: 1 | -1;
  /** Zoomed in enough to show interface names. */
  detailed: boolean;
}

/** Short text of the badge drawn on links that are not simply up. */
const BADGE: Record<Exclude<LinkVisualState, 'up'>, string> = { down: '✕', blocked: 'STP', faulty: '!' };

/** A cable: colour and width = cable type, dash pattern + badge = state, one LED and one interface name per end. */
export const LinkLine = memo(function LinkLine({ id, index, count, orientation, detailed }: LinkLineProps) {
  const { sim, actions, revealFaults, leds } = useNetLab();
  const view = useSimSelector(sim, (s) => selectLink(s, id, { revealFaults }), deepEqual, [id, revealFaults]);
  const selected = useUi((s) => (s.selection?.kind === 'link' && s.selection.id === id) || (s.selection?.kind === 'device' && view !== null && (s.selection.id === view.a.deviceId || s.selection.id === view.b.deviceId)));
  const linkSelected = useUi((s) => s.selection?.kind === 'link' && s.selection.id === id);
  // A cable whose straight path runs through another device curves around it.
  const bend = useSimSelector(sim, (s) => selectLinkBend(s, id), Object.is, [id]);
  if (!view) return null;

  const g = linkGeometry({ x: view.a.x, y: view.a.y }, { x: view.b.x, y: view.b.y }, { index, count, orientation, bend });
  const curve = g.control ? linkPath(g) : null;
  const showLabels = (detailed || selected) && g.length > 40;
  const badge = view.state === 'up' ? null : BADGE[view.state];
  const badgeWidth = badge && badge.length > 1 ? 26 : 16;

  const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      actions.tapLink(id);
    }
  };

  const led = (end: LinkEndView, at: Point) => (
    <circle
      ref={(element) => {
        leds.set(ledKey(id, end.deviceId, end.port), element);
        return () => leds.set(ledKey(id, end.deviceId, end.port), null);
      }}
      className={styles.led}
      data-led={end.led}
      cx={at.x}
      cy={at.y}
      r={LED_RADIUS}
    />
  );

  return (
    <g
      className={styles.link}
      role="button"
      tabIndex={0}
      aria-pressed={linkSelected}
      aria-label={`Cable ${CABLE_SHORT[view.cable]} entre ${view.a.hostname} ${view.a.short} y ${view.b.hostname} ${view.b.short}, ${LINK_STATE_LABEL[view.state]}`}
      data-link={id}
      data-state={view.state}
      data-cable={view.cable}
      data-selected={linkSelected}
      onClick={(event) => {
        event.stopPropagation();
        actions.tapLink(id);
      }}
      onKeyDown={onKeyDown}
    >
      {curve ? (
        <>
          <path className={styles.linkHalo} d={curve} />
          <path className={styles.linkLine} d={curve} />
          <path className={styles.linkHit} d={curve} />
        </>
      ) : (
        <>
          <line className={styles.linkHalo} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} />
          <line className={styles.linkLine} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} />
          <line className={styles.linkHit} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} />
        </>
      )}
      {view.cable === 'copper-crossover' && g.length > 30 && (
        <path
          className={styles.crossMark}
          d={`M${g.mid.x - 4} ${g.mid.y - 4}l8 8M${g.mid.x + 4} ${g.mid.y - 4}l-8 8`}
        />
      )}
      {led(view.a, g.a)}
      {led(view.b, g.b)}
      {badge && (
        <g className={styles.stateBadge} transform={`translate(${g.badge.x} ${g.badge.y})`}>
          <rect className={styles.stateBadgeBox} x={-badgeWidth / 2} y={-8} width={badgeWidth} height={16} rx={8} />
          <text className={styles.stateBadgeText}>{badge}</text>
        </g>
      )}
      {showLabels && (
        <>
          <text className={styles.portLabel} x={g.labelA.x} y={g.labelA.y}>
            {view.a.short}
          </text>
          <text className={styles.portLabel} x={g.labelB.x} y={g.labelB.y}>
            {view.b.short}
          </text>
        </>
      )}
      {linkSelected && !badge && g.length > 90 && (
        <text className={styles.cableLabel} x={g.badge.x} y={g.badge.y}>
          {CABLE_SHORT[view.cable]}
        </text>
      )}
    </g>
  );
});
