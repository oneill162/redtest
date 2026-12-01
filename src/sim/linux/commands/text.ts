/** Minimal grep, head, tail and wc for pipelines. The filesystem phase replaces them with full versions. */
import { getFilesystemPort, registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { badOption, parseOpts } from './util';

/** Input texts: stdin, or the files named (through the filesystem port once it exists). */
function inputs(ctx: CommandContext, files: string[], who: string): { name: string; text: string }[] | null {
  if (files.length === 0) {
    if (ctx.stdin === null) {
      ctx.stderr.print(`${who}: no se recibió entrada; úsalo después de una tubería (comando | ${who} …)`);
      return null;
    }
    return [{ name: '(standard input)', text: ctx.stdin }];
  }
  const port = getFilesystemPort();
  const out: { name: string; text: string }[] = [];
  for (const f of files) {
    if (!port) {
      ctx.stderr.print(`${who}: ${f}: No such file or directory`);
      return null;
    }
    const r = port.readFile(ctx, f);
    if (!r.ok) {
      ctx.stderr.print(`${who}: ${f}: ${r.error}`);
      return null;
    }
    out.push({ name: f, text: r.content });
  }
  return out;
}

const lines = (text: string): string[] => {
  if (text === '') return [];
  const l = text.split('\n');
  if (l[l.length - 1] === '') l.pop();
  return l;
};

registerCommand({
  name: 'grep',
  summary: 'filtra las líneas que contienen un patrón (versión mínima, pensada para tuberías)',
  usage: 'grep [-i] [-v] [-n] [-c] [-E] [-F] [-w] [-o] [-A n] [-B n] [-C n] patrón [archivo…]',
  category: 'text',
  help: `-i ignora mayúsculas   -v invierte   -n numera líneas   -c cuenta   -E expresión regular extendida
-F texto literal   -w palabra completa   -o solo la parte que coincide   -A/-B/-C líneas de contexto
Termina con código 1 si no hay coincidencias.

EJEMPLOS
  ip addr | grep inet
  ss -tuln | grep -E ':(22|80)\\b'
  ping -c 3 10.0.0.1 | grep -c ttl`,
  run(ctx) {
    const parsed = parseOpts(ctx.argv.slice(1), { flags: 'ivncEFwoqrsHh', values: 'ABCme', longFlags: ['color', 'colour', 'line-buffered'] });
    if (parsed.error) return badOption(ctx, parsed.error, "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.");
    const f = parsed.flags;
    const patternText = parsed.values.get('e') ?? parsed.rest.shift();
    if (patternText === undefined) {
      ctx.stderr.print('Usage: grep [OPTION]... PATTERNS [FILE]...');
      ctx.stderr.print("Try 'grep --help' for more information.");
      return 2;
    }
    let source = f.has('F') ? patternText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : patternText;
    if (f.has('w')) source = `\\b(?:${source})\\b`;
    let re: RegExp;
    try {
      re = new RegExp(source, `${f.has('i') ? 'i' : ''}${f.has('o') ? 'g' : ''}`);
    } catch {
      ctx.stderr.print(`grep: Invalid regular expression`);
      return 2;
    }
    const src = inputs(ctx, parsed.rest, 'grep');
    if (!src) return 2;
    const ctxN = Number(parsed.values.get('C') ?? 0);
    const after = Number(parsed.values.get('A') ?? ctxN);
    const before = Number(parsed.values.get('B') ?? ctxN);
    let matched = 0;
    const multi = src.length > 1;
    for (const s of src) {
      const all = lines(s.text);
      const hit = all.map((l) => re.test(l) !== f.has('v'));
      const shown = new Set<number>();
      let count = 0;
      hit.forEach((h, idx) => {
        if (!h) return;
        count++;
        for (let k = Math.max(0, idx - before); k <= Math.min(all.length - 1, idx + after); k++) shown.add(k);
      });
      matched += count;
      if (f.has('q')) continue;
      const prefix = multi || f.has('H') ? `${s.name}:` : '';
      if (f.has('c')) {
        ctx.stdout.print(`${prefix}${count}`);
        continue;
      }
      let last = -2;
      for (const idx of [...shown].sort((a, b) => a - b)) {
        if ((before > 0 || after > 0) && last >= 0 && idx > last + 1) ctx.stdout.print('--');
        last = idx;
        const sep = hit[idx] ? ':' : '-';
        const num = f.has('n') ? `${idx + 1}${sep}` : '';
        if (f.has('o') && hit[idx] && !f.has('v')) {
          for (const m of all[idx].matchAll(new RegExp(re.source, `${re.flags.replace('g', '')}g`))) if (m[0] !== '') ctx.stdout.print(`${prefix}${num}${m[0]}`);
        } else ctx.stdout.print(`${prefix}${num}${all[idx]}`);
      }
    }
    return matched > 0 ? 0 : 1;
  },
});

function countArg(ctx: CommandContext, name: string): { n: number; rest: string[]; error?: number; fromStart?: boolean } {
  const raw = ctx.argv.slice(1);
  let n = 10;
  let fromStart = false;
  const rest: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    if (a === '-n') {
      const v = raw[++i] ?? '';
      if (v.startsWith('+')) fromStart = true;
      if (!/^[+-]?\d+$/.test(v)) {
        ctx.stderr.print(`${name}: invalid number of lines: ‘${v}’`);
        return { n, rest, error: 1 };
      }
      n = Math.abs(Number(v));
    } else if (/^-n[+-]?\d+$/.test(a)) {
      if (a.startsWith('-n+')) fromStart = true;
      n = Math.abs(Number(a.slice(2)));
    } else if (/^-\d+$/.test(a)) n = Number(a.slice(1));
    else if (a === '-q' || a === '-v' || a === '-f') continue;
    else if (a.startsWith('-') && a.length > 1) {
      ctx.stderr.print(`${name}: invalid option -- '${a.slice(1)}'`);
      return { n, rest, error: 1 };
    } else rest.push(a);
  }
  return { n, rest, fromStart };
}

registerCommand({
  name: 'head',
  summary: 'muestra las primeras líneas de la entrada (10 por defecto)',
  usage: 'head [-n N] [archivo…]',
  category: 'text',
  help: 'EJEMPLOS\n  ip route | head -n 3\n  ss -tuln | head -5',
  run(ctx) {
    const a = countArg(ctx, 'head');
    if (a.error) return a.error;
    const src = inputs(ctx, a.rest, 'head');
    if (!src) return 1;
    for (const s of src) {
      if (src.length > 1) ctx.stdout.print(`==> ${s.name} <==`);
      for (const l of lines(s.text).slice(0, a.n)) ctx.stdout.print(l);
    }
    return 0;
  },
});

registerCommand({
  name: 'tail',
  summary: 'muestra las últimas líneas de la entrada (10 por defecto)',
  usage: 'tail [-n N] [archivo…]',
  category: 'text',
  help: 'EJEMPLOS\n  ping -c 5 10.0.0.1 | tail -n 2\n  history | tail -5',
  run(ctx) {
    const a = countArg(ctx, 'tail');
    if (a.error) return a.error;
    const src = inputs(ctx, a.rest, 'tail');
    if (!src) return 1;
    for (const s of src) {
      if (src.length > 1) ctx.stdout.print(`==> ${s.name} <==`);
      const all = lines(s.text);
      for (const l of a.fromStart ? all.slice(Math.max(0, a.n - 1)) : a.n === 0 ? [] : all.slice(-a.n)) ctx.stdout.print(l);
    }
    return 0;
  },
});

registerCommand({
  name: 'wc',
  summary: 'cuenta líneas, palabras y caracteres',
  usage: 'wc [-l] [-w] [-c] [-m] [archivo…]',
  category: 'text',
  help: 'EJEMPLOS\n  ip -br addr | wc -l\n  ss -tuln | grep LISTEN | wc -l',
  run(ctx) {
    const parsed = parseOpts(ctx.argv.slice(1), { flags: 'lwcm' });
    if (parsed.error) return badOption(ctx, parsed.error);
    const src = inputs(ctx, parsed.rest, 'wc');
    if (!src) return 1;
    const f = parsed.flags;
    const all = f.size === 0;
    for (const s of src) {
      const cols: number[] = [];
      if (all || f.has('l')) cols.push(s.text === '' ? 0 : s.text.split('\n').length - (s.text.endsWith('\n') ? 1 : 0));
      if (all || f.has('w')) cols.push(s.text.split(/\s+/).filter(Boolean).length);
      if (all || f.has('c')) cols.push(Buffer.byteLength(s.text));
      if (f.has('m')) cols.push([...s.text].length);
      const named = parsed.rest.length > 0 ? ` ${s.name}` : '';
      ctx.stdout.print(`${cols.map((c) => (cols.length === 1 ? String(c) : String(c).padStart(7))).join(' ')}${named}`.trimStart());
    }
    return 0;
  },
});
