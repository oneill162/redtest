/** Findings grouped by severity; tapping one highlights and scrolls to the affected equipment. */
import { Badge, Button, Callout, Checkbox, Stack } from '@/ui';
import { setChecklist, fillBlanking, type ActionResult, type Finding, type RackState, type Severity } from './logic';
import { SEVERITY_ICON, SEVERITY_LABEL, SEVERITY_RANK } from './util';
import styles from './Rack.module.css';

const TONE = { error: 'danger', warn: 'warning', info: 'info' } as const;

export interface ReviewProps {
  state: RackState;
  findings: Finding[];
  activeKey: string | null;
  canFill: boolean;
  onFocus: (f: Finding, key: string) => void;
  onChange: (s: RackState) => void;
  run: (action: (s: RackState) => ActionResult, label?: string) => boolean;
}

export function ReviewPanel({ state, findings, activeKey, canFill, onFocus, onChange, run }: ReviewProps) {
  const order: Severity[] = ['error', 'warn', 'info'];
  const hasGaps = findings.some((f) => f.code === 'open-u-gaps');
  return (
    <Stack gap={4}>
      {findings.length === 0 ? (
        <Callout tone="success" title="Sin hallazgos">
          El rack no tiene problemas según las reglas de la plataforma. Recuerda confirmar tierra y etiquetado abajo.
        </Callout>
      ) : (
        <p className={styles.muted}>Toca un hallazgo para ver dónde está en el rack.</p>
      )}
      {order.map((sev) => {
        const list = findings.filter((f) => f.severity === sev);
        if (list.length === 0) return null;
        return (
          <section key={sev} aria-label={`${SEVERITY_LABEL[sev]}s`}>
            <h4 className={styles.sectionTitle}>
              <Badge tone={TONE[sev]} icon={SEVERITY_ICON[sev]}>
                {SEVERITY_LABEL[sev]} · {list.length}
              </Badge>
            </h4>
            <ul className={styles.findings}>
              {list
                .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
                .map((f, i) => {
                  const key = `${f.code}:${f.placementIds.join(',')}:${f.units.join(',')}:${i}`;
                  const active = activeKey === key;
                  return (
                    <li key={key} className={`${styles.finding} ${styles[`fnd_${sev}`]} ${active ? styles.findingActive : ''}`}>
                      <button type="button" className={styles.findingBtn} onClick={() => onFocus(f, key)} aria-pressed={active}>
                        <span className={styles.findingTitle}>{f.title}</span>
                        <span className={styles.findingDetail}>{f.detail}</span>
                      </button>
                      <details className={styles.findingMore} open={active}>
                        <summary>Por qué y cómo corregirlo</summary>
                        <p>
                          <strong>Por qué:</strong> {f.why}
                        </p>
                        <p>
                          <strong>Cómo:</strong> {f.fix}
                        </p>
                      </details>
                    </li>
                  );
                })}
            </ul>
          </section>
        );
      })}
      {hasGaps && canFill ? (
        <Button variant="secondary" icon="Layers" onClick={() => run((s) => fillBlanking(s))}>
          Tapar huecos con blanking panels
        </Button>
      ) : null}
      <section aria-label="Confirmaciones manuales">
        <h4 className={styles.sectionTitle}>Confirmaciones en sitio</h4>
        <p className={styles.muted}>El simulador no puede ver esto: lo confirmas tú.</p>
        <Stack gap={2}>
          <Checkbox checked={state.checklist.grounded} onCheckedChange={(v) => onChange(setChecklist(state, 'grounded', v))}>
            Rack conectado a tierra (bonding) y verificado
          </Checkbox>
          <Checkbox checked={state.checklist.labeled} onCheckedChange={(v) => onChange(setChecklist(state, 'labeled', v))}>
            Equipos y cables etiquetados
          </Checkbox>
        </Stack>
      </section>
    </Stack>
  );
}
