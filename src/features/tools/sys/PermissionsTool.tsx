import { useEffect, useMemo, useState } from 'react';
import { Callout, Card, Field, KeyValue, Select, SegmentedControl, Stack, Term, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { CopyButton, useToolQuery } from '../shared';
import {
  ACCESS_ACTIONS, ACTION_LABELS, COMMON_UMASKS, CLASS_LABELS, PERMISSION_CLASSES, PERMISSION_PRESETS, applyChmod, checkAccess, describePermissions, parseMode, parseOctalMode, symbolicToOctal, umaskToDefaults,
  type AccessAction, type PermissionClass, type PermissionMode, type TargetKind,
} from './logic';
import { Steps, pickOne } from './common';
import styles from './sys.module.css';

const DEFAULTS = { m: '644', kind: 'file', um: '022', who: 'group', act: '', ch: 'g+w' };
const BITS = [{ k: 'read', letter: 'r', value: 4, name: 'read' }, { k: 'write', letter: 'w', value: 2, name: 'write' }, { k: 'execute', letter: 'x', value: 1, name: 'execute' }] as const;

export default function PermissionsTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const kind = pickOne(q.kind, ['file', 'directory'] as const, 'file') as TargetKind;
  const parsed = parseMode(q.m);
  const mode: PermissionMode = parsed.ok ? parsed.value : (parseMode('644') as { ok: true; value: PermissionMode }).value;
  const [octalText, setOctalText] = useState(mode.octalShort);
  const [symText, setSymText] = useState(mode.symbolic);
  const [octalErr, setOctalErr] = useState<string | null>(null);
  const [symErr, setSymErr] = useState<string | null>(null);

  // keep both text fields in sync when the mode changes from elsewhere (toggles, presets, URL)
  useEffect(() => { setOctalText(mode.octalShort); setSymText(mode.symbolic); setOctalErr(null); setSymErr(null); }, [mode.bits]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (bits: number) => set({ m: (bits & 0o7777).toString(8).padStart(3, '0') });
  const toggleBit = (cls: PermissionClass, value: number) => {
    const shift = cls === 'user' ? 6 : cls === 'group' ? 3 : 0;
    apply(mode.bits ^ (value << shift));
  };
  const toggleSpecial = (value: number) => apply(mode.bits ^ (value << 9));
  const onOctal = (t: string) => {
    setOctalText(t);
    if (t.trim() === '') { setOctalErr(null); return; }
    const r = parseOctalMode(t);
    if (r.ok) { setOctalErr(null); apply(r.value.bits); } else setOctalErr(r.error.message);
  };
  const onSym = (t: string) => {
    setSymText(t);
    if (t.trim() === '') { setSymErr(null); return; }
    const r = symbolicToOctal(t);
    if (r.ok) { setSymErr(null); apply(r.value.mode.bits); } else setSymErr(r.error.message);
  };

  const desc = describePermissions(mode, kind);
  const d = desc.ok ? desc.value : null;
  const ls = `${kind === 'directory' ? 'd' : '-'}${mode.symbolic} 1 ana devs 4096 mar 12 10:30 ${kind === 'directory' ? 'proyectos' : 'informe.txt'}`;
  const target = kind === 'directory' ? 'directorio/' : 'archivo';
  const cmd = `chmod ${mode.octalShort} ${target}`;
  const um = umaskToDefaults(q.um);
  const chmodRes = applyChmod(mode, q.ch);
  const who = pickOne(q.who, PERMISSION_CLASSES, 'group') as PermissionClass;
  const actions = ACCESS_ACTIONS[kind];
  const act = (actions as readonly string[]).includes(q.act) ? (q.act as AccessAction) : actions[0]!;
  const access = checkAccess({ mode, kind, as: who, action: act });
  const presets = PERMISSION_PRESETS.filter((p) => p.appliesTo === 'both' || p.appliesTo === kind);

  const special = useMemo(() => [{ value: 4, label: 'setuid', on: mode.setuid }, { value: 2, label: 'setgid', on: mode.setgid }, { value: 1, label: 'sticky', on: mode.sticky }], [mode]);

  return (
    <Stack gap={4}>
      <div className={styles.cols}>
        <Card padding="md" title="Permisos">
          <Stack gap={3}>
            <SegmentedControl fullWidth aria-label="Tipo de objeto" value={kind} onValueChange={(v) => set({ kind: v, act: '' })} options={[{ value: 'file', label: 'Archivo' }, { value: 'directory', label: 'Directorio' }]} />
            <div className={styles.permGrid} role="group" aria-label="Permisos rwx">
              <span />
              {BITS.map((b) => <span key={b.k} className={styles.faint} style={{ textAlign: 'center' }}>{b.name}</span>)}
              {PERMISSION_CLASSES.map((cls) => (
                <div key={cls} style={{ display: 'contents' }}>
                  <span className={styles.permLabel}>{CLASS_LABELS[cls].letter === 'u' ? 'user' : CLASS_LABELS[cls].letter === 'g' ? 'group' : 'other'}</span>
                  {BITS.map((b) => (
                    <button key={b.k} type="button" className={styles.bit} aria-pressed={mode[cls][b.k]} aria-label={`${cls} ${b.name}`} onClick={() => toggleBit(cls, b.value)}>
                      {mode[cls][b.k] ? b.letter : '-'}<small>{b.value}</small>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className={styles.chips} role="group" aria-label="Bits especiales">
              {special.map((s) => <button key={s.label} type="button" className={styles.chip} aria-pressed={s.on} onClick={() => toggleSpecial(s.value)}>{s.label} {s.value}</button>)}
            </div>
            <div className={styles.pair}>
              <Field label="Octal" error={octalErr}><TextInput mono inputMode="numeric" maxLength={4} value={octalText} onValueChange={onOctal} invalid={Boolean(octalErr)} /></Field>
              <Field label="Simbólico" error={symErr}><TextInput mono value={symText} maxLength={9} onValueChange={onSym} invalid={Boolean(symErr)} autoCapitalize="off" /></Field>
            </div>
            <Field label="Ejemplos habituales">
              <Select value="" placeholder="Elige un preset…" onValueChange={(v) => v && apply(parseInt(v, 8))} options={presets.map((p) => ({ value: p.octal, label: `${p.octal} ${p.symbolic} · ${p.title}` }))} />
            </Field>
          </Stack>
        </Card>

        <div className={styles.results}>
          <div>
            <div className={styles.lsLine} aria-label={`Salida de ls -l: ${ls}`}>{ls}</div>
            <KeyValue dense items={[
              { label: 'Octal', value: <><span className={styles.mono}>{mode.octalShort}</span> <CopyButton text={mode.octalShort} /></> },
              { label: 'Simbólico', value: <><span className={styles.mono}>{mode.symbolic}</span> <CopyButton text={mode.symbolic} /></> },
              { label: 'Comando', value: <><span className={styles.mono}>{cmd}</span> <CopyButton text={cmd} label="Copiar comando" /></> },
            ]} />
          </div>
          {d && (
            <Card padding="md" title={d.title} description={d.evaluationRule}>
              <Stack gap={2}>
                {d.classes.map((c) => <div key={c.class} className={styles.verdict}><strong className={styles.mono}>{c.label} · {c.symbolic} ({c.digit})</strong><span>{c.text}</span></div>)}
                {d.special.filter((s) => s.active).map((s) => <Callout key={s.bit} tone="info" title={s.bit}>{s.text}</Callout>)}
                {d.warnings.map((w, i) => <Callout key={i} tone="warning">{w}</Callout>)}
              </Stack>
            </Card>
          )}
        </div>
      </div>

      <div className={`${styles.cols} ${styles.colsEven}`}>
        <Card padding="md" title="¿Quién puede hacer qué?">
          <Stack gap={3}>
            <div className={styles.pair}>
              <Field label="Quién"><Select value={who} onValueChange={(v) => set({ who: v })} options={[{ value: 'user', label: 'El owner (user)' }, { value: 'group', label: 'Alguien del group' }, { value: 'other', label: 'Cualquier otro (other)' }]} /></Field>
              <Field label="Acción"><Select value={act} onValueChange={(v) => set({ act: v })} options={actions.map((a) => ({ value: a, label: ACTION_LABELS[a] }))} /></Field>
            </div>
            {access.ok && (
              <div className={`${styles.verdict} ${access.value.allowed ? styles.good : styles.bad}`} role="status">
                <strong>{access.value.allowed ? 'Sí puede' : 'No puede'}</strong>
                <span>{access.value.explanation}</span>
                <span className={styles.faint}>Necesita {access.value.requires}; tiene {access.value.has}.{access.value.condition ? ` ${access.value.condition}` : ''}</span>
              </div>
            )}
          </Stack>
        </Card>

        <Card padding="md" title="Probar un chmod" description="Aplica una expresión simbólica u octal al modo actual.">
          <Stack gap={3}>
            <Field label="Expresión" error={!chmodRes.ok ? chmodRes.error.message : undefined}><TextInput mono value={q.ch} autoCapitalize="off" onValueChange={(v) => set({ ch: v })} invalid={!chmodRes.ok} /></Field>
            <div className={styles.chips}>{['u+x', 'g+w', 'o-rwx', 'a=r', '755', 'g+s'].map((e) => <button key={e} type="button" className={styles.chip} onClick={() => set({ ch: e })}>{e}</button>)}</div>
            {chmodRes.ok && (
              <>
                <p className={styles.muted}><span className={styles.mono}>chmod {q.ch} {target}</span> deja {mode.octalShort} <span className={styles.mono}>({mode.symbolic})</span> en <b className={styles.mono}>{chmodRes.value.after.octalShort}</b> <span className={styles.mono}>({chmodRes.value.after.symbolic})</span>.</p>
                <button type="button" className={styles.chip} onClick={() => set({ m: chmodRes.value.after.octalShort.padStart(3, '0') })}>Usar este resultado</button>
              </>
            )}
          </Stack>
        </Card>
      </div>

      <Card padding="md" title={<><Term id="umask">umask</Term>: permisos por defecto de lo nuevo</>} description="La umask quita bits; no es una resta aritmética.">
        <Stack gap={3}>
          <div className={styles.chips}>
            {COMMON_UMASKS.map((u) => <button key={u.umask} type="button" className={styles.chip} aria-pressed={q.um.replace(/^0+/, '') === u.umask.replace(/^0+/, '')} onClick={() => set({ um: u.umask })}>{u.umask}</button>)}
          </div>
          <Field label="umask" error={!um.ok ? um.error.message : undefined}><TextInput mono inputMode="numeric" maxLength={4} value={q.um} onValueChange={(v) => set({ um: v })} invalid={!um.ok} /></Field>
          {um.ok && (
            <>
              <KeyValue dense items={[
                { label: 'Archivos nuevos', value: <span className={styles.mono}>{um.value.file.octalShort} · {um.value.file.symbolic}</span> },
                { label: 'Directorios nuevos', value: <span className={styles.mono}>{um.value.directory.octalShort} · {um.value.directory.symbolic}</span> },
                { label: 'umask -S', value: <span className={styles.mono}>{um.value.symbolic}</span> },
              ]} />
              {COMMON_UMASKS.filter((u) => u.umask.replace(/^0+/, '') === q.um.replace(/^0+/, '')).map((u) => <p key={u.umask} className={styles.muted}>{u.whenToUse}</p>)}
              <ul className={styles.notes}>{um.value.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              <Steps steps={um.value.steps} />
            </>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}

