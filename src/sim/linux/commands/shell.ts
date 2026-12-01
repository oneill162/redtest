/** Shell builtins and information commands: echo, env, export, history, clear, exit, which, type, help, man, pwd… */
import { CATEGORY_TITLES, getCommand, listCommands, registerCommand } from '../registry';
import { commandHelpText, manPageText } from '../helptext';
import type { CommandCategory, CommandContext } from '../types';
import { parseOpts } from './util';

const BUILTINS = new Set(['echo', 'exit', 'logout', 'export', 'unset', 'history', 'type', 'pwd', 'cd', 'true', 'false', 'help', 'clear']);

function escapes(text: string): string {
  return text.replace(/\\(n|t|\\|a|r|e|0[0-7]{0,3}|x[0-9a-fA-F]{1,2}|c)/g, (_m, c: string) => {
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c === '\\') return '\\';
    if (c === 'a') return '\x07';
    if (c === 'r') return '\r';
    if (c === 'e') return '\x1b';
    if (c === 'c') return '';
    if (c[0] === 'x') return String.fromCharCode(parseInt(c.slice(1), 16));
    return String.fromCharCode(parseInt(c.slice(1) || '0', 8));
  });
}

registerCommand({
  name: 'echo',
  summary: 'imprime texto; sirve para ver variables ($PATH, $?) y alimentar tuberías',
  usage: 'echo [-n] [-e] texto…',
  category: 'shell',
  help: `-n no añade salto de línea    -e interpreta \\n y \\t

EJEMPLOS
  echo hola
  echo "Mi usuario es $USER"
  echo $?`,
  run(ctx) {
    let args = ctx.argv.slice(1);
    let newline = true;
    let interpret = false;
    while (args[0] && /^-[neE]+$/.test(args[0])) {
      if (args[0].includes('n')) newline = false;
      if (args[0].includes('e')) interpret = true;
      if (args[0].includes('E')) interpret = false;
      args = args.slice(1);
    }
    const text = args.join(' ');
    ctx.stdout.write(`${interpret ? escapes(text) : text}${newline ? '\n' : ''}`);
  },
});

registerCommand({
  name: 'env',
  aliases: ['printenv'],
  summary: 'muestra las variables de entorno o ejecuta un comando con variables extra',
  usage: 'env [VAR=valor …] [comando]   |   printenv [VARIABLE]',
  category: 'shell',
  help: `EJEMPLOS
  env
  printenv PATH
  env LANG=C date`,
  async run(ctx) {
    const args = ctx.argv.slice(1);
    if (ctx.argv[0] === 'printenv') {
      if (args.length === 0) {
        for (const k of Object.keys(ctx.env).sort()) ctx.stdout.print(`${k}=${ctx.env[k]}`);
        return 0;
      }
      let code = 0;
      for (const a of args) {
        if (ctx.env[a] !== undefined) ctx.stdout.print(ctx.env[a]);
        else code = 1;
      }
      return code;
    }
    const extra: Record<string, string> = {};
    let i = 0;
    for (; i < args.length; i++) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(args[i]);
      if (!m) break;
      extra[m[1]] = m[2];
    }
    if (i < args.length) return ctx.shell.execArgv(args.slice(i), { env: extra });
    for (const [k, v] of Object.entries({ ...ctx.env, ...extra })) ctx.stdout.print(`${k}=${v}`);
    return 0;
  },
});

registerCommand({
  name: 'export',
  summary: 'define una variable de entorno visible para los comandos que ejecutes',
  usage: 'export [NOMBRE[=valor] …]',
  category: 'shell',
  help: `Sin argumentos lista las variables exportadas.

EJEMPLOS
  export TARGET=192.168.1.1
  ping -c 1 $TARGET`,
  run(ctx) {
    const args = ctx.argv.slice(1).filter((a) => a !== '-p');
    if (args.length === 0) {
      for (const n of ctx.shell.exportedNames()) ctx.stdout.print(`declare -x ${n}="${ctx.shell.getVar(n) ?? ''}"`);
      return 0;
    }
    let code = 0;
    for (const a of args) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/s.exec(a);
      if (!m) {
        ctx.stderr.print(`bash: export: \`${a}': not a valid identifier`);
        code = 1;
        continue;
      }
      if (m[2] !== undefined) ctx.shell.setVar(m[1], m[2], true);
      else ctx.shell.markExported(m[1]);
    }
    return code;
  },
});

registerCommand({
  name: 'unset',
  summary: 'elimina una variable',
  usage: 'unset NOMBRE…',
  category: 'shell',
  help: 'EJEMPLOS\n  unset TARGET',
  run(ctx) {
    for (const a of ctx.argv.slice(1)) ctx.shell.unsetVar(a);
  },
});

registerCommand({
  name: 'history',
  summary: 'muestra o borra el historial de comandos del usuario',
  usage: 'history [N] [-c]',
  category: 'shell',
  help: `Repite comandos con !! (el último), !N (el número N) o !texto (el último que empiece así).

EJEMPLOS
  history 10
  sudo !!
  history -c`,
  run(ctx) {
    const args = ctx.argv.slice(1);
    if (args.includes('-c')) {
      ctx.shell.clearHistory();
      return 0;
    }
    const list = ctx.shell.history();
    const n = args[0] && /^\d+$/.test(args[0]) ? Number(args[0]) : list.length;
    if (args[0] && !/^\d+$/.test(args[0])) {
      ctx.stderr.print(`bash: history: ${args[0]}: numeric argument required`);
      return 1;
    }
    const start = Math.max(0, list.length - n);
    list.slice(start).forEach((line, i) => ctx.stdout.print(`${String(start + i + 1).padStart(5)}  ${line}`));
    return 0;
  },
});

registerCommand({
  name: 'clear',
  summary: 'limpia la pantalla del terminal',
  usage: 'clear',
  category: 'shell',
  path: '/usr/bin',
  help: 'EJEMPLOS\n  clear',
  run(ctx) {
    ctx.io.clear();
  },
});

for (const n of ['exit', 'logout']) {
  registerCommand({
    name: n,
    summary: 'cierra la sesión actual (o vuelve al usuario anterior tras su/sudo -i; en ssh regresa a tu shell)',
    usage: `${n} [código]`,
    category: 'shell',
    help: 'EJEMPLOS\n  exit',
    run(ctx) {
      ctx.shell.requestExit();
      const code = Number(ctx.argv[1] ?? 0);
      return Number.isFinite(code) ? code & 255 : 2;
    },
  });
}

registerCommand({
  name: 'true',
  summary: 'no hace nada y termina con éxito (código 0)',
  usage: 'true',
  category: 'shell',
  hidden: true,
  help: 'Útil en condiciones: comando && true',
  run: () => 0,
});
registerCommand({
  name: 'false',
  summary: 'no hace nada y termina con error (código 1)',
  usage: 'false',
  category: 'shell',
  hidden: true,
  help: 'Útil para probar || y $?',
  run: () => 1,
});

registerCommand({
  name: 'pwd',
  summary: 'muestra el directorio actual',
  usage: 'pwd',
  category: 'shell',
  help: 'EJEMPLOS\n  pwd',
  run(ctx) {
    ctx.stdout.print(ctx.shell.cwd());
  },
});

registerCommand({
  name: 'which',
  summary: 'muestra la ruta del ejecutable de un comando',
  usage: 'which COMANDO…',
  category: 'shell',
  help: 'EJEMPLOS\n  which ping\n  which ip',
  run(ctx) {
    let code = 0;
    for (const a of ctx.argv.slice(1)) {
      const c = getCommand(a);
      if (c && !BUILTINS.has(c.name)) ctx.stdout.print(`${c.path ?? '/usr/bin'}/${a}`);
      else code = 1;
    }
    return code;
  },
});

registerCommand({
  name: 'type',
  summary: 'indica si un nombre es un comando interno de la shell o un programa',
  usage: 'type COMANDO…',
  category: 'shell',
  help: 'EJEMPLOS\n  type cd\n  type ping',
  run(ctx) {
    let code = 0;
    for (const a of ctx.argv.slice(1)) {
      const c = getCommand(a);
      if (c && BUILTINS.has(c.name)) ctx.stdout.print(`${a} is a shell builtin`);
      else if (c) ctx.stdout.print(`${a} is ${c.path ?? '/usr/bin'}/${a}`);
      else {
        ctx.stderr.print(`bash: type: ${a}: not found`);
        code = 1;
      }
    }
    return code;
  },
});

// ───────────── help and man
function helpOverview(ctx: CommandContext): void {
  const o = ctx.stdout;
  o.print('RedLab Linux: comandos disponibles');
  o.print('');
  o.print('Escribe "COMANDO --help" para el detalle de uno, o "man COMANDO" para la página completa.');
  o.print('Tab completa nombres de comandos, interfaces y hosts. Con sudo ejecutas como root.');
  const groups = new Map<CommandCategory, ReturnType<typeof listCommands>>();
  for (const c of listCommands()) {
    const cat = c.category ?? 'system';
    groups.set(cat, [...(groups.get(cat) ?? []), c]);
  }
  for (const cat of Object.keys(CATEGORY_TITLES) as CommandCategory[]) {
    const list = groups.get(cat);
    if (!list?.length) continue;
    o.print('');
    o.print(`${CATEGORY_TITLES[cat]}:`);
    for (const c of list) o.print(`  ${c.name.padEnd(13)} ${c.summary}`);
  }
  o.print('');
  o.print('Shell: tuberías (cmd1 | cmd2), && y ||, ;, variables ($VAR, $?), comillas, !! y history.');
}

registerCommand({
  name: 'help',
  summary: 'lista los comandos disponibles con su descripción',
  usage: 'help [COMANDO]',
  category: 'shell',
  help: 'EJEMPLOS\n  help\n  help ping',
  run(ctx) {
    const name = ctx.argv[1];
    if (!name) {
      helpOverview(ctx);
      return 0;
    }
    const c = getCommand(name);
    if (!c) {
      ctx.stderr.print(`bash: help: no help topics match \`${name}'.  Try \`help help' or \`man -k ${name}' or \`info ${name}'.`);
      return 1;
    }
    ctx.stdout.print(commandHelpText(c));
    return 0;
  },
  complete: ({ argv }) => (argv.length === 1 ? listCommands().map((c) => c.name) : []),
});

registerCommand({
  name: 'man',
  summary: 'abre la página de manual de un comando (en español)',
  usage: 'man COMANDO',
  category: 'shell',
  help: `Se abre en un visor de solo lectura. Es el mismo contenido que COMANDO --help, con formato de manual.

EJEMPLOS
  man ping
  man ip`,
  async run(ctx) {
    const parsed = parseOpts(ctx.argv.slice(1), { flags: 'k' });
    const name = parsed.rest[0];
    if (!name) {
      ctx.stderr.print('What manual page do you want?');
      ctx.stderr.print("For example, try 'man man'.");
      return 1;
    }
    const c = getCommand(name);
    if (!c) {
      ctx.stderr.print(`No manual entry for ${name}`);
      return 16;
    }
    const text = manPageText(c);
    if (ctx.interactive) await ctx.io.openEditor({ title: `man ${c.name}`, content: text, readOnly: true });
    else ctx.stdout.print(text);
    return 0;
  },
  complete: ({ argv }) => (argv.length === 1 ? listCommands().map((c) => c.name) : []),
});
