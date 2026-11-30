import { useMemo } from 'react';
import { Badge, Callout, Card, CodeBlock, SearchInput, SegmentedControl, Select, Stack, Term } from '@/ui';
import type { ToolProps } from '../registry';
import { useToolQuery } from '../shared';
import { IOS_COMMANDS, IOS_GROUPS, IOS_MODES, searchIosCommands, type IosCommand, type IosGroup } from './logic';
import styles from './sys.module.css';

const DEFAULTS = { q: '', g: '', pf: 'all' };
const GROUP_IDS = IOS_GROUPS.map((g) => g.id) as string[];

function IosCard({ c }: { c: IosCommand }) {
  const mode = IOS_MODES[c.mode];
  return (
    <Card padding="md" titleAs="h3" title={<span className={styles.mono}>{c.command}</span>} aside={<Badge tone="neutral">{c.platform === 'both' ? 'router y switch' : c.platform}</Badge>}>
      <Stack gap={2}>
        <p className={styles.muted} style={{ color: 'var(--color-text)' }}>{c.purpose}</p>
        <p className={styles.faint}>Se escribe en <b>{mode.label}</b> — prompt <span className={styles.mono}>{mode.prompt}</span> — {mode.enterWith === 'Al iniciar sesión' ? 'al iniciar sesión' : <>llegas con <span className={styles.mono}>{mode.enterWith}</span></>}.</p>
        <CodeBlock code={`${c.syntax}`} mode="plain" title="Sintaxis" />
        <CodeBlock code={c.example} mode="cli" prompt={mode.prompt.endsWith('>') ? '>' : '#'} title="Ejemplo" />
        {c.verify && <p className={styles.muted}>Comprueba con: <span className={styles.mono}>{c.verify}</span></p>}
      </Stack>
    </Card>
  );
}

export default function IosRefTool({ query }: ToolProps) {
  const [q, set] = useToolQuery(query, DEFAULTS);
  const group = (GROUP_IDS.includes(q.g) ? q.g : '') as IosGroup | '';
  const platform = q.pf === 'router' || q.pf === 'switch' ? q.pf : undefined;
  const searching = q.q.trim() !== '';
  const list = useMemo(() => {
    if (searching) return searchIosCommands(q.q, { ...(group ? { group } : {}), ...(platform ? { platform } : {}), limit: 40 }).map((r) => r.command);
    return IOS_COMMANDS.filter((c) => (!group || c.group === group) && (!platform || c.platform === 'both' || c.platform === platform));
  }, [q.q, group, platform, searching]);

  return (
    <Stack gap={4}>
      <Stack gap={2}>
        <SearchInput value={q.q} onValueChange={(v) => set({ q: v })} onClear={() => set({ q: '' })} placeholder="Busca: guardar configuración, vlan, ospf, show ip route…" aria-label="Buscar comando IOS" autoCapitalize="off" />
        <div className={styles.pair}>
          <Select aria-label="Tarea" value={group} onValueChange={(v) => set({ g: v })} options={[{ value: '', label: 'Todas las tareas' }, ...IOS_GROUPS.map((g) => ({ value: g.id, label: g.label }))]} />
          <SegmentedControl aria-label="Plataforma" fullWidth value={platform ?? 'all'} onValueChange={(v) => set({ pf: v })} options={[{ value: 'all', label: 'Todos' }, { value: 'router', label: 'Router' }, { value: 'switch', label: 'Switch' }]} />
        </div>
      </Stack>
      <Callout tone="info" title="Los modos de IOS">
        El prompt te dice dónde estás: <span className={styles.mono}>Router&gt;</span> <Term id="user-exec">user EXEC</Term> → <span className={styles.mono}>Router#</span> privileged EXEC (<span className={styles.mono}>enable</span>) → <span className={styles.mono}>Router(config)#</span> global configuration (<span className={styles.mono}>configure terminal</span>) → <span className={styles.mono}>Router(config-if)#</span> y otros submodos. Cada comando solo funciona en su modo.
      </Callout>
      <p className={styles.muted} role="status">{list.length} comando{list.length === 1 ? '' : 's'}.</p>
      {list.length === 0 && <Callout tone="info">No encontré nada. Prueba con "interface", "vlan", "route", "password" o "guardar".</Callout>}
      {searching || group ? (
        <div className={styles.list}>{list.map((c) => <IosCard key={c.command + c.mode} c={c} />)}</div>
      ) : (
        IOS_GROUPS.map((g) => {
          const items = list.filter((c) => c.group === g.id);
          if (items.length === 0) return null;
          return (
            <section key={g.id} className={styles.list} aria-label={g.label}>
              <h2 style={{ fontSize: 'var(--text-lg)', margin: 0 }}>{g.label}</h2>
              {items.map((c) => <IosCard key={c.command + c.mode} c={c} />)}
            </section>
          );
        })
      )}
    </Stack>
  );
}
