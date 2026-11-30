import { useMemo } from 'react';
import { Callout, Card, Field, SegmentedControl, Stack, TextInput } from '@/ui';
import type { ToolProps } from '../registry';
import { BigAnswer, BitString, PresetChips, ResultRows, SolutionSteps, useToolQuery } from '../shared';
import { describeWildcardMatch, maskToWildcard, testWildcardMatch, wildcardForAddresses, wildcardForRange, wildcardToMask, formatInteger } from './logic';
import { errorOf } from './common';
import styles from './net.module.css';

const DEFAULTS = { mode: 'convertir', dir: 'mask', m: '255.255.255.0', base: '192.168.10.0', wc: '0.0.0.255', ip: '192.168.10.77', list: '192.168.10.0 - 192.168.10.63' };

export default function WildcardTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const mode = ['convertir', 'cubre', 'probar', 'rango'].includes(q.mode) ? q.mode : 'convertir';
  const conv = useMemo(() => (mode === 'convertir' && q.m.trim() ? (q.dir === 'wildcard' ? wildcardToMask(q.m) : maskToWildcard(q.m.replace(/^\//, ''))) : null), [mode, q.m, q.dir]);
  const match = useMemo(() => (mode === 'cubre' && q.base.trim() && q.wc.trim() ? describeWildcardMatch(q.base, q.wc) : null), [mode, q.base, q.wc]);
  const test = useMemo(() => (mode === 'probar' && q.ip.trim() && q.base.trim() && q.wc.trim() ? testWildcardMatch(q.ip, q.base, q.wc) : null), [mode, q.ip, q.base, q.wc]);
  const range = useMemo(() => {
    if (mode !== 'rango' || !q.list.trim()) return null;
    const parts = q.list.split(/\s*-\s*|\s+to\s+/i).filter(Boolean);
    if (q.list.includes('-') && parts.length === 2) return wildcardForRange(parts[0].trim(), parts[1].trim());
    return wildcardForAddresses(q.list.split(/[\s,;]+/).filter(Boolean));
  }, [mode, q.list]);
  const c = conv && conv.ok ? conv.value : null;
  const m = match && match.ok ? match.value : null;
  const t = test && test.ok ? test.value : null;
  const r = range && range.ok ? range.value : null;
  const err = errorOf(conv) ?? errorOf(match) ?? errorOf(test) ?? errorOf(range);

  return (
    <Stack gap={4}>
      <SegmentedControl aria-label="Función" fullWidth value={mode} onValueChange={(v) => set({ mode: v })} options={[{ value: 'convertir', label: 'Convertir' }, { value: 'cubre', label: 'Qué cubre' }, { value: 'probar', label: 'Probar IP' }, { value: 'rango', label: 'Para un rango' }]} />
      <div className={styles.cols}>
        <Card padding="md">
          <Stack gap={3}>
            {mode === 'convertir' && (
              <>
                <SegmentedControl aria-label="Dirección de la conversión" fullWidth size="sm" value={q.dir} onValueChange={(v) => set({ dir: v })} options={[{ value: 'mask', label: 'Mask → wildcard' }, { value: 'wildcard', label: 'Wildcard → mask' }]} />
                <Field label={q.dir === 'wildcard' ? 'Wildcard mask' : 'Subnet mask o prefix'} hint={q.dir === 'wildcard' ? '0.0.0.255' : '255.255.255.0 o /24 o 24'} error={err}>
                  <TextInput value={q.m} onValueChange={(v) => set({ m: v })} mono inputMode="decimal" spellCheck={false} />
                </Field>
                <PresetChips presets={[{ label: '/24', value: '255.255.255.0' }, { label: '/26', value: '255.255.255.192' }, { label: '/20', value: '255.255.240.0' }]} onPick={(v) => set({ m: v, dir: 'mask' })} />
              </>
            )}
            {(mode === 'cubre' || mode === 'probar') && (
              <>
                {mode === 'probar' && (
                  <Field label="Dirección a probar">
                    <TextInput value={q.ip} onValueChange={(v) => set({ ip: v })} mono inputMode="decimal" spellCheck={false} />
                  </Field>
                )}
                <Field label="Dirección base (de la ACL)">
                  <TextInput value={q.base} onValueChange={(v) => set({ base: v })} mono inputMode="decimal" spellCheck={false} />
                </Field>
                <Field label="Wildcard mask" hint="Los bits en 1 se ignoran; los bits en 0 deben coincidir." error={err}>
                  <TextInput value={q.wc} onValueChange={(v) => set({ wc: v })} mono inputMode="decimal" spellCheck={false} />
                </Field>
                <PresetChips presets={[{ label: '0.0.0.255', value: '0.0.0.255' }, { label: '0.0.0.63', value: '0.0.0.63' }, { label: '0.0.254.255 (impares)', value: '0.0.254.255' }]} onPick={(v) => set({ wc: v })} />
              </>
            )}
            {mode === 'rango' && (
              <Field label="Rango o lista de direcciones" hint="Primera - última, o varias direcciones separadas por espacio." error={err}>
                <TextInput value={q.list} onValueChange={(v) => set({ list: v })} mono spellCheck={false} />
              </Field>
            )}
          </Stack>
        </Card>
        <div className={styles.results}>
          {c && (
            <>
              <BigAnswer label={q.dir === 'wildcard' ? 'Subnet mask' : 'Wildcard mask'} value={q.dir === 'wildcard' ? c.mask : c.wildcard} sub={c.prefix !== null ? `Equivale a /${c.prefix}` : 'No es una mask contigua'} />
              <Card padding="md" title="En binario" description="La wildcard es la mask invertida: 255 − octeto.">
                <BitString bits={c.binary.mask} label="Mask" boundary={c.prefix ?? undefined} />
                <div style={{ height: 'var(--space-2)' }} />
                <BitString bits={c.binary.wildcard} label="Wildcard" />
              </Card>
              {c.notes.map((n, i) => <p key={i} className={styles.muted}>{n}</p>)}
              <SolutionSteps steps={c.steps} />
            </>
          )}
          {m && (
            <>
              <BigAnswer label="Esta línea de ACL" value={m.aclNotation} sub={m.explanation} />
              <Card padding="md" title="Qué direcciones coinciden">
                <ResultRows items={[{ label: 'Cantidad', value: formatInteger(m.matchCount) }, { label: 'Primera', value: m.first }, { label: 'Última', value: m.last }, { label: 'Patrón', value: m.pattern }, ...(m.cidr ? [{ label: 'CIDR', value: m.cidr }] : [])]} />
                {m.examples.length > 0 && <p className={styles.muted}>Ejemplos: {m.examples.join(', ')}</p>}
              </Card>
              <SolutionSteps steps={m.steps} />
            </>
          )}
          {t && (
            <>
              <Callout tone={t.matches ? 'success' : 'danger'} title={t.matches ? 'Coincide' : 'No coincide'}>{t.text}</Callout>
              <Card padding="md" title="Bit a bit">
                <p className={styles.muted}>Dirección</p><BitString bits={t.rows.ip} label="Dirección" />
                <p className={styles.muted}>Base</p><BitString bits={t.rows.base} label="Base" />
                <p className={styles.muted}>Wildcard</p><BitString bits={t.rows.wildcard} label="Wildcard" />
              </Card>
            </>
          )}
          {r && (
            <>
              <BigAnswer label="Mejor entrada única" value={r.single.aclNotation} sub={r.single.matchCount > r.count ? `Incluye ${formatInteger(r.single.extraCount)} direcciones de más.` : 'Cubre exactamente lo pedido.'} />
              <Card padding="md" title="Entradas exactas">
                <ResultRows items={r.entries.map((e) => ({ label: e.cidr, value: e.aclNotation, note: `${formatInteger(e.count)} direcciones` }))} />
                <p className={styles.muted}>{r.explanation}</p>
              </Card>
              <SolutionSteps steps={r.steps} />
            </>
          )}
        </div>
      </div>
    </Stack>
  );
}
