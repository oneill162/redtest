/** Identity of the simulated distribution and the wall clock derived from the virtual clock. */

export const OS_NAME = 'Ubuntu';
export const OS_VERSION = '22.04.4 LTS';
export const OS_PRETTY = `${OS_NAME} ${OS_VERSION}`;
export const KERNEL_RELEASE = '5.15.0-97-generic';
export const KERNEL_VERSION = '#107-Ubuntu SMP Wed Feb 7 13:26:48 UTC 2024';
export const MACHINE = 'x86_64';

/** Virtual time 0 corresponds to this wall-clock instant (UTC). No `Date.now()` anywhere: everything derives from `sim.now`. */
export const EPOCH_MS = Date.UTC(2025, 0, 15, 9, 0, 0);

export function wallClock(virtualMs: number): Date {
  return new Date(EPOCH_MS + virtualMs);
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const p2 = (n: number): string => String(n).padStart(2, '0');

/** `strftime` subset (UTC). */
export function strftime(format: string, d: Date): string {
  return format.replace(/%([a-zA-Z%])/g, (m, c: string) => {
    switch (c) {
      case 'a': return DAYS[d.getUTCDay()].slice(0, 3);
      case 'A': return DAYS[d.getUTCDay()];
      case 'b': case 'h': return MONTHS[d.getUTCMonth()].slice(0, 3);
      case 'B': return MONTHS[d.getUTCMonth()];
      case 'd': return p2(d.getUTCDate());
      case 'e': return String(d.getUTCDate()).padStart(2, ' ');
      case 'H': return p2(d.getUTCHours());
      case 'I': return p2(d.getUTCHours() % 12 || 12);
      case 'M': return p2(d.getUTCMinutes());
      case 'S': return p2(d.getUTCSeconds());
      case 'm': return p2(d.getUTCMonth() + 1);
      case 'y': return p2(d.getUTCFullYear() % 100);
      case 'Y': return String(d.getUTCFullYear());
      case 'Z': return 'UTC';
      case 'z': return '+0000';
      case 'F': return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
      case 'T': return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
      case 'R': return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
      case 'D': return `${p2(d.getUTCMonth() + 1)}/${p2(d.getUTCDate())}/${p2(d.getUTCFullYear() % 100)}`;
      case 'p': return d.getUTCHours() < 12 ? 'AM' : 'PM';
      case 's': return String(Math.floor(d.getTime() / 1000));
      case 'u': return String(d.getUTCDay() || 7);
      case 'w': return String(d.getUTCDay());
      case 'j': {
        const start = Date.UTC(d.getUTCFullYear(), 0, 1);
        return String(Math.floor((d.getTime() - start) / 86_400_000) + 1).padStart(3, '0');
      }
      case 'n': return '\n';
      case 't': return '\t';
      case '%': return '%';
      default: return m;
    }
  });
}

/** `date` default format: "Wed Jan 15 09:00:12 UTC 2025". */
export function dateDefault(d: Date): string {
  return strftime('%a %b %e %H:%M:%S %Z %Y', d).replace(/ {2}/, ' ');
}
