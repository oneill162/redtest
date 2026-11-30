import { isValidElement, type CSSProperties, type ReactElement, type ReactNode, type Ref, type SVGAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../internal/cx';
import { ICON_ALIASES, ICON_COMPONENTS } from './iconRegistry';
import styles from './Icon.module.css';

/** Names available out of the box (autocompletes); any registered name is accepted too. */
export type IconName = keyof typeof ICON_COMPONENTS | keyof typeof ICON_ALIASES | (string & {});

/** What components accept in their `icon` props: a registry name, a lucide component or a ready element. */
export type IconLike = IconName | LucideIcon | ReactElement;

export type IconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

const registry = new Map<string, LucideIcon>(Object.entries(ICON_COMPONENTS));
for (const [alias, target] of Object.entries(ICON_ALIASES)) {
  registry.set(alias, ICON_COMPONENTS[target]);
}

const warned = new Set<string>();

/**
 * Adds icons to the name registry (only the curated set ships by default to keep the bundle small).
 *   import { Satellite } from 'lucide-react';
 *   registerIcons({ Satellite });
 */
export function registerIcons(icons: Record<string, LucideIcon>): void {
  for (const [name, component] of Object.entries(icons)) registry.set(name, component);
}

export function hasIcon(name: string): boolean {
  return registry.has(name);
}

/** All registered names (kitchen sink, pickers). */
export function iconNames(): string[] {
  return [...registry.keys()].sort();
}

function resolve(name: string): LucideIcon {
  const found = registry.get(name);
  if (found) return found;
  if (import.meta.env?.DEV && !warned.has(name)) {
    warned.add(name);
    console.warn(
      `[Icon] "${name}" is not in the icon registry. Pass the lucide component (<Icon name={${name}} />) or call registerIcons({ ${name} }).`,
    );
  }
  return ICON_COMPONENTS.CircleDashed;
}

export interface IconProps extends Omit<SVGAttributes<SVGSVGElement>, 'name'> {
  /** Registry name ("Router", "Server"…) or a lucide-react component. */
  name: IconName | LucideIcon;
  /** Token size (default 'md' = 20px) or a number of px. */
  size?: IconSize | number;
  /** Accessible name. Without it the icon is decorative and hidden from assistive technology. */
  label?: string;
  ref?: Ref<SVGSVGElement>;
}

/**
 * Thin wrapper around lucide-react: maps an icon name to its component and sizes it with tokens.
 * Colour follows `currentColor`.
 */
export function Icon({ name, size = 'md', label, className, style, ref, ...rest }: IconProps) {
  const Component = typeof name === 'string' ? resolve(name) : name;
  const sizeStyle: CSSProperties | undefined = typeof size === 'number' ? { ['--icon-size' as string]: `${size}px` } : undefined;
  return (
    <Component
      ref={ref}
      className={cx(styles.icon, typeof size === 'string' && styles[`size-${size}`], className)}
      style={sizeStyle ? { ...sizeStyle, ...style } : style}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable={false}
      {...rest}
    />
  );
}

/** Renders an `icon` prop value: ready elements pass through, names/components become an <Icon>. */
export function renderIcon(icon: IconLike | undefined | null, props?: Omit<IconProps, 'name'>): ReactNode {
  if (icon === undefined || icon === null) return null;
  if (isValidElement(icon)) return icon;
  return <Icon name={icon as IconName | LucideIcon} {...props} />;
}
