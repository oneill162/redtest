import { useSettings } from '@/lib/settings';
import { EmptyState } from '@/ui';
import type { DeviceId } from '@/sim/types';
import { Terminal } from '@/terminal';
import { useNetLab, useUi } from '../state/context';
import { useSimSelector } from '../state/simStore';
import styles from './Panel.module.css';

/** Highest snap point of the phone sheet (see SHEET_SNAPS in NetLab.tsx). */
export const FULL_SNAP = 2;

/**
 * "CLI": the device console. The session comes from the workspace cache (one per device, created through
 * `createConsoleSession`), so the scrollback survives switching devices, tabs or closing the panel.
 */
export function CliTab({ deviceId, onCommand }: { deviceId: DeviceId; onCommand?: (deviceId: DeviceId, line: string) => void }) {
  const { sim, sessions, compact, store } = useNetLab();
  const fontSize = useSettings((s) => s.terminalFontSize);
  const powered = useSimSelector(sim, (s) => s.state.devices[deviceId]?.powered ?? false, Object.is, [deviceId]);
  const stepMode = useUi((s) => s.animMode === 'step');
  const session = sessions.get(deviceId);

  if (!session) {
    return <EmptyState compact icon="SquareTerminal" title="Sin consola" description="Este equipo ya no existe en la red." />;
  }

  return (
    <div
      className={styles.cli}
      data-testid="cli-tab"
      onFocusCapture={(event) => {
        // Typing on a phone: give the terminal the whole sheet.
        if (compact && (event.target as HTMLElement).matches('input, textarea') && store.getState().sheetSnap < FULL_SNAP) {
          store.getState().setSheetSnap(FULL_SNAP);
        }
      }}
    >
      {!powered && <div className={styles.cliNote}>El equipo está apagado: enciéndelo para usar su consola.</div>}
      {powered && stepMode && <div className={styles.cliNote}>Modo «Paso a paso»: el reloj está en pausa. Los comandos que esperan a la red (ping…) avanzan con «Siguiente».</div>}
      <div className={styles.cliTerminal}>
        <Terminal key={deviceId} session={session} fontSize={fontSize} onCommand={(line) => onCommand?.(deviceId, line)} />
      </div>
    </div>
  );
}
