import { describe, expect, it } from 'vitest';
import {
  COMMON_UMASKS,
  PERMISSION_PRESETS,
  applyChmod,
  checkAccess,
  describePermissions,
  modeFromBits,
  octalToSymbolic,
  parseMode,
  parseOctalMode,
  parseSymbolicMode,
  resolveClass,
  symbolicToOctal,
  umaskForMode,
  umaskToDefaults,
} from './permissions';
import type { ChmodOptions } from './permissions';

function value<T>(r: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.message}`);
  return r.value;
}
function code(r: { ok: boolean; error?: { code: string } }): string {
  return r.ok ? 'ok' : (r.error?.code ?? '?');
}
const sym = (octal: string) => value(parseOctalMode(octal)).symbolic;
const chmod = (mode: string, expr: string, options?: ChmodOptions) => value(applyChmod(mode, expr, options)).after.octal;

describe('parseOctalMode', () => {
  it('parses three-digit modes', () => {
    const m = value(parseOctalMode('755'));
    expect(m.bits).toBe(0o755);
    expect(m.octal).toBe('0755');
    expect(m.octalShort).toBe('755');
    expect(m.symbolic).toBe('rwxr-xr-x');
    expect(m.user).toEqual({ read: true, write: true, execute: true });
    expect(m.group).toEqual({ read: true, write: false, execute: true });
    expect(m.other).toEqual({ read: true, write: false, execute: true });
    expect(m.setuid || m.setgid || m.sticky).toBe(false);
  });
  it('renders every combination of a digit', () => {
    expect(sym('000')).toBe('---------');
    expect(sym('124')).toBe('--x-w-r--');
    expect(sym('356')).toBe('-wxr-xrw-');
    expect(sym('777')).toBe('rwxrwxrwx');
    expect(sym('644')).toBe('rw-r--r--');
    expect(sym('640')).toBe('rw-r-----');
  });
  it('renders special bits (lowercase with x, uppercase without)', () => {
    expect(sym('4755')).toBe('rwsr-xr-x');
    expect(sym('4644')).toBe('rwSr--r--');
    expect(sym('2775')).toBe('rwxrwsr-x');
    expect(sym('2644')).toBe('rw-r-Sr--');
    expect(sym('1777')).toBe('rwxrwxrwt');
    expect(sym('1776')).toBe('rwxrwxrwT');
    expect(sym('7777')).toBe('rwsrwsrwt');
    expect(sym('6000')).toBe('--S--S---');
    const m = value(parseOctalMode('4755'));
    expect(m.setuid).toBe(true);
    expect(m.octalShort).toBe('4755');
  });
  it('accepts numbers, leading zeros and short modes', () => {
    expect(value(parseOctalMode(644)).symbolic).toBe('rw-r--r--');
    expect(value(parseOctalMode('0644')).octalShort).toBe('644');
    expect(value(parseOctalMode('7')).octal).toBe('0007');
    expect(value(parseOctalMode(' 600 ')).octal).toBe('0600');
  });
  it('rejects invalid octal with precise messages', () => {
    expect(code(parseOctalMode(''))).toBe('empty');
    expect(code(parseOctalMode('75a'))).toBe('invalid-octal');
    expect(code(parseOctalMode('77777'))).toBe('invalid-octal');
    const r = parseOctalMode('789');
    expect(r.ok === false && r.error.message).toMatch(/8 y 9 no existen/);
    expect(code(parseOctalMode('-755'))).toBe('invalid-octal');
  });
});

describe('parseSymbolicMode', () => {
  it('parses nine characters', () => {
    expect(value(parseSymbolicMode('rwxr-xr-x')).mode.octal).toBe('0755');
    expect(value(parseSymbolicMode('rw-------')).mode.octal).toBe('0600');
    expect(value(parseSymbolicMode('---------')).mode.octal).toBe('0000');
  });
  it('parses ls -l strings with the type and trailing markers', () => {
    const file = value(parseSymbolicMode('-rw-r--r--'));
    expect(file.mode.octal).toBe('0644');
    expect(file.kind).toBe('file');
    const dir = value(parseSymbolicMode('drwxrwxrwt'));
    expect(dir.mode.octal).toBe('1777');
    expect(dir.kind).toBe('directory');
    expect(value(parseSymbolicMode('drwxr-xr-x.')).mode.octal).toBe('0755');
    expect(value(parseSymbolicMode('-rw-r--r--+')).mode.octal).toBe('0644');
    const link = value(parseSymbolicMode('lrwxrwxrwx'));
    expect(link.typeChar).toBe('l');
    expect(link.kind).toBeNull();
  });
  it('parses special letters', () => {
    expect(value(parseSymbolicMode('rwsr-xr-x')).mode.octal).toBe('4755');
    expect(value(parseSymbolicMode('rwSr--r--')).mode.octal).toBe('4644');
    expect(value(parseSymbolicMode('rwxrwsr-x')).mode.octal).toBe('2775');
    expect(value(parseSymbolicMode('rwxrwxrwT')).mode.octal).toBe('1776');
  });
  it('rejects malformed strings and says where', () => {
    expect(code(parseSymbolicMode(''))).toBe('empty');
    expect(code(parseSymbolicMode('rwx'))).toBe('invalid-symbolic');
    const q = parseSymbolicMode('rwxr-xr-q');
    expect(q.ok === false && q.error.message).toContain('posición 9');
    const first = parseSymbolicMode('xwrr-xr-x');
    expect(first.ok === false && first.error.message).toContain('posición 1');
    expect(code(parseSymbolicMode('rwtr-xr-x'))).toBe('invalid-symbolic');
    expect(code(parseSymbolicMode('rwxr-xr-s'))).toBe('invalid-symbolic');
    expect(code(parseSymbolicMode('zrwxr-xr-x'))).toBe('invalid-symbolic');
  });
  it('round-trips every one of the 4096 modes', () => {
    for (let bits = 0; bits <= 0o7777; bits++) {
      const m = modeFromBits(bits);
      expect(value(parseSymbolicMode(m.symbolic)).mode.bits).toBe(bits);
      expect(value(parseOctalMode(m.octal)).bits).toBe(bits);
    }
  });
  it('parseMode accepts both notations', () => {
    expect(value(parseMode('750')).symbolic).toBe('rwxr-x---');
    expect(value(parseMode('rwxr-x---')).octal).toBe('0750');
    expect(value(parseMode(modeFromBits(0o644))).octal).toBe('0644');
  });
});

describe('conversions with steps', () => {
  it('octal → symbolic, one step per digit', () => {
    const c = value(octalToSymbolic('754'));
    expect(c.from).toBe('754');
    expect(c.to).toBe('rwxr-xr--');
    expect(c.steps).toHaveLength(4);
    expect(c.steps[0].formula).toBe('4 (r) + 2 (w) + 1 (x) = 7');
    expect(c.steps[0].result).toBe('rwx');
    expect(c.steps[1].formula).toBe('4 (r) + 1 (x) = 5');
    expect(c.steps[2].formula).toBe('4 (r) = 4');
    expect(c.steps[2].result).toBe('r--');
    expect(c.steps[3].result).toBe('rwxr-xr--');
  });
  it('octal → symbolic with special bits', () => {
    const c = value(octalToSymbolic('2775'));
    expect(c.to).toBe('rwxrwsr-x');
    expect(c.steps[0].title).toContain('bits especiales');
    expect(c.steps[0].result).toBe('setgid');
    expect(value(octalToSymbolic('6755')).steps[0].result).toBe('setuid y setgid');
    expect(value(octalToSymbolic('600')).steps[1].formula).toBe('0 (ningún permiso)');
  });
  it('symbolic → octal', () => {
    const c = value(symbolicToOctal('rwxr-x---'));
    expect(c.to).toBe('750');
    expect(c.steps.map((s) => s.result)).toEqual(['7', '5', '0', '750']);
    const d = value(symbolicToOctal('drwxrwsr-x'));
    expect(d.to).toBe('2775');
    expect(d.steps[0].title).toMatch(/Ignora el primer carácter/);
    expect(d.steps[d.steps.length - 2].formula).toBe('2 (setgid) = 2');
  });
  it('propagates errors', () => {
    expect(code(octalToSymbolic('999'))).toBe('invalid-octal');
    expect(code(symbolicToOctal('rwx'))).toBe('invalid-symbolic');
  });
});

describe('describePermissions', () => {
  it('explains a file', () => {
    const d = value(describePermissions('640', 'file'));
    expect(d.title).toBe('0640 (rw-r-----) en un archivo');
    const [user, group, other] = d.classes;
    expect(user.can).toEqual(['leer el contenido', 'modificar el contenido']);
    expect(user.cannot).toEqual(['ejecutarlo como programa o script']);
    expect(user.text).toMatch(/^Propietario \(user\): puede leer el contenido y modificar el contenido, pero no puede ejecutarlo/);
    expect(group.can).toEqual(['leer el contenido']);
    expect(group.digit).toBe(4);
    expect(other.text).toBe('Otros (other): no tiene ningún permiso sobre el archivo.');
    expect(d.warnings).toEqual([]);
  });
  it('explains a directory differently', () => {
    const d = value(describePermissions('750', 'directory'));
    const [user, group, other] = d.classes;
    expect(user.can).toEqual(['listar el contenido (ls)', 'entrar (cd) y acceder a los archivos de dentro', 'crear, borrar y renombrar archivos dentro']);
    expect(user.cannot).toEqual([]);
    expect(group.can).toEqual(['listar el contenido (ls)', 'entrar (cd) y acceder a los archivos de dentro']);
    expect(group.cannot).toEqual(['crear, borrar ni renombrar archivos dentro']);
    expect(other.can).toEqual([]);
  });
  it('explains the odd directory combinations', () => {
    const rOnly = value(describePermissions('744', 'directory')).classes[2];
    expect(rOnly.can).toEqual(['ver los nombres de los archivos (ls), pero no sus detalles']);
    const wNoX = value(describePermissions('760', 'directory')).classes[1];
    expect(wNoX.text).toContain('w no sirve de nada sin x');
    const xOnly = value(describePermissions('711', 'directory')).classes[2];
    expect(xOnly.text).toContain('si conoce su nombre exacto');
  });
  it('describes special bits by kind', () => {
    const dir = value(describePermissions('2775', 'directory'));
    expect(dir.special.find((s) => s.bit === 'setgid')).toMatchObject({ active: true });
    expect(dir.special.find((s) => s.bit === 'setgid')?.text).toContain('heredan el group');
    expect(dir.special.find((s) => s.bit === 'setuid')?.text).toContain('no tiene efecto');
    const file = value(describePermissions('4755', 'file'));
    expect(file.special.find((s) => s.bit === 'setuid')?.text).toContain('identidad del owner');
    expect(file.warnings.some((w) => w.includes('setuid'))).toBe(true);
    const tmp = value(describePermissions('1777', 'directory'));
    expect(tmp.special.find((s) => s.bit === 'sticky')?.active).toBe(true);
    expect(tmp.classes[2].text).toContain('sticky bit');
    expect(tmp.warnings).toEqual([]);
  });
  it('warns about dangerous or odd modes', () => {
    expect(value(describePermissions('777', 'file')).warnings).toHaveLength(2);
    const dir = value(describePermissions('777', 'directory')).warnings;
    expect(dir.some((w) => w.includes('sticky bit'))).toBe(true);
    expect(value(describePermissions('646', 'file')).warnings.some((w) => w.includes('other tiene w'))).toBe(true);
    expect(value(describePermissions('4644', 'file')).warnings.some((w) => w.includes('"S" mayúscula'))).toBe(true);
    expect(value(describePermissions('047', 'file')).warnings.some((w) => w.includes('El owner tiene menos permisos'))).toBe(true);
    expect(value(describePermissions('705', 'file')).warnings.some((w) => w.includes('El group tiene menos permisos'))).toBe(true);
  });
  it('validates input', () => {
    expect(code(describePermissions('999', 'file'))).toBe('invalid-octal');
    expect(code(describePermissions('644', 'socket' as never))).toBe('invalid-kind');
  });
});

describe('checkAccess / resolveClass', () => {
  it('answers who can do what on files', () => {
    expect(value(checkAccess({ mode: '644', kind: 'file', as: 'other', action: 'read' })).allowed).toBe(true);
    const w = value(checkAccess({ mode: '644', kind: 'file', as: 'other', action: 'write' }));
    expect(w.allowed).toBe(false);
    expect(w.requires).toBe('w');
    expect(w.has).toBe('r--');
    expect(w.explanation).toMatch(/^No\./);
    expect(value(checkAccess({ mode: '750', kind: 'file', as: 'group', action: 'execute' })).allowed).toBe(true);
    const x = value(checkAccess({ mode: '711', kind: 'file', as: 'other', action: 'execute' }));
    expect(x.allowed).toBe(true);
    expect(x.condition).toContain('script');
  });
  it('answers who can do what on directories', () => {
    const del = value(checkAccess({ mode: '750', kind: 'directory', as: 'group', action: 'delete' }));
    expect(del.allowed).toBe(false);
    expect(del.requires).toBe('w + x');
    expect(value(checkAccess({ mode: '770', kind: 'directory', as: 'group', action: 'create' })).allowed).toBe(true);
    expect(value(checkAccess({ mode: '760', kind: 'directory', as: 'group', action: 'create' })).allowed).toBe(false);
    expect(value(checkAccess({ mode: '751', kind: 'directory', as: 'other', action: 'enter' })).allowed).toBe(true);
    expect(value(checkAccess({ mode: '751', kind: 'directory', as: 'other', action: 'list' })).allowed).toBe(false);
    const sticky = value(checkAccess({ mode: '1777', kind: 'directory', as: 'other', action: 'delete' }));
    expect(sticky.allowed).toBe(true);
    expect(sticky.condition).toContain('sticky bit');
    expect(value(checkAccess({ mode: '1777', kind: 'directory', as: 'user', action: 'delete' })).condition).toBeNull();
  });
  it('rejects actions that do not match the kind', () => {
    expect(code(checkAccess({ mode: '644', kind: 'file', as: 'user', action: 'list' }))).toBe('invalid-action');
    expect(code(checkAccess({ mode: '755', kind: 'directory', as: 'user', action: 'execute' }))).toBe('invalid-action');
    expect(code(checkAccess({ mode: 'zzz', kind: 'file', as: 'user', action: 'read' }))).toBe('invalid-symbolic');
  });
  it('resolves the class: owner first, then group, then other', () => {
    const base = { fileOwner: 'ana', fileGroup: 'soporte' };
    expect(resolveClass({ user: 'ana', userGroups: ['ana', 'soporte'], ...base }).class).toBe('user');
    expect(resolveClass({ user: 'luis', userGroups: ['luis', 'soporte'], ...base }).class).toBe('group');
    expect(resolveClass({ user: 'eva', userGroups: ['eva'], ...base }).class).toBe('other');
    expect(resolveClass({ user: 'root', userGroups: ['root'], ...base }).class).toBe('root');
  });
});

describe('applyChmod — symbolic', () => {
  it('applies u+x,g-w,o=r clause by clause', () => {
    const r = value(applyChmod('664', 'u+x,g-w,o=r'));
    expect(r.before.octal).toBe('0664');
    expect(r.after.octal).toBe('0744');
    expect(r.after.symbolic).toBe('rwxr--r--');
    expect(r.clauses.map((c) => [c.clause, c.after.octal, c.changed])).toEqual([
      ['u+x', '0764', true],
      ['g-w', '0744', true],
      ['o=r', '0744', false],
    ]);
    expect(r.clauses[0].description).toBe('Añade execute (x) a user');
    expect(r.clauses[1].description).toBe('Quita write (w) a group');
    expect(r.clauses[2].description).toBe('Deja a other exactamente con read (r)');
    expect(r.steps).toHaveLength(5);
    expect(r.command).toBe('chmod u+x,g-w,o=r archivo');
  });
  it('handles a, multiple classes and multiple operators', () => {
    expect(chmod('644', 'a+x')).toBe('0755');
    expect(chmod('755', 'go-rwx')).toBe('0700');
    expect(chmod('777', 'u=rw,go=r')).toBe('0644');
    expect(chmod('755', 'o=')).toBe('0750');
    expect(chmod('600', 'u+x-w')).toBe('0500');
    expect(chmod('000', 'ug=rw')).toBe('0660');
  });
  it('copies permissions from another class', () => {
    expect(chmod('750', 'g=u')).toBe('0770');
    expect(chmod('640', 'o=g')).toBe('0644');
    expect(chmod('751', 'g-o')).toBe('0741');
  });
  it('respects the umask when no class is given', () => {
    expect(chmod('644', '+x')).toBe('0755');
    // +w with umask 022 only reaches user
    expect(chmod('444', '+w')).toBe('0644');
    expect(chmod('444', '+w', { umask: '000' })).toBe('0666');
    expect(chmod('444', '+w', { umask: '002' })).toBe('0664');
    // "=rw" clears everything and sets rw minus the umask
    expect(chmod('777', '=rw')).toBe('0644');
    const r = value(applyChmod('444', '+w'));
    expect(r.notes.some((n) => n.includes('umask'))).toBe(true);
  });
  it('X adds execute only to directories or files that already have some x', () => {
    expect(chmod('600', 'a+rX')).toBe('0644');
    expect(chmod('700', 'a+rX')).toBe('0755');
    expect(chmod('600', 'a+rX', { kind: 'directory' })).toBe('0755');
    expect(chmod('640', 'g+X')).toBe('0640');
  });
  it('sets and clears special bits only where they make sense', () => {
    expect(chmod('755', 'u+s')).toBe('4755');
    expect(chmod('775', 'g+s', { kind: 'directory' })).toBe('2775');
    expect(chmod('777', '+t', { kind: 'directory' })).toBe('1777');
    expect(chmod('777', 'o+t', { kind: 'directory' })).toBe('1777');
    expect(chmod('777', 'a+t', { kind: 'directory' })).toBe('1777');
    expect(chmod('755', 'u+t')).toBe('0755');
    expect(chmod('755', 'o+s')).toBe('0755');
    expect(chmod('755', 'a+s')).toBe('6755');
    expect(chmod('4755', 'u-s')).toBe('0755');
    expect(chmod('1777', 'o-t', { kind: 'directory' })).toBe('0777');
    // removing x keeps the setuid bit, shown as capital S
    expect(value(applyChmod('4755', 'u-x')).after.symbolic).toBe('rwSr-xr-x');
  });
  it('"=" clears setuid/setgid on files but keeps them on directories (GNU chmod)', () => {
    expect(chmod('4755', 'u=rwx')).toBe('0755');
    expect(chmod('2775', 'g=rx')).toBe('0755');
    expect(chmod('2775', 'g=rx', { kind: 'directory' })).toBe('2755');
    expect(chmod('2775', 'g=rxs', { kind: 'directory' })).toBe('2755');
    expect(chmod('2775', 'g-s', { kind: 'directory' })).toBe('0775');
    // sticky is not protected: o= clears it
    expect(chmod('1777', 'o=rx', { kind: 'directory' })).toBe('0775');
    const r = value(applyChmod('2775', 'g=rx', { kind: 'directory' }));
    expect(r.notes.some((n) => n.includes('conserva setuid y setgid'))).toBe(true);
  });
  it('rejects malformed expressions with precise messages', () => {
    expect(code(applyChmod('644', ''))).toBe('empty');
    const noOp = applyChmod('644', 'u');
    expect(noOp.ok === false && noOp.error.message).toContain('le falta el operador');
    const badPerm = applyChmod('644', 'u+z');
    expect(badPerm.ok === false && badPerm.error.message).toContain('"z"');
    const badWho = applyChmod('644', 'x+r');
    expect(badWho.ok === false && badWho.error.message).toContain('"x"');
    expect(code(applyChmod('644', 'u+x,,g-w'))).toBe('invalid-expression');
    expect(code(applyChmod('644', 'u+'))).toBe('invalid-expression');
    expect(code(applyChmod('644', 'u+x', { umask: '99' }))).toBe('invalid-umask');
    expect(code(applyChmod('abc', 'u+x'))).toBe('invalid-symbolic');
    expect(code(applyChmod('644', 'u+x', { kind: 'pipe' as never }))).toBe('invalid-kind');
  });
});

describe('applyChmod — octal', () => {
  it('sets the whole mode', () => {
    expect(chmod('644', '755')).toBe('0755');
    expect(chmod('644', '4755')).toBe('4755');
    expect(chmod('4755', '755')).toBe('0755');
    expect(chmod('1777', '755', { kind: 'directory' })).toBe('0755');
  });
  it('keeps setgid on a directory unless five digits are used (GNU chmod)', () => {
    const r = value(applyChmod('2775', '755', { kind: 'directory' }));
    expect(r.after.octal).toBe('2755');
    expect(r.notes[0]).toContain('conserva setgid');
    expect(r.notes[0]).toContain('chmod 00755');
    expect(chmod('2775', '00755', { kind: 'directory' })).toBe('0755');
    expect(chmod('2775', '755', { kind: 'file' })).toBe('0755');
  });
  it('rejects bad octal', () => {
    expect(code(applyChmod('644', '999'))).toBe('invalid-expression');
    expect(code(applyChmod('644', '777777'))).toBe('invalid-expression');
  });
});

describe('umask', () => {
  it('computes default modes (022 → files 644, directories 755)', () => {
    const u = value(umaskToDefaults('022'));
    expect(u.umask).toBe('0022');
    expect(u.file.octalShort).toBe('644');
    expect(u.directory.octalShort).toBe('755');
    expect(u.symbolic).toBe('u=rwx,g=rx,o=rx');
    expect(u.steps).toHaveLength(3);
    expect(u.steps[1].formula).toBe('110 110 110 AND NOT 000 010 010 = 110 100 100');
    expect(u.notes).toHaveLength(1);
  });
  it('covers the usual values', () => {
    const table = ['002', '027', '077', '000'].map((m) => {
      const u = value(umaskToDefaults(m));
      return [m, u.file.octalShort, u.directory.octalShort];
    });
    expect(table).toEqual([
      ['002', '664', '775'],
      ['027', '640', '750'],
      ['077', '600', '700'],
      ['000', '666', '777'],
    ]);
    expect(value(umaskToDefaults('077')).symbolic).toBe('u=rwx,g=,o=');
    expect(value(umaskToDefaults('0022')).file.octalShort).toBe('644');
    expect(value(umaskToDefaults(22)).file.octalShort).toBe('644');
  });
  it('removes bits instead of subtracting (033 → files 644, not 633)', () => {
    const u = value(umaskToDefaults('033'));
    expect(u.file.octalShort).toBe('644');
    expect(u.directory.octalShort).toBe('744');
    expect(u.notes.some((n) => n.includes('restar'))).toBe(true);
  });
  it('finds the umask for a target mode', () => {
    const u = value(umaskForMode('750'));
    expect(u.umask).toBe('0027');
    expect(u.file.octalShort).toBe('640');
  });
  it('agrees with the preset table', () => {
    for (const p of COMMON_UMASKS) {
      const u = value(umaskToDefaults(p.umask));
      expect([u.file.octalShort, u.directory.octalShort]).toEqual([p.files, p.directories]);
    }
  });
  it('rejects invalid umasks', () => {
    expect(code(umaskToDefaults(''))).toBe('empty');
    expect(code(umaskToDefaults('8'))).toBe('invalid-umask');
    expect(code(umaskToDefaults('02222'))).toBe('invalid-umask');
    expect(code(umaskToDefaults('rw'))).toBe('invalid-umask');
  });
});

describe('presets', () => {
  it('includes the required presets with matching symbolic forms', () => {
    const byOctal = Object.fromEntries(PERMISSION_PRESETS.map((p) => [p.octal, p.symbolic]));
    expect(byOctal).toMatchObject({
      '644': 'rw-r--r--',
      '600': 'rw-------',
      '755': 'rwxr-xr-x',
      '700': 'rwx------',
      '750': 'rwxr-x---',
      '664': 'rw-rw-r--',
      '1777': 'rwxrwxrwt',
      '2775': 'rwxrwsr-x',
    });
    for (const p of PERMISSION_PRESETS) {
      expect(p.whenToUse.length).toBeGreaterThan(20);
      expect(p.example.length).toBeGreaterThan(5);
    }
    expect(PERMISSION_PRESETS.find((p) => p.octal === '777')?.caution).toBeTruthy();
  });
});
