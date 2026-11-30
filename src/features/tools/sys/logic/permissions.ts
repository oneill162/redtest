/**
 * Linux permissions: octal ↔ symbolic (with setuid, setgid and sticky), Spanish explanations for files versus
 * directories, `chmod` simulation (symbolic and octal, following GNU coreutils rules), umask and common presets.
 */
import { joinList } from './format';
import { fail, ok } from './result';
import type { Result, Step } from './result';

export type PermissionClass = 'user' | 'group' | 'other';
export type TargetKind = 'file' | 'directory';

export interface PermissionTriad {
  read: boolean;
  write: boolean;
  execute: boolean;
}

export interface PermissionMode {
  /** 12-bit value: special (setuid 4, setgid 2, sticky 1) + user + group + other. */
  bits: number;
  /** Always four digits: "0755", "4755", "1777". */
  octal: string;
  /** Three digits when there are no special bits ("755"), four otherwise ("4755"). */
  octalShort: string;
  /** Nine characters as printed by `ls -l` without the type: "rwxr-xr-x", "rwsr-xr-x", "rwxrwxrwt". */
  symbolic: string;
  user: PermissionTriad;
  group: PermissionTriad;
  other: PermissionTriad;
  setuid: boolean;
  setgid: boolean;
  sticky: boolean;
}

export type PermissionErrorCode =
  | 'empty'
  | 'invalid-octal'
  | 'invalid-symbolic'
  | 'invalid-expression'
  | 'invalid-umask'
  | 'invalid-kind'
  | 'invalid-action';

const S_ISUID = 0o4000;
const S_ISGID = 0o2000;
const S_ISVTX = 0o1000;
const ALL_BITS = 0o7777;

const CLASS_SHIFT: Record<PermissionClass, number> = { user: 6, group: 3, other: 0 };
export const PERMISSION_CLASSES: readonly PermissionClass[] = ['user', 'group', 'other'];

/** Spanish labels; the English class name stays visible because it is what `chmod` uses (u, g, o). */
export const CLASS_LABELS: Readonly<Record<PermissionClass, { label: string; letter: 'u' | 'g' | 'o'; description: string }>> = {
  user: { label: 'Propietario (user)', letter: 'u', description: 'El usuario dueño del archivo (owner).' },
  group: { label: 'Grupo (group)', letter: 'g', description: 'Los usuarios que pertenecen al group del archivo.' },
  other: { label: 'Otros (other)', letter: 'o', description: 'Cualquier otro usuario del sistema.' },
};

function triad(bits: number, shift: number): PermissionTriad {
  const v = (bits >> shift) & 7;
  return { read: (v & 4) !== 0, write: (v & 2) !== 0, execute: (v & 1) !== 0 };
}

function symbolicOf(bits: number): string {
  const chars: string[] = [];
  for (const cls of PERMISSION_CLASSES) {
    const v = (bits >> CLASS_SHIFT[cls]) & 7;
    const special = cls === 'user' ? (bits & S_ISUID) !== 0 : cls === 'group' ? (bits & S_ISGID) !== 0 : (bits & S_ISVTX) !== 0;
    const x = (v & 1) !== 0;
    const low = cls === 'other' ? 't' : 's';
    chars.push(v & 4 ? 'r' : '-', v & 2 ? 'w' : '-', special ? (x ? low : low.toUpperCase()) : x ? 'x' : '-');
  }
  return chars.join('');
}

/** Builds a `PermissionMode` from its numeric value (only the low 12 bits are used). */
export function modeFromBits(bits: number): PermissionMode {
  const b = bits & ALL_BITS;
  const octal = b.toString(8).padStart(4, '0');
  return {
    bits: b,
    octal,
    octalShort: b > 0o777 ? octal : octal.slice(1),
    symbolic: symbolicOf(b),
    user: triad(b, 6),
    group: triad(b, 3),
    other: triad(b, 0),
    setuid: (b & S_ISUID) !== 0,
    setgid: (b & S_ISGID) !== 0,
    sticky: (b & S_ISVTX) !== 0,
  };
}

/**
 * Parses an octal mode: "755", "0755", "4755", "7" (= 0007) or the number 755.
 * `parseOctalMode('4755')` → setuid + rwxr-xr-x.
 */
export function parseOctalMode(input: string | number): Result<PermissionMode, PermissionErrorCode> {
  const text = String(input).trim();
  if (text === '') return fail('empty', 'Escribe un modo en octal, por ejemplo 755.', 'mode');
  if (!/^\d+$/.test(text)) return fail('invalid-octal', `"${text}" no es un modo octal: usa solo dígitos del 0 al 7, por ejemplo 644 o 0755.`, 'mode');
  if (/[89]/.test(text)) return fail('invalid-octal', `"${text}" no es octal: cada dígito va de 0 a 7 (4 = r, 2 = w, 1 = x). Los dígitos 8 y 9 no existen en octal.`, 'mode');
  if (text.length > 4) return fail('invalid-octal', `"${text}" tiene demasiados dígitos: un modo tiene 3 dígitos (user, group, other) o 4 si incluye setuid/setgid/sticky.`, 'mode');
  return ok(modeFromBits(parseInt(text, 8)));
}

export interface ParsedSymbolicMode {
  mode: PermissionMode;
  /** First character of an `ls -l` string ("-", "d", "l"…) when the input had ten characters; null otherwise. */
  typeChar: string | null;
  /** 'directory' for "d", 'file' for "-", null when unknown or another type. */
  kind: TargetKind | null;
}

const TYPE_CHARS = '-dlcbps';

/**
 * Parses "rwxr-xr-x" or a full `ls -l` string such as "-rw-r--r--", "drwxr-xr-x" or "drwxrwxrwt." .
 */
export function parseSymbolicMode(input: string): Result<ParsedSymbolicMode, PermissionErrorCode> {
  let text = input.trim();
  if (text === '') return fail('empty', 'Escribe los permisos en forma simbólica, por ejemplo rwxr-xr-x.', 'mode');
  // `ls -l` appends "." (SELinux context) or "+" (ACL) after the ten characters.
  if (text.length === 11 && /[.+@]$/.test(text)) text = text.slice(0, -1);
  let typeChar: string | null = null;
  if (text.length === 10) {
    typeChar = text[0];
    if (!TYPE_CHARS.includes(typeChar)) {
      return fail('invalid-symbolic', `El primer carácter "${typeChar}" no es un tipo de archivo válido (- archivo, d directorio, l symlink…).`, 'mode');
    }
    text = text.slice(1);
  }
  if (text.length !== 9) {
    return fail('invalid-symbolic', `La forma simbólica tiene 9 caracteres (3 para user, 3 para group y 3 para other), o 10 con el tipo delante; recibí ${text.length + (typeChar ? 1 : 0)}.`, 'mode');
  }
  let bits = 0;
  for (let c = 0; c < 3; c++) {
    const cls = PERMISSION_CLASSES[c];
    const [r, w, x] = [text[c * 3], text[c * 3 + 1], text[c * 3 + 2]];
    const position = (n: number) => `posición ${c * 3 + n} (${CLASS_LABELS[cls].label})`;
    if (r !== 'r' && r !== '-') return fail('invalid-symbolic', `En la ${position(1)} solo puede ir "r" o "-"; recibí "${r}".`, 'mode');
    if (w !== 'w' && w !== '-') return fail('invalid-symbolic', `En la ${position(2)} solo puede ir "w" o "-"; recibí "${w}".`, 'mode');
    const specialLow = cls === 'other' ? 't' : 's';
    const allowed = ['x', '-', specialLow, specialLow.toUpperCase()];
    if (!allowed.includes(x)) {
      return fail('invalid-symbolic', `En la ${position(3)} solo puede ir "x", "-", "${specialLow}" o "${specialLow.toUpperCase()}"; recibí "${x}".`, 'mode');
    }
    let v = 0;
    if (r === 'r') v |= 4;
    if (w === 'w') v |= 2;
    if (x === 'x' || x === specialLow) v |= 1;
    bits |= v << CLASS_SHIFT[cls];
    if (x.toLowerCase() === specialLow) bits |= cls === 'user' ? S_ISUID : cls === 'group' ? S_ISGID : S_ISVTX;
  }
  return ok({ mode: modeFromBits(bits), typeChar, kind: typeChar === 'd' ? 'directory' : typeChar === '-' ? 'file' : null });
}

/** Accepts either notation: "755", "0755", "rwxr-xr-x" or "drwxr-xr-x". */
export function parseMode(input: string | number | PermissionMode): Result<PermissionMode, PermissionErrorCode> {
  if (typeof input === 'object') return ok(modeFromBits(input.bits));
  const text = String(input).trim();
  if (/^\d+$/.test(text) || text === '') return parseOctalMode(text);
  const parsed = parseSymbolicMode(text);
  return parsed.ok ? ok(parsed.value.mode) : parsed;
}

export interface ModeConversion {
  mode: PermissionMode;
  /** "0755" → "rwxr-xr-x" or the other way round. */
  from: string;
  to: string;
  steps: Step[];
}

function triadText(v: number): string {
  return `${v & 4 ? 'r' : '-'}${v & 2 ? 'w' : '-'}${v & 1 ? 'x' : '-'}`;
}

function digitSum(v: number): string {
  const parts: string[] = [];
  if (v & 4) parts.push('4 (r)');
  if (v & 2) parts.push('2 (w)');
  if (v & 1) parts.push('1 (x)');
  return parts.length ? `${parts.join(' + ')} = ${v}` : '0 (ningún permiso)';
}

function specialSteps(mode: PermissionMode): Step[] {
  const steps: Step[] = [];
  if (mode.setuid) {
    steps.push({
      title: 'setuid (4000)',
      detail: `El bit setuid se dibuja en la posición x de user: "s" si user tiene x, "S" si no la tiene.`,
      result: mode.symbolic.slice(0, 3),
    });
  }
  if (mode.setgid) {
    steps.push({
      title: 'setgid (2000)',
      detail: `El bit setgid se dibuja en la posición x de group: "s" si group tiene x, "S" si no la tiene.`,
      result: mode.symbolic.slice(3, 6),
    });
  }
  if (mode.sticky) {
    steps.push({
      title: 'sticky bit (1000)',
      detail: `El sticky bit se dibuja en la posición x de other: "t" si other tiene x, "T" si no la tiene.`,
      result: mode.symbolic.slice(6, 9),
    });
  }
  return steps;
}

/** `octalToSymbolic('754')` → "rwxr-xr--" with one step per digit. */
export function octalToSymbolic(input: string | number): Result<ModeConversion, PermissionErrorCode> {
  const parsed = parseOctalMode(input);
  if (!parsed.ok) return parsed;
  const mode = parsed.value;
  const steps: Step[] = [];
  if (mode.bits > 0o777) {
    const s = (mode.bits >> 9) & 7;
    const names = [mode.setuid ? 'setuid (4)' : '', mode.setgid ? 'setgid (2)' : '', mode.sticky ? 'sticky (1)' : ''].filter(Boolean);
    steps.push({
      title: `Primer dígito: bits especiales (${s})`,
      detail: 'Con cuatro dígitos, el primero no es de user: indica los bits especiales setuid (4), setgid (2) y sticky (1).',
      formula: `${s} = ${names.join(' + ')}`,
      result: joinList(names.map((n) => n.split(' ')[0])),
    });
  }
  for (const cls of PERMISSION_CLASSES) {
    const v = (mode.bits >> CLASS_SHIFT[cls]) & 7;
    steps.push({
      title: `${CLASS_LABELS[cls].label}: dígito ${v}`,
      detail: 'Descompón el dígito en 4 (r, read), 2 (w, write) y 1 (x, execute).',
      formula: digitSum(v),
      result: triadText(v),
    });
  }
  steps.push(...specialSteps(mode));
  steps.push({ title: 'Une los tres grupos', detail: 'Escribe user, group y other seguidos.', result: mode.symbolic });
  return ok({ mode, from: mode.octalShort, to: mode.symbolic, steps });
}

/** `symbolicToOctal('rwxr-x---')` → "750" with one step per class. */
export function symbolicToOctal(input: string): Result<ModeConversion, PermissionErrorCode> {
  const parsed = parseSymbolicMode(input);
  if (!parsed.ok) return parsed;
  const mode = parsed.value.mode;
  const steps: Step[] = [];
  if (parsed.value.typeChar) {
    steps.push({
      title: 'Ignora el primer carácter',
      detail: `El primer carácter de ls -l ("${parsed.value.typeChar}") indica el tipo (- archivo, d directorio, l symlink); no forma parte de los permisos.`,
      result: mode.symbolic,
    });
  }
  for (const cls of PERMISSION_CLASSES) {
    const v = (mode.bits >> CLASS_SHIFT[cls]) & 7;
    const shown = mode.symbolic.slice((2 - CLASS_SHIFT[cls] / 3) * 3, (2 - CLASS_SHIFT[cls] / 3) * 3 + 3);
    steps.push({
      title: `${CLASS_LABELS[cls].label}: ${shown}`,
      detail: 'Suma 4 si hay r, 2 si hay w y 1 si hay x (una "s" o "t" minúscula también cuenta como x; "S" o "T" mayúscula no).',
      formula: digitSum(v),
      result: String(v),
    });
  }
  if (mode.bits > 0o777) {
    const s = (mode.bits >> 9) & 7;
    const names = [mode.setuid ? '4 (setuid)' : '', mode.setgid ? '2 (setgid)' : '', mode.sticky ? '1 (sticky)' : ''].filter(Boolean);
    steps.push({
      title: 'Bits especiales',
      detail: 'Una s en user es setuid (4), una s en group es setgid (2) y una t en other es el sticky bit (1). Su suma va como primer dígito.',
      formula: `${names.join(' + ')} = ${s}`,
      result: String(s),
    });
  }
  steps.push({ title: 'Une los dígitos', detail: 'Escribe los dígitos en orden: (especiales) user, group, other.', result: mode.octalShort });
  return ok({ mode, from: mode.symbolic, to: mode.octalShort, steps });
}

// --- explanation ------------------------------------------------------------------------------------------------

export interface ClassDescription {
  class: PermissionClass;
  label: string;
  /** "rwx", "r-x"… plain rwx without special letters. */
  symbolic: string;
  digit: number;
  triad: PermissionTriad;
  can: string[];
  cannot: string[];
  /** One Spanish sentence summarising this class. */
  text: string;
}

export interface SpecialBitDescription {
  bit: 'setuid' | 'setgid' | 'sticky';
  active: boolean;
  /** What the bit does on this kind of target (Spanish). Present for inactive bits too, for teaching. */
  text: string;
}

export interface PermissionDescription {
  mode: PermissionMode;
  kind: TargetKind;
  /** "0755 (rwxr-xr-x) en un directorio" */
  title: string;
  classes: ClassDescription[];
  special: SpecialBitDescription[];
  warnings: string[];
  /** How Linux picks which class applies. */
  evaluationRule: string;
}

const FILE_ABILITIES = { read: 'leer el contenido', write: 'modificar el contenido', execute: 'ejecutarlo como programa o script' };

function describeClass(cls: PermissionClass, mode: PermissionMode, kind: TargetKind): ClassDescription {
  const t = mode[cls];
  const digit = (mode.bits >> CLASS_SHIFT[cls]) & 7;
  const label = CLASS_LABELS[cls].label;
  const can: string[] = [];
  const cannot: string[] = [];
  let extra = '';
  if (kind === 'file') {
    (t.read ? can : cannot).push(FILE_ABILITIES.read);
    (t.write ? can : cannot).push(FILE_ABILITIES.write);
    (t.execute ? can : cannot).push(FILE_ABILITIES.execute);
    if (t.execute && !t.read) extra = ' Ojo: un script necesita también r para ejecutarse (el intérprete tiene que leerlo); un binario compilado no.';
    if (t.write) extra += ' Borrar o renombrar el archivo no depende de este permiso sino de w + x en el directorio que lo contiene.';
  } else {
    if (t.read) can.push(t.execute ? 'listar el contenido (ls)' : 'ver los nombres de los archivos (ls), pero no sus detalles');
    else cannot.push('listar el contenido (ls)');
    if (t.execute) can.push('entrar (cd) y acceder a los archivos de dentro');
    else cannot.push('entrar (cd) ni acceder a los archivos de dentro');
    if (t.write && t.execute) can.push('crear, borrar y renombrar archivos dentro');
    else cannot.push('crear, borrar ni renombrar archivos dentro');
    if (t.write && !t.execute) extra = ' Tiene w pero no x: en un directorio w no sirve de nada sin x.';
    if (t.execute && !t.read) extra += ' Tiene x pero no r: puede abrir un archivo si conoce su nombre exacto, pero no puede ver la lista.';
    if (t.write && t.execute && mode.sticky && cls !== 'user') extra += ' Por el sticky bit solo puede borrar o renombrar los archivos de los que es owner.';
  }
  const target = kind === 'file' ? 'el archivo' : 'el directorio';
  let text: string;
  if (can.length === 0) text = `${label}: no tiene ningún permiso sobre ${target}.`;
  else if (cannot.length === 0) text = `${label}: puede ${joinList(can)}.`;
  else text = `${label}: puede ${joinList(can)}, pero no puede ${joinList(cannot, 'ni')}.`;
  return { class: cls, label, symbolic: triadText(digit), digit, triad: t, can, cannot, text: text + extra };
}

/**
 * Explains in Spanish what each class can do, on a file or on a directory, plus special bits and warnings.
 * `describePermissions('2775', 'directory')`.
 */
export function describePermissions(input: string | number | PermissionMode, kind: TargetKind): Result<PermissionDescription, PermissionErrorCode> {
  if (kind !== 'file' && kind !== 'directory') return fail('invalid-kind', 'Indica si es un archivo (file) o un directorio (directory).', 'kind');
  const parsed = parseMode(input);
  if (!parsed.ok) return parsed;
  const mode = parsed.value;
  const isDir = kind === 'directory';
  const special: SpecialBitDescription[] = [
    {
      bit: 'setuid',
      active: mode.setuid,
      text: isDir
        ? 'setuid no tiene efecto en un directorio en Linux.'
        : 'setuid: el programa se ejecuta con la identidad del owner del archivo y no con la de quien lo lanza (así funciona /usr/bin/passwd, que es de root).',
    },
    {
      bit: 'setgid',
      active: mode.setgid,
      text: isDir
        ? 'setgid: los archivos y subdirectorios nuevos heredan el group del directorio en lugar del group principal de quien los crea. Ideal para carpetas de equipo.'
        : 'setgid: el programa se ejecuta con el group del archivo en lugar del group de quien lo lanza.',
    },
    {
      bit: 'sticky',
      active: mode.sticky,
      text: isDir
        ? 'sticky bit: dentro del directorio solo puede borrar o renombrar un archivo su owner, el owner del directorio o root (así funciona /tmp).'
        : 'El sticky bit no tiene efecto sobre un archivo normal en Linux moderno.',
    },
  ];
  const warnings: string[] = [];
  if ((mode.bits & 0o777) === 0o777 && !(isDir && mode.sticky)) warnings.push('777 da control total a todos los usuarios. Casi nunca es la solución correcta: busca qué user o group necesita realmente el acceso.');
  if (isDir && mode.other.write && mode.other.execute && !mode.sticky) {
    warnings.push('Cualquier usuario puede borrar o renombrar archivos ajenos dentro de este directorio. Si es un directorio compartido, añade el sticky bit (chmod +t, modo 1777).');
  } else if (!isDir && mode.other.write) {
    warnings.push('Cualquier usuario del sistema puede modificar este archivo (other tiene w).');
  }
  if (mode.setuid && !isDir && mode.user.execute) warnings.push('Un programa setuid es un punto sensible de seguridad: si su owner es root, cualquier falla del programa puede dar privilegios de root.');
  if (mode.setuid && !mode.user.execute) warnings.push('setuid está activo pero user no tiene x (se ve como "S" mayúscula): así no tiene efecto útil.');
  if (mode.setgid && !mode.group.execute) {
    warnings.push(isDir ? 'setgid está activo pero group no tiene x (se ve como "S" mayúscula): el group no puede entrar al directorio.' : 'setgid está activo pero group no tiene x (se ve como "S" mayúscula): no tiene efecto como programa.');
  }
  if (mode.sticky && !mode.other.execute) warnings.push('El sticky bit está activo pero other no tiene x (se ve como "T" mayúscula).');
  const rank = (t: PermissionTriad) => (t.read ? 4 : 0) + (t.write ? 2 : 0) + (t.execute ? 1 : 0);
  const lacks = (a: PermissionTriad, b: PermissionTriad) => (b.read && !a.read) || (b.write && !a.write) || (b.execute && !a.execute);
  if (lacks(mode.user, mode.group) || lacks(mode.user, mode.other)) {
    warnings.push('El owner tiene menos permisos que group u other. Linux solo aplica la primera clase que coincide, así que el owner queda más limitado que los demás (aunque, por ser owner, puede cambiarlos con chmod).');
  } else if (rank(mode.group) < rank(mode.other) && lacks(mode.group, mode.other)) {
    warnings.push('El group tiene menos permisos que other: los miembros del group quedan más limitados que el resto de usuarios.');
  }
  return ok({
    mode,
    kind,
    title: `${mode.octal} (${mode.symbolic}) en un ${isDir ? 'directorio' : 'archivo'}`,
    classes: PERMISSION_CLASSES.map((cls) => describeClass(cls, mode, kind)),
    special,
    warnings,
    evaluationRule:
      'Linux comprueba en orden y se queda con la primera clase que coincide: si eres el owner se aplican solo los permisos de user; si no, y perteneces al group, solo los de group; en cualquier otro caso, los de other. Los permisos no se suman. root se salta estas comprobaciones (salvo x en archivos sin ningún bit x).',
  });
}

// --- access questions ---------------------------------------------------------------------------------------------

export type AccessAction = 'read' | 'write' | 'execute' | 'list' | 'enter' | 'create' | 'delete';

export const ACCESS_ACTIONS: Readonly<Record<TargetKind, readonly AccessAction[]>> = {
  file: ['read', 'write', 'execute'],
  directory: ['list', 'enter', 'create', 'delete'],
};

/** Spanish verb phrase for each action: "leer el contenido del archivo". */
export const ACTION_LABELS: Readonly<Record<AccessAction, string>> = {
  read: 'leer el contenido del archivo',
  write: 'modificar el contenido del archivo',
  execute: 'ejecutar el archivo',
  list: 'listar el contenido del directorio (ls)',
  enter: 'entrar al directorio (cd)',
  create: 'crear archivos dentro del directorio',
  delete: 'borrar archivos dentro del directorio',
};

export interface AccessCheckInput {
  mode: string | number | PermissionMode;
  kind: TargetKind;
  /** Which class the person falls into (see `resolveClass`). */
  as: PermissionClass;
  action: AccessAction;
}

export interface AccessCheck {
  allowed: boolean;
  /** Permission letters required, e.g. "w + x". */
  requires: string;
  /** Letters this class has, e.g. "r-x". */
  has: string;
  explanation: string;
  /** Extra condition when allowed (sticky bit). */
  condition: string | null;
}

/**
 * "Can the group delete files in a 0750 directory?" → `checkAccess({ mode: '750', kind: 'directory', as: 'group', action: 'delete' })`.
 */
export function checkAccess(input: AccessCheckInput): Result<AccessCheck, PermissionErrorCode> {
  const { kind, as, action } = input;
  if (kind !== 'file' && kind !== 'directory') return fail('invalid-kind', 'Indica si es un archivo (file) o un directorio (directory).', 'kind');
  if (!PERMISSION_CLASSES.includes(as)) return fail('invalid-action', 'La clase debe ser user, group u other.', 'as');
  if (!ACCESS_ACTIONS[kind].includes(action)) {
    return fail('invalid-action', `La acción "${String(action)}" no aplica a un ${kind === 'file' ? 'archivo' : 'directorio'}. Acciones válidas: ${ACCESS_ACTIONS[kind].join(', ')}.`, 'action');
  }
  const parsed = parseMode(input.mode);
  if (!parsed.ok) return parsed;
  const mode = parsed.value;
  const t = mode[as];
  const has = triadText((mode.bits >> CLASS_SHIFT[as]) & 7);
  const who = CLASS_LABELS[as].label;
  let requires: string;
  let allowed: boolean;
  let why: string;
  let condition: string | null = null;
  switch (action) {
    case 'read':
      requires = 'r';
      allowed = t.read;
      why = 'Leer un archivo necesita r.';
      break;
    case 'write':
      requires = 'w';
      allowed = t.write;
      why = 'Modificar el contenido de un archivo necesita w.';
      break;
    case 'execute':
      requires = 'x';
      allowed = t.execute;
      why = 'Ejecutar un archivo necesita x (y además r si es un script).';
      if (allowed && !t.read) condition = 'Solo si es un binario compilado: un script también necesita r.';
      break;
    case 'list':
      requires = 'r';
      allowed = t.read;
      why = 'Listar los nombres de un directorio necesita r (para ver detalles con ls -l hace falta además x).';
      break;
    case 'enter':
      requires = 'x';
      allowed = t.execute;
      why = 'Entrar a un directorio o atravesarlo necesita x.';
      break;
    default:
      requires = 'w + x';
      allowed = t.write && t.execute;
      why = `${action === 'create' ? 'Crear' : 'Borrar'} archivos modifica el directorio: necesita w y x sobre el directorio (los permisos del archivo no importan).`;
      if (allowed && action === 'delete' && mode.sticky && as !== 'user') condition = 'Por el sticky bit, solo los archivos de los que es owner.';
  }
  const verdict = allowed ? `Sí. ${who} tiene "${has}".` : `No. ${who} solo tiene "${has}".`;
  return ok({ allowed, requires, has, explanation: `${verdict} ${why}${condition ? ` ${condition}` : ''}`, condition });
}

export interface ClassResolutionInput {
  /** Who is trying to access. */
  user: string;
  /** Groups the user belongs to (primary and supplementary). */
  userGroups: readonly string[];
  fileOwner: string;
  fileGroup: string;
}

/** Which permission class applies: owner first, then group, then other. root bypasses the checks. */
export function resolveClass(input: ClassResolutionInput): { class: PermissionClass | 'root'; explanation: string } {
  if (input.user === 'root') return { class: 'root', explanation: 'root no pasa por la comprobación de permisos: puede leer y escribir cualquier archivo (para ejecutar necesita que exista al menos un bit x).' };
  if (input.user === input.fileOwner) return { class: 'user', explanation: `${input.user} es el owner: se aplican solo los permisos de user, aunque también pertenezca al group.` };
  if (input.userGroups.includes(input.fileGroup)) return { class: 'group', explanation: `${input.user} no es el owner pero pertenece al group ${input.fileGroup}: se aplican solo los permisos de group.` };
  return { class: 'other', explanation: `${input.user} no es el owner ni pertenece al group ${input.fileGroup}: se aplican los permisos de other.` };
}

// --- chmod --------------------------------------------------------------------------------------------------------

export interface ChmodOptions {
  /** Default 'file'. Directories keep setuid/setgid unless mentioned, and `X` always applies to them. */
  kind?: TargetKind;
  /** Used only by clauses without u/g/o/a (e.g. "+x"): bits set in the umask are not touched. Default "022". */
  umask?: string | number;
}

export interface ChmodClauseResult {
  /** The clause as typed: "u+x". */
  clause: string;
  /** Spanish description of what it does. */
  description: string;
  before: PermissionMode;
  after: PermissionMode;
  changed: boolean;
}

export interface ChmodResult {
  before: PermissionMode;
  after: PermissionMode;
  /** The command the learner would type: "chmod u+x,g-w archivo". */
  command: string;
  clauses: ChmodClauseResult[];
  steps: Step[];
  notes: string[];
}

const PERM_NAMES: Record<string, string> = {
  r: 'read (r)',
  w: 'write (w)',
  x: 'execute (x)',
  X: 'execute solo en directorios o si ya había algún x (X)',
  s: 'setuid/setgid (s)',
  t: 'sticky bit (t)',
};
const WHO_NAMES: Record<string, string> = { u: 'user', g: 'group', o: 'other', a: 'todos (user, group y other)' };

function affectedMask(who: string): number {
  let mask = 0;
  for (const ch of who) {
    if (ch === 'u') mask |= S_ISUID | 0o700;
    else if (ch === 'g') mask |= S_ISGID | 0o070;
    else if (ch === 'o') mask |= S_ISVTX | 0o007;
    else mask |= ALL_BITS;
  }
  return mask;
}

interface ParsedOp {
  op: '+' | '-' | '=';
  perms: string;
  copyFrom: 'u' | 'g' | 'o' | null;
}

function parseClause(clause: string): Result<{ who: string; ops: ParsedOp[] }, PermissionErrorCode> {
  const m = /^([ugoa]*)(.*)$/.exec(clause) as RegExpExecArray;
  const who = m[1];
  let rest = m[2];
  if (rest === '') {
    return fail('invalid-expression', `A "${clause}" le falta el operador: usa + (añadir), - (quitar) o = (dejar exactamente), por ejemplo u+x.`, 'expression');
  }
  if (!/^[-+=]/.test(rest)) {
    return fail('invalid-expression', `No entiendo "${clause}": antes del operador solo pueden ir las letras u (user), g (group), o (other) o a (all); encontré "${rest[0]}".`, 'expression');
  }
  const ops: ParsedOp[] = [];
  while (rest !== '') {
    const om = /^([-+=])([^-+=]*)/.exec(rest);
    if (!om) return fail('invalid-expression', `No entiendo "${clause}".`, 'expression');
    const op = om[1] as ParsedOp['op'];
    const perms = om[2];
    rest = rest.slice(om[0].length);
    if (/^[ugo]$/.test(perms)) {
      ops.push({ op, perms: '', copyFrom: perms as 'u' | 'g' | 'o' });
      continue;
    }
    const bad = /[^rwxXst]/.exec(perms);
    if (bad) {
      return fail(
        'invalid-expression',
        `No entiendo "${clause}": después del operador solo pueden ir r, w, x, X, s, t (o una sola letra u, g, o para copiar permisos); encontré "${bad[0]}".`,
        'expression',
      );
    }
    if (perms === '' && op !== '=') {
      return fail('invalid-expression', `A "${clause}" le faltan los permisos después de "${op}": escribe por ejemplo ${who || 'u'}${op}x.`, 'expression');
    }
    ops.push({ op, perms, copyFrom: null });
  }
  return ok({ who, ops });
}

function describeOp(who: string, op: ParsedOp): string {
  const target = who === '' ? 'todos, respetando el umask' : joinList([...new Set(who.split(''))].map((w) => WHO_NAMES[w]));
  if (op.copyFrom) {
    const source = WHO_NAMES[op.copyFrom];
    if (op.op === '=') return `deja a ${target} con los mismos permisos que tiene ${source}`;
    return op.op === '+' ? `añade a ${target} los permisos que tiene ${source}` : `quita a ${target} los permisos que tiene ${source}`;
  }
  const names = joinList([...new Set(op.perms.split(''))].map((p) => PERM_NAMES[p]));
  if (op.op === '+') return `añade ${names} a ${target}`;
  if (op.op === '-') return `quita ${names} a ${target}`;
  return op.perms === '' ? `quita todos los permisos a ${target}` : `deja a ${target} exactamente con ${names}`;
}

function parseUmaskBits(umask: string | number | undefined): Result<number, PermissionErrorCode> {
  const text = String(umask ?? '022').trim();
  if (!/^[0-7]{1,4}$/.test(text)) {
    return fail('invalid-umask', `"${text}" no es un umask válido: usa de 1 a 4 dígitos octales (0–7), por ejemplo 022 o 0027.`, 'umask');
  }
  return ok(parseInt(text, 8) & 0o777);
}

/**
 * Simulates `chmod` on a mode. Accepts symbolic expressions ("u+x,g-w,o=r", "a+rX", "g=u", "+t") and octal modes
 * ("755"), with the GNU coreutils rules:
 * - without u/g/o/a the change applies to everybody but skips the bits set in the umask;
 * - `X` adds execute only on directories or when some execute bit is already set;
 * - on directories setuid/setgid are kept unless the expression mentions them.
 *
 * `applyChmod('644', 'u+x,g-w,o=r')` → 0744 (rwxr--r--), with one entry per clause showing before and after.
 */
export function applyChmod(current: string | number | PermissionMode, expression: string, options: ChmodOptions = {}): Result<ChmodResult, PermissionErrorCode> {
  const kind = options.kind ?? 'file';
  if (kind !== 'file' && kind !== 'directory') return fail('invalid-kind', 'Indica si es un archivo (file) o un directorio (directory).', 'kind');
  const parsed = parseMode(current);
  if (!parsed.ok) return parsed;
  const umask = parseUmaskBits(options.umask);
  if (!umask.ok) return umask;
  const expr = expression.trim();
  if (expr === '') return fail('empty', 'Escribe el modo para chmod, por ejemplo u+x o 755.', 'expression');
  const isDir = kind === 'directory';
  const before = parsed.value;
  const notes: string[] = [];
  const clauses: ChmodClauseResult[] = [];
  let bits = before.bits;

  if (/^\d+$/.test(expr)) {
    // Octal mode. GNU chmod: with fewer than five digits, a directory keeps the setuid/setgid bits that are not set in the mode.
    if (/[89]/.test(expr) || expr.length > 5) {
      return fail('invalid-expression', `"${expr}" no es un modo octal válido: usa dígitos del 0 al 7, por ejemplo 755 o 2775.`, 'expression');
    }
    const value = parseInt(expr, 8) & ALL_BITS;
    const mentioned = expr.length < 5 ? (value & (S_ISUID | S_ISGID)) | S_ISVTX | 0o777 : ALL_BITS;
    const omit = (isDir ? S_ISUID | S_ISGID : 0) & ~mentioned;
    const next = (bits & omit) | (value & ~omit);
    const kept = bits & omit;
    if (kept) {
      notes.push(
        `En un directorio, chmod con modo octal conserva ${kept & S_ISUID ? 'setuid' : ''}${kept === (S_ISUID | S_ISGID) ? ' y ' : ''}${kept & S_ISGID ? 'setgid' : ''} si no lo mencionas. Para quitarlo usa la forma simbólica (g-s, u-s) o cinco dígitos (chmod 0${expr.padStart(4, '0')}).`,
      );
    }
    const b = modeFromBits(bits);
    const a = modeFromBits(next);
    clauses.push({ clause: expr, description: `fija el modo completo en ${modeFromBits(value).octal} (${modeFromBits(value).symbolic})`, before: b, after: a, changed: b.bits !== a.bits });
    bits = next;
  } else {
    for (const rawClause of expr.split(',')) {
      const clause = rawClause.trim();
      if (clause === '') return fail('invalid-expression', 'Hay una coma de más: cada cláusula separada por comas debe tener contenido, por ejemplo u+x,g-w.', 'expression');
      const pc = parseClause(clause);
      if (!pc.ok) return pc;
      const { who, ops } = pc.value;
      const affected = affectedMask(who);
      const startBits = bits;
      const descriptions: string[] = [];
      for (const op of ops) {
        let value = 0;
        if (op.copyFrom) {
          const src = (bits >> CLASS_SHIFT[op.copyFrom === 'u' ? 'user' : op.copyFrom === 'g' ? 'group' : 'other']) & 7;
          value = (src << 6) | (src << 3) | src;
        } else {
          for (const p of op.perms) {
            if (p === 'r') value |= 0o444;
            else if (p === 'w') value |= 0o222;
            else if (p === 'x') value |= 0o111;
            else if (p === 's') value |= S_ISUID | S_ISGID;
            else if (p === 't') value |= S_ISVTX;
          }
        }
        const mentioned = affected ? affected & value : value;
        if (!op.copyFrom && op.perms.includes('X') && (isDir || (bits & 0o111) !== 0)) value |= 0o111;
        const omit = (isDir ? S_ISUID | S_ISGID : 0) & ~mentioned;
        value &= (affected ? affected : ~umask.value & ALL_BITS) & ~omit;
        if (op.op === '+') bits |= value;
        else if (op.op === '-') bits &= ~value;
        else {
          const preserved = (affected ? ~affected & ALL_BITS : 0) | omit;
          bits = (bits & preserved) | value;
        }
        descriptions.push(describeOp(who, op));
      }
      if (who === '' && !notes.some((n) => n.startsWith('Sin u, g, o'))) {
        notes.push(`Sin u, g, o ni a delante, chmod aplica el cambio a todos pero no toca los bits marcados en el umask (${umask.value.toString(8).padStart(3, '0')}). Por eso "+w" con umask 022 solo da w a user.`);
      }
      if (/[st]/.test(clause) && /^o[-+=].*s|^u[-+=].*t|^g[-+=].*t/.test(clause)) {
        notes.push('La letra s solo actúa con u (setuid) o g (setgid) y la letra t solo con o o a (sticky bit); en otra clase se ignora.');
      }
      const b = modeFromBits(startBits);
      const a = modeFromBits(bits);
      const text = descriptions.join('; ');
      clauses.push({ clause, description: text.charAt(0).toUpperCase() + text.slice(1), before: b, after: a, changed: a.bits !== b.bits });
    }
  }
  const after = modeFromBits(bits);
  if (isDir && /^[^\d]/.test(expr) && (before.bits & (S_ISUID | S_ISGID)) !== 0 && (after.bits & (S_ISUID | S_ISGID)) === (before.bits & (S_ISUID | S_ISGID)) && expr.includes('=')) {
    notes.push('En un directorio, el operador = conserva setuid y setgid salvo que los menciones explícitamente (por ejemplo g=rx no quita el setgid; g-s sí).');
  }
  const steps: Step[] = [
    { title: 'Modo inicial', detail: `El ${isDir ? 'directorio' : 'archivo'} empieza con estos permisos.`, result: `${before.octal} (${before.symbolic})` },
    ...clauses.map((c) => ({
      title: c.clause,
      detail: `${c.description.charAt(0).toUpperCase()}${c.description.slice(1)}.${c.changed ? '' : ' No cambia nada: ya estaba así.'}`,
      formula: `${c.before.symbolic} → ${c.after.symbolic}`,
      result: `${c.after.octal} (${c.after.symbolic})`,
    })),
    { title: 'Modo final', detail: 'Resultado después de aplicar todas las cláusulas de izquierda a derecha.', result: `${after.octal} (${after.symbolic})` },
  ];
  return ok({ before, after, command: `chmod ${expr} ${isDir ? 'directorio' : 'archivo'}`, clauses, steps, notes });
}

// --- umask --------------------------------------------------------------------------------------------------------

export interface UmaskResult {
  /** Four digits: "0022". */
  umask: string;
  /** As printed by `umask -S`: "u=rwx,g=rx,o=rx". */
  symbolic: string;
  /** Mode of new regular files: 0666 with the umask bits removed. */
  file: PermissionMode;
  /** Mode of new directories: 0777 with the umask bits removed. */
  directory: PermissionMode;
  steps: Step[];
  notes: string[];
}

/**
 * Default modes produced by a umask. `umaskToDefaults('027')` → files 0640, directories 0750.
 * The umask REMOVES bits (mode = base AND NOT umask); it is not an arithmetic subtraction.
 */
export function umaskToDefaults(umask: string | number): Result<UmaskResult, PermissionErrorCode> {
  const text = String(umask).trim();
  if (text === '') return fail('empty', 'Escribe un umask, por ejemplo 022.', 'umask');
  const parsedMask = parseUmaskBits(text);
  if (!parsedMask.ok) return parsedMask;
  const mask = parsedMask.value;
  const file = modeFromBits(0o666 & ~mask);
  const directory = modeFromBits(0o777 & ~mask);
  const maskOctal = mask.toString(8).padStart(3, '0');
  const bin = (n: number) => n.toString(2).padStart(9, '0').replace(/(\d{3})(?=\d)/g, '$1 ');
  const symbolic = PERMISSION_CLASSES.map((cls) => `${CLASS_LABELS[cls].letter}=${triadText(((0o777 & ~mask) >> CLASS_SHIFT[cls]) & 7).replace(/-/g, '')}`).join(',');
  const steps: Step[] = [
    {
      title: 'Qué es el umask',
      detail: 'El umask indica qué permisos se QUITAN al crear algo nuevo. Cada dígito usa los mismos valores: 4 (r), 2 (w), 1 (x).',
      result: `umask ${maskOctal} = ${bin(mask)}`,
    },
    {
      title: 'Archivos nuevos: parten de 666',
      detail: 'Los programas crean archivos con 666 (rw-rw-rw-): nunca con x. Se apagan los bits que estén en el umask (666 AND NOT umask).',
      formula: `${bin(0o666)} AND NOT ${bin(mask)} = ${bin(file.bits)}`,
      result: `${file.octalShort} (${file.symbolic})`,
    },
    {
      title: 'Directorios nuevos: parten de 777',
      detail: 'Los directorios se crean con 777 (rwxrwxrwx) porque necesitan x para poder entrar. Se apagan los bits del umask (777 AND NOT umask).',
      formula: `${bin(0o777)} AND NOT ${bin(mask)} = ${bin(directory.bits)}`,
      result: `${directory.octalShort} (${directory.symbolic})`,
    },
  ];
  const notes = ['El umask solo afecta a lo que se crea a partir de ese momento; no cambia los archivos que ya existen.'];
  const naive = [6, 6, 6].map((d, i) => d - ((mask >> (6 - i * 3)) & 7));
  if (naive.some((d, i) => d !== ((file.bits >> (6 - i * 3)) & 7))) {
    notes.push(
      `Cuidado con "restar": 666 − ${maskOctal} no da el resultado correcto aquí. El umask apaga bits; si el bit ya estaba apagado (como x en un archivo), no pasa nada. Resultado real para archivos: ${file.octalShort}.`,
    );
  }
  return ok({ umask: mask.toString(8).padStart(4, '0'), symbolic, file, directory, steps, notes });
}

/** The umask that produces a given directory mode: `umaskForMode('750')` → "027" (files will be 640). */
export function umaskForMode(directoryMode: string | number): Result<UmaskResult, PermissionErrorCode> {
  const parsed = parseOctalMode(directoryMode);
  if (!parsed.ok) return parsed;
  return umaskToDefaults((0o777 & ~parsed.value.bits).toString(8).padStart(3, '0'));
}

export interface UmaskPreset {
  umask: string;
  files: string;
  directories: string;
  whenToUse: string;
}

export const COMMON_UMASKS: readonly UmaskPreset[] = [
  { umask: '022', files: '644', directories: '755', whenToUse: 'Valor por defecto más común: solo el owner modifica; todos pueden leer.' },
  { umask: '002', files: '664', directories: '775', whenToUse: 'Trabajo en equipo: el group también puede modificar. Habitual cuando cada usuario tiene su propio group privado.' },
  { umask: '027', files: '640', directories: '750', whenToUse: 'Servers más estrictos: el group solo lee y other no tiene ningún acceso.' },
  { umask: '077', files: '600', directories: '700', whenToUse: 'Privado: solo el owner tiene acceso. Recomendado para root y para cuentas con datos sensibles.' },
];

// --- presets ------------------------------------------------------------------------------------------------------

export interface PermissionPreset {
  /** "644", "1777"… */
  octal: string;
  symbolic: string;
  appliesTo: TargetKind | 'both';
  /** Short Spanish name. */
  title: string;
  /** When to use it (Spanish). */
  whenToUse: string;
  /** A real command using it. */
  example: string;
  /** Present when the preset needs care. */
  caution?: string;
}

function preset(octal: string, appliesTo: PermissionPreset['appliesTo'], title: string, whenToUse: string, example: string, caution?: string): PermissionPreset {
  const symbolic = modeFromBits(parseInt(octal, 8)).symbolic;
  return caution ? { octal, symbolic, appliesTo, title, whenToUse, example, caution } : { octal, symbolic, appliesTo, title, whenToUse, example };
}

export const PERMISSION_PRESETS: readonly PermissionPreset[] = [
  preset('644', 'file', 'Archivo normal', 'Archivos que todos pueden leer pero solo el owner modifica: documentos, páginas web, la mayoría de los archivos de /etc.', 'chmod 644 /var/www/html/index.html'),
  preset('600', 'file', 'Archivo privado', 'Archivos que solo el owner debe leer y modificar: SSH private keys, archivos con contraseñas o tokens.', 'chmod 600 ~/.ssh/id_ed25519'),
  preset('755', 'both', 'Directorio o programa público', 'Directorios normales y scripts o programas que todos pueden ejecutar pero solo el owner modifica.', 'chmod 755 /usr/local/bin/backup.sh'),
  preset('700', 'both', 'Directorio o script privado', 'Directorios y scripts a los que solo debe entrar el owner, como ~/.ssh.', 'chmod 700 ~/.ssh'),
  preset('750', 'both', 'Compartido con un group, cerrado al resto', 'Directorios o programas que el group puede usar (leer y entrar o ejecutar) y a los que other no tiene ningún acceso.', 'chmod 750 /srv/reportes'),
  preset('664', 'file', 'Archivo de trabajo en equipo', 'Archivos que el owner y los miembros del group pueden modificar; el resto solo lee.', 'chmod 664 /srv/proyecto/notas.txt'),
  preset(
    '1777',
    'directory',
    'Directorio temporal compartido (sticky bit)',
    'Directorios donde todos pueden crear archivos pero cada usuario solo puede borrar los suyos, como /tmp.',
    'chmod 1777 /srv/intercambio',
  ),
  preset(
    '2775',
    'directory',
    'Directorio de proyecto compartido (setgid)',
    'Carpetas de equipo: owner y group escriben, y gracias al setgid los archivos nuevos heredan el group del directorio.',
    'chmod 2775 /srv/proyecto',
  ),
  preset('400', 'file', 'Solo lectura para el owner', 'Archivos que ni el propio owner debe modificar por accidente, como una key descargada de un proveedor de nube.', 'chmod 400 ~/keys/server.pem'),
  preset('640', 'file', 'Configuración con secretos legible por un group', 'Archivos que modifica el owner y solo lee un group concreto (por ejemplo, el group del servicio).', 'chmod 640 /etc/app/secrets.conf'),
  preset(
    '4755',
    'file',
    'Programa setuid',
    'Programas que deben ejecutarse con la identidad de su owner (normalmente root), como /usr/bin/passwd.',
    'ls -l /usr/bin/passwd',
    'No lo apliques a scripts ni a programas propios sin una revisión de seguridad: es una vía clásica de escalada de privilegios.',
  ),
  preset(
    '777',
    'both',
    'Control total para todos (evítalo)',
    'Casi nunca es la respuesta correcta. Si algo "solo funciona con 777", revisa quién es el owner y el group y usa 775 o 2775.',
    'chmod 777 /srv/datos',
    'Cualquier usuario o proceso comprometido puede modificar o borrar el contenido.',
  ),
];
