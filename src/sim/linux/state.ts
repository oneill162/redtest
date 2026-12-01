/** Default OS state and the OsApi that stores it in `device.config.os` through the adapter. */
import type { HostAdapter, LinuxOsState, LinuxUser, OsApi } from './types';

export const ADMIN_USER = 'admin';

export function defaultUsers(): LinuxUser[] {
  return [
    { name: 'root', uid: 0, gid: 0, home: '/root', shell: '/bin/bash', gecos: 'root', groups: [], locked: true },
    {
      name: ADMIN_USER,
      uid: 1000,
      gid: 1000,
      home: `/home/${ADMIN_USER}`,
      shell: '/bin/bash',
      gecos: 'Administrator,,,',
      groups: ['adm', 'cdrom', 'sudo', 'dip', 'plugdev', 'lxd'],
      password: 'admin',
    },
  ];
}

export function defaultOsState(): LinuxOsState {
  return {
    version: 1,
    users: defaultUsers(),
    groups: [
      { name: 'root', gid: 0 },
      { name: 'adm', gid: 4 },
      { name: 'cdrom', gid: 24 },
      { name: 'sudo', gid: 27 },
      { name: 'dip', gid: 30 },
      { name: 'plugdev', gid: 46 },
      { name: 'lxd', gid: 110 },
      { name: ADMIN_USER, gid: 1000 },
    ],
    env: {
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin',
      LANG: 'en_US.UTF-8',
      TERM: 'xterm-256color',
      SHELL: '/bin/bash',
    },
    history: {},
    sudoTimestamps: {},
    knownHosts: {},
    lastLogin: {},
    sysctl: {},
    units: {},
    httpDaemon: 'nginx',
  };
}

function isOsState(raw: unknown): raw is LinuxOsState {
  return typeof raw === 'object' && raw !== null && (raw as { version?: unknown }).version === 1 && Array.isArray((raw as { users?: unknown }).users);
}

/** Fills fields added after the state was first stored, so older saved labs keep working. */
function fillMissing(state: LinuxOsState): LinuxOsState {
  const d = defaultOsState();
  const s = state as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(d)) if (s[k] === undefined) s[k] = v;
  return state;
}

export function createOsApi(adapter: HostAdapter): OsApi {
  return {
    get(): Readonly<LinuxOsState> {
      const raw = adapter.device().config.os;
      if (!isOsState(raw)) return defaultOsState();
      // Read-only normalisation without touching the stored object: missing fields come from the defaults.
      const d = defaultOsState();
      return { ...d, ...raw };
    },
    update(mutate): void {
      adapter.configure((cfg) => {
        if (!isOsState(cfg.os)) cfg.os = defaultOsState();
        mutate(fillMissing(cfg.os as LinuxOsState));
      });
    },
  };
}

export function findUser(os: Readonly<LinuxOsState>, name: string): LinuxUser | undefined {
  return os.users.find((u) => u.name === name);
}

export function groupName(os: Readonly<LinuxOsState>, gid: number): string {
  return os.groups.find((g) => g.gid === gid)?.name ?? String(gid);
}

export function isSudoer(_os: Readonly<LinuxOsState>, user: LinuxUser): boolean {
  return user.uid === 0 || user.groups.includes('sudo') || user.groups.includes('admin');
}
