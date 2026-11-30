import { useMemo, useState } from 'react';
import { Button, Callout, Card, DataTable, Field, Select, SegmentedControl, Stack, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, CopyButton, useToolQuery } from '../shared';
import { CRON_FIELD_INFO, CRON_FIELD_ORDER, MONTHS_ES, WEEKDAYS_ES, buildCron, describeCron, nextRuns, parseCron, type CronChoice } from './logic';
import { NumField, num } from './common';
import styles from './sys.module.css';

const DEFAULTS = { e: '30 2 * * *', tz: 'local', ev: 'day', bi: '15', bh: '2', bm: '30', bw: '1,3,5', bd: '1', bmo: '1' };
const EXAMPLES = ['*/5 * * * *', '0 * * * *', '30 2 * * *', '0 9 * * 1-5', '0 0 1 * *', '0 3 * * 0', '*/15 9-17 * * mon-fri', '0 0 1 1 *', '@reboot'];
const EVERY = [
  { value: 'minutes', label: 'Cada N minutos' }, { value: 'hour', label: 'Cada hora' }, { value: 'day', label: 'Cada día' }, { value: 'weekdays', label: 'De lunes a viernes' },
  { value: 'week', label: 'Días de la semana' }, { value: 'month', label: 'Un día del mes' }, { value: 'year', label: 'Una vez al año' }, { value: 'reboot', label: 'Al arrancar (@reboot)' },
];

export default function CronTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const [now, setNow] = useState(() => new Date());
  const tz = q.tz === 'utc' ? 'utc' : 'local';
  const parsed = useMemo(() => parseCron(q.e), [q.e]);
  const desc = useMemo(() => (q.e.trim() ? describeCron(q.e) : null), [q.e]);
  const runs = useMemo(() => (parsed.ok && !parsed.value.reboot ? nextRuns(parsed.value, now, 8, { timezone: tz }) : null), [parsed, now, tz]);
  const d = desc && desc.ok ? desc.value : null;
  const fmt = useMemo(() => new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, ...(tz === 'utc' ? { timeZone: 'UTC' } : {}) }), [tz]);

  const weekdays = q.bw.split(',').filter((x) => x !== '').map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6);
  const choice = ((): CronChoice | null => {
    const hour = num(q.bh) ?? NaN; const minute = num(q.bm) ?? NaN;
    switch (q.ev) {
      case 'minutes': return { every: 'minutes', interval: num(q.bi) ?? NaN };
      case 'hour': return { every: 'hour', minute };
      case 'day': return { every: 'day', hour, minute };
      case 'weekdays': return { every: 'weekdays', hour, minute };
      case 'week': return { every: 'week', weekdays, hour, minute };
      case 'month': return { every: 'month', dayOfMonth: num(q.bd) ?? NaN, hour, minute };
      case 'year': return { every: 'year', month: num(q.bmo) ?? NaN, dayOfMonth: num(q.bd) ?? NaN, hour, minute };
      case 'reboot': return { every: 'reboot' };
      default: return null;
    }
  })();
  const built = choice ? buildCron(choice) : null;
  const needsTime = !['minutes', 'hour', 'reboot'].includes(q.ev);

  return (
    <Stack gap={4}>
      <Card padding="md" title="Expresión cron">
        <Stack gap={3}>
          <Field label={<><Term id="cron">cron</Term>: minuto hora día-mes mes día-semana</>} error={!parsed.ok && q.e.trim() ? parsed.error.message : undefined}>
            <TextInput mono value={q.e} onValueChange={(v) => set({ e: v })} invalid={!parsed.ok && q.e.trim() !== ''} autoCapitalize="off" autoCorrect="off" spellCheck={false} trailing={<CopyButton text={q.e} label="Copiar expresión" />} />
          </Field>
          <div className={styles.cronFields} aria-hidden>
            {CRON_FIELD_ORDER.map((f, i) => {
              const raw = parsed.ok ? parsed.value.fields[f].raw : q.e.trim().split(/\s+/)[i] ?? '';
              return <div key={f} className={styles.cronField}><b>{parsed.ok && parsed.value.reboot ? '·' : raw || '?'}</b><span>{CRON_FIELD_INFO[f].label}</span></div>;
            })}
          </div>
          <div className={styles.chips}>
            {EXAMPLES.map((x) => <button key={x} type="button" className={styles.chip} onClick={() => set({ e: x })}><span className={styles.mono}>{x}</span></button>)}
          </div>
        </Stack>
      </Card>

      {d && (
        <div className={`${styles.cols} ${styles.colsEven}`}>
          <div className={styles.results}>
            <BigAnswer label="En español" value={d.text} />
            {d.warnings.map((w, i) => <Callout key={i} tone="warning">{w}</Callout>)}
            <Card padding="md" title="Campo por campo">
              <DataTable caption="Significado de cada campo" dense layout="auto" rows={d.fieldNotes} rowKey={(r) => r.field} columns={[
                { id: 'f', header: 'Campo', stacked: 'title', cell: (r) => r.label },
                { id: 'r', header: 'Escrito', mono: true, cell: (r) => r.raw },
                { id: 'm', header: 'Significa', cell: (r) => r.meaning },
              ]} />
            </Card>
          </div>
          <Card padding="md" title="Próximas ejecuciones" aside={<Button size="sm" variant="secondary" icon="RefreshCw" onClick={() => setNow(new Date())}>Actualizar</Button>}>
            <Stack gap={3}>
              <SegmentedControl fullWidth aria-label="Zona horaria" value={tz} onValueChange={(v) => set({ tz: v })} options={[{ value: 'local', label: 'Hora de este equipo' }, { value: 'utc', label: 'UTC' }]} />
              {parsed.ok && parsed.value.reboot && <Callout tone="info">@reboot se ejecuta una vez, cuando arranca el servicio cron (al iniciar el server). No tiene próximas fechas.</Callout>}
              {runs && runs.ok && runs.value.length === 0 && <Callout tone="warning">Esta combinación no se cumple en los próximos años (por ejemplo, 31 de febrero).</Callout>}
              {runs && runs.ok && (
                <ol className={styles.list} style={{ paddingLeft: 'var(--space-5)', margin: 0 }}>
                  {runs.value.map((r, i) => <li key={i} className={styles.mono}>{fmt.format(r)}</li>)}
                </ol>
              )}
              <p className={styles.faint}>cron usa la hora del server (su zona horaria o UTC). No ajusta los cambios de horario de verano en este cálculo.</p>
            </Stack>
          </Card>
        </div>
      )}

      <Card padding="md" title="Constructor" description="Elige cuándo y copia la expresión.">
        <Stack gap={3}>
          <Field label="Frecuencia"><Select value={q.ev} onValueChange={(v) => set({ ev: v })} options={EVERY} /></Field>
          <div className={styles.trio}>
            {q.ev === 'minutes' && <NumField label="Cada (min)" value={q.bi} onChange={(v) => set({ bi: v })} inputMode="numeric" />}
            {(q.ev === 'month' || q.ev === 'year') && <NumField label="Día del mes" value={q.bd} onChange={(v) => set({ bd: v })} inputMode="numeric" />}
            {q.ev === 'year' && <Field label="Mes"><Select value={q.bmo} onValueChange={(v) => set({ bmo: v })} options={MONTHS_ES.map((m, i) => ({ value: String(i + 1), label: m }))} /></Field>}
            {needsTime && <NumField label="Hora (0-23)" value={q.bh} onChange={(v) => set({ bh: v })} inputMode="numeric" />}
            {(needsTime || q.ev === 'hour') && <NumField label="Minuto (0-59)" value={q.bm} onChange={(v) => set({ bm: v })} inputMode="numeric" />}
          </div>
          {q.ev === 'week' && (
            <div className={styles.chips} role="group" aria-label="Días de la semana">
              {[1, 2, 3, 4, 5, 6, 0].map((w) => <button key={w} type="button" className={styles.chip} aria-pressed={weekdays.includes(w)} onClick={() => set({ bw: (weekdays.includes(w) ? weekdays.filter((x) => x !== w) : [...weekdays, w]).sort().join(',') })}>{WEEKDAYS_ES[w]!.slice(0, 3)}</button>)}
            </div>
          )}
          {built && !built.ok && <Callout tone="warning" live>{built.error.message}</Callout>}
          {built && built.ok && (
            <div className={`${styles.verdict} ${styles.good}`}>
              <span className={styles.big}>{built.value.expression}</span>
              <span>{built.value.description}</span>
              <div className={styles.chips}>
                <Button size="sm" variant="primary" onClick={() => set({ e: built.value.expression })}>Usar esta expresión</Button>
                <CopyButton text={built.value.expression} label="Copiar" size="md" />
              </div>
            </div>
          )}
        </Stack>
      </Card>

      <Card padding="md" title="Cómo escribir cada campo">
        <ul className={styles.notes}>
          <li><span className={styles.mono}>*</span> cualquier valor · <span className={styles.mono}>5</span> uno solo · <span className={styles.mono}>1,15</span> lista · <span className={styles.mono}>9-17</span> rango · <span className={styles.mono}>*/10</span> cada 10 (paso).</li>
          {CRON_FIELD_ORDER.map((f) => <li key={f}><b>{CRON_FIELD_INFO[f].label}</b>: {CRON_FIELD_INFO[f].hint}</li>)}
          <li>Si restringes <b>día del mes y día de la semana a la vez</b>, cron ejecuta cuando se cumple <b>cualquiera</b> de los dos (regla OR de Vixie cron), no ambos.</li>
          <li>Atajos: <span className={styles.mono}>@hourly @daily @weekly @monthly @yearly @reboot</span>.</li>
          <li>En el crontab del sistema (<span className={styles.mono}>/etc/crontab</span>) hay un sexto campo con el usuario; aquí se usan los 5 campos del crontab personal (<span className={styles.mono}>crontab -e</span>).</li>
        </ul>
      </Card>
    </Stack>
  );
}
