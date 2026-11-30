import { useEffect, useMemo, useState } from 'react';
import type { FeatureProps } from '@/app/routes';
import { Badge, Card, EmptyState, Grid, Page, SearchInput, Section, SegmentedControl, Stack } from '@/ui';
import { useLocalState } from '@/ui/hooks';
import { tools as netTools } from './net';
import { tools as sysTools } from './sys';
import { CATEGORY_LABELS, type ToolCategory, type ToolDef } from './registry';
import { NotFoundTool, ToolFrame, fold, markRecent, useToolPrefs } from './shared';

export { ToolFrame, CopyButton, ResultRows, BigAnswer, ErrorNote, PresetChips, SolutionSteps, BitString, BitLegend, NumPad, useToolQuery, copyText } from './shared';

/** Every tool of both families. */
const ALL_TOOLS: ToolDef[] = [...netTools, ...sysTools];

function matches(tool: ToolDef, query: string): boolean {
  const q = fold(query).trim();
  if (!q) return true;
  const hay = fold([tool.title, tool.description, tool.id, CATEGORY_LABELS[tool.category], ...tool.keywords].join(' '));
  return q.split(/\s+/).every((word) => hay.includes(word));
}

function ToolCard({ tool, favourite }: { tool: ToolDef; favourite?: boolean }) {
  return (
    <Card
      to={`herramientas/${tool.id}`}
      icon={tool.icon}
      title={tool.title}
      description={tool.description}
      titleAs="h3"
      aside={favourite ? <Badge tone="warning" icon="Star">Favorita</Badge> : undefined}
      footer={<Badge size="sm">{CATEGORY_LABELS[tool.category]}</Badge>}
    />
  );
}

function Hub() {
  const prefs = useToolPrefs();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useLocalState<ToolCategory | 'todas' | 'favoritas'>('tools:category', 'todas');

  const categories = useMemo(() => {
    const present = new Set(ALL_TOOLS.map((t) => t.category));
    return (Object.keys(CATEGORY_LABELS) as ToolCategory[]).filter((c) => present.has(c));
  }, []);

  const options = [
    { value: 'todas', label: 'Todas' },
    { value: 'favoritas', label: 'Favoritas' },
    ...categories.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
  ];
  const active = options.some((o) => o.value === category) ? category : 'todas';

  const filtered = ALL_TOOLS.filter(
    (t) => matches(t, query) && (active === 'todas' || (active === 'favoritas' ? prefs.favourites.includes(t.id) : t.category === active)),
  );
  const recent = prefs.recent.map((id) => ALL_TOOLS.find((t) => t.id === id)).filter((t): t is ToolDef => !!t);
  const showExtras = query.trim() === '' && active === 'todas';
  const favs = ALL_TOOLS.filter((t) => prefs.favourites.includes(t.id));

  return (
    <Page title="Herramientas" subtitle="Calculadoras, referencias y entrenadores para tu trabajo de redes y servidores." width="wide">
      <Stack gap={5}>
        <Stack gap={3}>
          <SearchInput value={query} onValueChange={setQuery} placeholder="Busca: subnet, puertos, RAID, cron…" aria-label="Buscar herramientas" />
          <div style={{ overflowX: 'auto', paddingBottom: 'var(--space-1)' }}>
            <SegmentedControl
              aria-label="Categoría"
              options={options}
              value={active}
              onValueChange={(v) => setCategory(v as ToolCategory | 'todas' | 'favoritas')}
              size="sm"
            />
          </div>
        </Stack>

        {showExtras && recent.length > 0 && (
          <Section title="Usadas hace poco">
            <Grid min="sm" gap={3}>
              {recent.slice(0, 4).map((t) => (
                <ToolCard key={t.id} tool={t} favourite={prefs.favourites.includes(t.id)} />
              ))}
            </Grid>
          </Section>
        )}
        {showExtras && favs.length > 0 && (
          <Section title="Favoritas">
            <Grid min="sm" gap={3}>
              {favs.map((t) => (
                <ToolCard key={t.id} tool={t} favourite />
              ))}
            </Grid>
          </Section>
        )}

        <Section title={showExtras ? 'Todas las herramientas' : `${filtered.length} resultado${filtered.length === 1 ? '' : 's'}`}>
          {filtered.length === 0 ? (
            <EmptyState
              icon="Search"
              title="Nada coincide con tu búsqueda"
              description={active === 'favoritas' ? 'Marca herramientas con la estrella para verlas aquí.' : 'Prueba otra palabra, por ejemplo "subnet", "puerto" o "mac".'}
            />
          ) : (
            <Grid min="sm" gap={3}>
              {filtered.map((t) => (
                <ToolCard key={t.id} tool={t} favourite={prefs.favourites.includes(t.id)} />
              ))}
            </Grid>
          )}
        </Section>
      </Stack>
    </Page>
  );
}

function ToolRoute({ id, query }: { id: string; query: Record<string, string> }) {
  const tool = ALL_TOOLS.find((t) => t.id === id);
  useEffect(() => {
    if (tool) markRecent(tool.id);
  }, [tool]);

  if (!tool) {
    const q = fold(id.replace(/-/g, ' '));
    const near = ALL_TOOLS.filter((t) => matches(t, q) || fold(t.id).includes(fold(id)))
      .concat(ALL_TOOLS)
      .filter((t, i, a) => a.findIndex((x) => x.id === t.id) === i)
      .slice(0, 4);
    return (
      <NotFoundTool
        id={id}
        suggestions={
          <Grid min="sm" gap={3}>
            {near.map((t) => (
              <ToolCard key={t.id} tool={t} />
            ))}
          </Grid>
        }
      />
    );
  }
  const Component = tool.component;
  return (
    <ToolFrame id={tool.id} title={tool.title} description={tool.description}>
      <Component query={query} />
    </ToolFrame>
  );
}

export default function ToolsFeature({ path, query }: FeatureProps) {
  const id = path[0];
  if (!id) return <Hub />;
  return <ToolRoute key={id} id={id} query={query} />;
}
