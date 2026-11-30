import { Suspense, type ReactNode } from 'react';
import { Button, Callout, EmptyState, IconButton, Page, Skeleton, Stack, Term } from '@/ui';
import { copyText } from './copy';
import { toggleFavourite, useToolPrefs } from './store';
import styles from './shared.module.css';

export { Term };

export interface ToolFrameProps {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
  width?: 'normal' | 'wide';
}

/** Common frame of every tool: title, description, back link, favourite toggle and share link. */
export function ToolFrame({ id, title, description, children, width = 'wide' }: ToolFrameProps) {
  const { favourites } = useToolPrefs();
  const fav = favourites.includes(id);
  return (
    <Page
      title={title}
      subtitle={description}
      back={{ to: 'herramientas', label: 'Herramientas' }}
      width={width}
      actions={
        <>
          <IconButton
            label={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            icon="Star"
            variant="secondary"
            pressed={fav}
            onClick={() => toggleFavourite(id)}
          />
          <IconButton
            label="Copiar enlace con el estado actual"
            icon="Share2"
            variant="secondary"
            onClick={() => void copyText(window.location.href, 'Enlace copiado')}
          />
        </>
      }
    >
      <div className={styles.clip}>
        <Suspense fallback={<Skeleton height={192} />}>{children}</Suspense>
      </div>
    </Page>
  );
}

/** Inline copy button for a value. */
export function CopyButton({ text, label = 'Copiar', size = 'sm' }: { text: string; label?: string; size?: 'sm' | 'md' }) {
  return (
    <IconButton
      label={`${label}: ${text}`}
      icon="Copy"
      variant="ghost"
      size={size}
      tooltip={false}
      onClick={() => void copyText(text, 'Copiado')}
    />
  );
}

export interface ResultItem {
  label: ReactNode;
  value: string;
  note?: ReactNode;
}

/** Answer rows: label, mono value and a copy button each. */
export function ResultRows({ items }: { items: ReadonlyArray<ResultItem> }) {
  return (
    <dl className={styles.results}>
      {items.map((it, i) => (
        <div key={i} className={styles.resultRow}>
          <dt>{it.label}</dt>
          <dd>
            <span className={styles.resultValue}>{it.value}</span>
            <CopyButton text={it.value} label="Copiar" />
          </dd>
          {it.note && <p className={styles.resultNote}>{it.note}</p>}
        </div>
      ))}
    </dl>
  );
}

/** Big headline answer with copy. */
export function BigAnswer({ label, value, sub }: { label: ReactNode; value: string; sub?: ReactNode }) {
  return (
    <div className={styles.big}>
      <div className={styles.bigLabel}>{label}</div>
      <div className={styles.bigRow}>
        <span className={styles.bigValue}>{value}</span>
        <CopyButton text={value} size="md" />
      </div>
      {sub && <div className={styles.bigSub}>{sub}</div>}
    </div>
  );
}

/** Inline validation message shown next to a field group. */
export function ErrorNote({ message, hint }: { message: string; hint?: string }) {
  return (
    <Callout tone="warning" live>
      {message}
      {hint ? ` ${hint}` : ''}
    </Callout>
  );
}

export function PresetChips({
  presets,
  onPick,
  label = 'Ejemplos',
}: {
  presets: ReadonlyArray<{ label: string; value: string }>;
  onPick: (value: string) => void;
  label?: string;
}) {
  return (
    <div className={styles.chips} role="group" aria-label={label}>
      <span className={styles.chipsLabel}>{label}:</span>
      {presets.map((p) => (
        <Button key={p.value} size="sm" variant="secondary" onClick={() => onPick(p.value)}>
          {p.label}
        </Button>
      ))}
    </div>
  );
}

export function NotFoundTool({ id, suggestions }: { id: string; suggestions: ReactNode }): ReactNode {
  return (
    <Page title="Herramienta no encontrada" back={{ to: 'herramientas', label: 'Herramientas' }}>
      <Stack gap={4}>
        <EmptyState
          icon={'CircleX'}
          title={`No existe la herramienta "${id}"`}
          description="Quizá el enlace es antiguo o tiene un error. Prueba una de estas:"
        />
        {suggestions}
      </Stack>
    </Page>
  );
}
