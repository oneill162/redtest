import { useSettings, type ThemeSetting } from '@/lib/settings';
import { IconButton } from '../actions/IconButton';
import { SegmentedControl } from '../inputs/SegmentedControl';

const LABEL: Record<ThemeSetting, string> = { system: 'Tema: automático', light: 'Tema: claro', dark: 'Tema: oscuro' };
const ICON: Record<ThemeSetting, string> = { system: 'SunMoon', light: 'Sun', dark: 'Moon' };

/** Icon button that cycles automático → claro → oscuro. */
export function ThemeToggle({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const theme = useSettings((s) => s.theme);
  const cycle = useSettings((s) => s.cycleTheme);
  return <IconButton size={size} label={`${LABEL[theme]} (toca para cambiar)`} icon={ICON[theme]} onClick={cycle} />;
}

/** Three-way selector for the settings screen. */
export function ThemeSelect({ className }: { className?: string }) {
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  return (
    <SegmentedControl<ThemeSetting>
      aria-label="Tema"
      className={className}
      value={theme}
      onValueChange={setTheme}
      options={[
        { value: 'system', label: 'Auto', icon: 'SunMoon' },
        { value: 'light', label: 'Claro', icon: 'Sun' },
        { value: 'dark', label: 'Oscuro', icon: 'Moon' },
      ]}
    />
  );
}
