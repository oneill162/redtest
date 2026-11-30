/** Helpers shared by command implementations. */
import type { CommandContext } from '../types';

export interface OptSpec {
  /** Single-letter options without argument. */
  flags?: string;
  /** Single-letter options that take an argument (`-c 4` or `-c4`). */
  values?: string;
  longFlags?: string[];
  longValues?: string[];
}
export interface ParsedOpts {
  flags: Set<string>;
  values: Map<string, string>;
  rest: string[];
  /** Real-tool wording, e.g. "invalid option -- 'x'". */
  error?: string;
}

/** getopt-like parser: bundles (`-tuln`), attached values (`-c4`), `--long[=value]`, `--` terminator. */
export function parseOpts(args: string[], spec: OptSpec): ParsedOpts {
  const out: ParsedOpts = { flags: new Set(), values: new Map(), rest: [] };
  const flags = spec.flags ?? '';
  const values = spec.values ?? '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      out.rest.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--') && a.length > 2) {
      const [name, inline] = a.slice(2).split(/=(.*)/s, 2);
      if (spec.longFlags?.includes(name)) out.flags.add(name);
      else if (spec.longValues?.includes(name)) {
        const v = inline ?? args[++i];
        if (v === undefined) return { ...out, error: `option '--${name}' requires an argument` };
        out.values.set(name, v);
      } else return { ...out, error: `unrecognized option '--${name}'` };
      continue;
    }
    if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (flags.includes(ch)) out.flags.add(ch);
        else if (values.includes(ch)) {
          const attached = a.slice(j + 1);
          const v = attached !== '' ? attached : args[++i];
          if (v === undefined) return { ...out, error: `option requires an argument -- '${ch}'` };
          out.values.set(ch, v);
          break;
        } else return { ...out, error: `invalid option -- '${ch}'` };
      }
      continue;
    }
    out.rest.push(a);
  }
  return out;
}

/** Prints a usage error the way utilities do and returns the exit code. */
export function badOption(ctx: CommandContext, error: string, hint?: string): number {
  ctx.stderr.print(`${ctx.argv[0]}: ${error}`);
  if (hint) ctx.stderr.print(hint);
  return 2;
}

/** Names of the configured hosts (hosts table) for completion. */
export function knownHostNames(ctx: { host: { device(): { config: { hosts: { name: string }[] } } } }): string[] {
  return ctx.host.device().config.hosts.map((h) => h.name);
}

export function isInt(text: string): boolean {
  return /^\d+$/.test(text);
}
