export type LinuxCategory = 'files' | 'text' | 'permissions' | 'users' | 'processes' | 'services' | 'packages' | 'storage' | 'networking' | 'logs' | 'archives' | 'ssh' | 'system';

export interface LinuxFlag {
  flag: string;
  /** Spanish description. */
  description: string;
}

export interface LinuxExample {
  command: string;
  /** Spanish explanation. */
  explanation: string;
}

export interface LinuxCommand {
  name: string;
  category: LinuxCategory;
  /** Spanish one-line purpose. */
  purpose: string;
  flags: LinuxFlag[];
  examples: LinuxExample[];
  /** Spanish warning for destructive or risky commands. */
  danger?: string;
  related: string[];
  /** Extra Spanish/English search words ("espacio en disco", "disk space"). */
  keywords: string[];
}

type F = [string, string];
type E = [string, string];
interface Opts {
  danger?: string;
  kw?: string;
}

/** Compact constructor used by the datasets. */
export function cmd(name: string, category: LinuxCategory, purpose: string, flags: F[], examples: E[], related: string[], opts: Opts = {}): LinuxCommand {
  return {
    name,
    category,
    purpose,
    flags: flags.map(([flag, description]) => ({ flag, description })),
    examples: examples.map(([command, explanation]) => ({ command, explanation })),
    related,
    keywords: opts.kw ? opts.kw.split('|').map((s) => s.trim()).filter(Boolean) : [],
    ...(opts.danger ? { danger: opts.danger } : {}),
  };
}
