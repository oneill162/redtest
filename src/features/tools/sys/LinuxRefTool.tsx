import { useMemo, useState } from 'react';
import { Badge, Button, Callout, Card, CodeBlock, Icon, SearchInput, Select, Stack } from '@/ui';
import type { ToolProps } from '../registry';
import { CopyButton, useToolQuery } from '../shared';
import { LINUX_CATEGORIES, LINUX_COMMANDS, getLinuxCommand, searchLinuxCommands, type LinuxCategory, type LinuxCommand } from './logic';
import { pickOne } from './common';
import styles from './sys.module.css';

const DEFAULTS = { q: '', cat: '', open: '' };
const PAGE = 24;
const CATS = LINUX_CATEGORIES.map((c) => c.id);

function CommandCard({ c, open, onToggle, onJump }: { c: LinuxCommand; open: boolean; onToggle: () => void; onJump: (name: string) => void }) {
  return (
    <Card padding="sm">
      <button type="button" className={styles.cmdHead} aria-expanded={open} onClick={onToggle}>
        <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size="sm" />
        <span className={styles.cmdName}>{c.name}</span>
        {c.danger && <Badge tone="danger" icon="TriangleAlert">Cuidado</Badge>}
        <span className={styles.cmdPurpose}>{c.purpose}</span>
      </button>
      {open && (
        <div className={styles.cmdBody}>
          {c.danger && <Callout tone="danger" title="Peligro">{c.danger}</Callout>}
          {c.examples.length > 0 && (
            <div className={styles.list}>
              <strong>Ejemplos</strong>
              {c.examples.map((e, i) => (
                <div key={i}>
                  <CodeBlock code={e.command} mode="cli" prompt="$" />
                  <p className={styles.muted}>{e.explanation}</p>
                </div>
              ))}
            </div>
          )}
          {c.flags.length > 0 && (
            <div className={styles.list}>
              <strong>Opciones habituales</strong>
              {c.flags.map((f, i) => <div key={i} className={styles.flagRow}><code>{f.flag}</code><span>{f.description}</span></div>)}
            </div>
          )}
          {c.related.length > 0 && (
            <div className={styles.chips} role="group" aria-label="Comandos relacionados">
              <span className={styles.faint}>Relacionados:</span>
              {c.related.map((r) => <button key={r} type="button" className={styles.chip} onClick={() => onJump(r)}><span className={styles.mono}>{r}</span></button>)}
              <CopyButton text={c.name} label="Copiar comando" />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export default function LinuxRefTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set(q.open ? [q.open] : []));
  const [shown, setShown] = useState(PAGE);
  const cat = (q.cat && CATS.includes(q.cat as LinuxCategory) ? q.cat : '') as LinuxCategory | '';
  const results = useMemo((): LinuxCommand[] => {
    if (q.q.trim()) return searchLinuxCommands(q.q, { ...(cat ? { category: cat } : {}), limit: 60 }).map((r) => r.command);
    return LINUX_COMMANDS.filter((c) => !cat || c.category === cat).slice().sort((a, b) => a.name.localeCompare(b.name));
  }, [q.q, cat]);
  const autoOpen = q.q.trim() !== '' && results.length <= 3;
  const isOpen = (name: string) => opened.has(name) || (autoOpen && !opened.has('-' + name));
  const toggle = (name: string) => setOpened((prev) => {
    const n = new Set(prev);
    if (isOpen(name)) { n.delete(name); n.add('-' + name); } else { n.add(name); n.delete('-' + name); }
    return n;
  });
  const jump = (name: string) => {
    const c = getLinuxCommand(name);
    set({ q: name, cat: '' });
    setOpened(new Set(c ? [c.name] : []));
    setShown(PAGE);
  };

  return (
    <Stack gap={4}>
      <Stack gap={2}>
        <SearchInput value={q.q} onValueChange={(v) => { set({ q: v }); setShown(PAGE); }} onClear={() => set({ q: '' })} placeholder="Busca en español o inglés: espacio en disco, reiniciar servicio, grep…" aria-label="Buscar comando" autoCapitalize="off" />
        <Select aria-label="Categoría" value={cat} onValueChange={(v) => { set({ cat: v }); setShown(PAGE); }} options={[{ value: '', label: 'Todas las categorías' }, ...LINUX_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))]} />
        <div className={styles.chips}>
          {['espacio en disco', 'reiniciar servicio', 'procesos', 'permisos', 'logs'].map((s) => <button key={s} type="button" className={styles.chip} onClick={() => set({ q: s, cat: '' })}>{s}</button>)}
        </div>
      </Stack>
      <p className={styles.muted} role="status">{results.length} comando{results.length === 1 ? '' : 's'}{q.q.trim() ? ` para "${q.q}"` : cat ? ` en ${LINUX_CATEGORIES.find((c) => c.id === cat)?.label}` : ' en total'}.</p>
      {results.length === 0 && <Callout tone="info">No encontré nada. Prueba con otras palabras: "copiar", "buscar texto", "usuarios conectados", "disk usage".</Callout>}
      <div className={styles.list}>
        {results.slice(0, shown).map((c) => <CommandCard key={c.name} c={c} open={isOpen(c.name)} onToggle={() => toggle(c.name)} onJump={jump} />)}
      </div>
      {results.length > shown && <Button variant="secondary" onClick={() => setShown((s) => s + PAGE)}>Mostrar más ({results.length - shown} restantes)</Button>}
    </Stack>
  );
}
