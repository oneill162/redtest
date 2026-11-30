/** Well-known ports and protocols. Purposes are Spanish; protocol names stay in English. */

export type PortTransport = 'tcp' | 'udp' | 'tcp/udp' | 'sctp';

export type PortTag =
  | 'web'
  | 'email'
  | 'remote-access'
  | 'file-transfer'
  | 'name-resolution'
  | 'addressing'
  | 'directory'
  | 'database'
  | 'management'
  | 'routing'
  | 'voice-video'
  | 'security'
  | 'time'
  | 'messaging'
  | 'insecure';

export interface PortEntry {
  port: number;
  transport: PortTransport;
  /** Protocol name, e.g. "HTTPS". */
  name: string;
  /** Spanish purpose (one sentence). */
  purpose: string;
  /** Secure alternative, when this protocol sends data in clear text. */
  secureAlternative?: string;
  tags: PortTag[];
  /** Range class: IANA well-known (0-1023), registered (1024-49151). */
  range: 'well-known' | 'registered';
}

type Raw = [number, PortTransport, string, string, PortTag[], string?];

const RAW: Raw[] = [
  [20, 'tcp', 'FTP data', 'Canal de datos de FTP en modo activo.', ['file-transfer', 'insecure'], 'SFTP (22) o FTPS (990)'],
  [21, 'tcp', 'FTP', 'Canal de control de FTP: login y comandos. Usuario y clave viajan en claro.', ['file-transfer', 'insecure'], 'SFTP (22) o FTPS (990)'],
  [22, 'tcp', 'SSH', 'Acceso remoto cifrado a consola; también transporta SFTP y SCP.', ['remote-access', 'file-transfer', 'security']],
  [23, 'tcp', 'Telnet', 'Consola remota sin cifrar. Solo se ve en equipos antiguos.', ['remote-access', 'insecure'], 'SSH (22)'],
  [25, 'tcp', 'SMTP', 'Envío de correo entre servidores de correo (MTA).', ['email', 'insecure'], 'SMTP con STARTTLS (587) o SMTPS (465)'],
  [37, 'tcp/udp', 'Time', 'Servicio de hora antiguo (RFC 868), reemplazado por NTP.', ['time'], 'NTP (123)'],
  [43, 'tcp', 'WHOIS', 'Consulta de datos de registro de dominios y direcciones IP.', ['management']],
  [49, 'tcp/udp', 'TACACS+', 'AAA de dispositivos de red (autenticación, autorización, contabilidad); usa TCP 49.', ['security', 'management']],
  [53, 'tcp/udp', 'DNS', 'Resolución de nombres a IP. UDP para consultas normales; TCP para transferencias de zona y respuestas grandes.', ['name-resolution']],
  [67, 'udp', 'DHCP server', 'El servidor DHCP recibe las solicitudes de los clientes (BOOTP server).', ['addressing']],
  [68, 'udp', 'DHCP client', 'El cliente DHCP recibe la oferta y la configuración IP.', ['addressing']],
  [69, 'udp', 'TFTP', 'Transferencia simple de archivos sin autenticación; se usa para firmware y PXE.', ['file-transfer', 'insecure'], 'SFTP (22)'],
  [80, 'tcp', 'HTTP', 'Web sin cifrar.', ['web', 'insecure'], 'HTTPS (443)'],
  [88, 'tcp/udp', 'Kerberos', 'Autenticación por tickets, base de Active Directory.', ['security', 'directory']],
  [110, 'tcp', 'POP3', 'Descarga de correo al cliente (normalmente lo borra del servidor).', ['email', 'insecure'], 'POP3S (995)'],
  [111, 'tcp/udp', 'RPC portmapper', 'Localiza servicios RPC (usado por NFS clásico).', ['file-transfer']],
  [119, 'tcp', 'NNTP', 'Grupos de noticias Usenet.', ['messaging', 'insecure'], 'NNTPS (563)'],
  [123, 'udp', 'NTP', 'Sincronización de hora entre equipos. Logs y certificados dependen de ella.', ['time']],
  [135, 'tcp', 'MS RPC', 'Endpoint mapper de RPC en Windows (DCOM, administración remota).', ['management']],
  [137, 'udp', 'NetBIOS name', 'Resolución de nombres NetBIOS en redes Windows antiguas.', ['name-resolution', 'insecure']],
  [138, 'udp', 'NetBIOS datagram', 'Datagramas NetBIOS (examinar red en Windows antiguo).', ['name-resolution', 'insecure']],
  [139, 'tcp', 'NetBIOS session', 'SMB sobre NetBIOS (archivos e impresoras en Windows antiguo).', ['file-transfer', 'insecure'], 'SMB directo (445) con SMB 3 cifrado'],
  [143, 'tcp', 'IMAP', 'Acceso a correo manteniéndolo en el servidor, con carpetas sincronizadas.', ['email', 'insecure'], 'IMAPS (993)'],
  [161, 'udp', 'SNMP', 'Consulta y monitoreo de dispositivos de red. v1/v2c envían la community en claro.', ['management', 'insecure'], 'SNMPv3 (con autenticación y cifrado)'],
  [162, 'udp', 'SNMP trap', 'El agente SNMP envía alertas (traps) al sistema de monitoreo.', ['management']],
  [179, 'tcp', 'BGP', 'Intercambio de rutas entre sistemas autónomos (Internet).', ['routing']],
  [389, 'tcp/udp', 'LDAP', 'Consulta de directorio (usuarios, grupos), p. ej. Active Directory.', ['directory', 'insecure'], 'LDAPS (636) o LDAP con StartTLS'],
  [443, 'tcp', 'HTTPS', 'Web cifrada con TLS. HTTP/3 usa QUIC sobre UDP 443.', ['web', 'security']],
  [445, 'tcp', 'SMB', 'Compartir archivos e impresoras en Windows (SMB directo sobre TCP).', ['file-transfer']],
  [464, 'tcp/udp', 'Kerberos password', 'Cambio de contraseña de Kerberos (kpasswd).', ['security', 'directory']],
  [465, 'tcp', 'SMTPS', 'Envío de correo con TLS desde el inicio de la conexión.', ['email', 'security']],
  [500, 'udp', 'IKE / ISAKMP', 'Negociación de claves para túneles VPN IPsec.', ['security']],
  [514, 'udp', 'Syslog', 'Envío de logs a un servidor central. Sin cifrado ni entrega garantizada.', ['management', 'insecure'], 'Syslog sobre TLS (6514)'],
  [515, 'tcp', 'LPD', 'Impresión de red clásica (Line Printer Daemon).', ['management']],
  [520, 'udp', 'RIP', 'Protocolo de enrutamiento RIPv1/v2 (RIPv2 usa multicast 224.0.0.9).', ['routing']],
  [546, 'udp', 'DHCPv6 client', 'Cliente DHCPv6.', ['addressing']],
  [547, 'udp', 'DHCPv6 server', 'Servidor y relay DHCPv6.', ['addressing']],
  [554, 'tcp/udp', 'RTSP', 'Control de streaming de video (cámaras IP).', ['voice-video']],
  [587, 'tcp', 'SMTP submission', 'Los clientes de correo envían mensajes a su servidor (con STARTTLS y autenticación).', ['email', 'security']],
  [636, 'tcp', 'LDAPS', 'LDAP sobre TLS.', ['directory', 'security']],
  [853, 'tcp', 'DNS over TLS', 'Consultas DNS cifradas con TLS.', ['name-resolution', 'security']],
  [873, 'tcp', 'rsync', 'Sincronización de archivos entre servidores (modo daemon).', ['file-transfer']],
  [989, 'tcp', 'FTPS data', 'Canal de datos de FTP sobre TLS implícito.', ['file-transfer', 'security']],
  [990, 'tcp', 'FTPS', 'Control de FTP sobre TLS implícito.', ['file-transfer', 'security']],
  [993, 'tcp', 'IMAPS', 'IMAP sobre TLS.', ['email', 'security']],
  [995, 'tcp', 'POP3S', 'POP3 sobre TLS.', ['email', 'security']],
  [1194, 'udp', 'OpenVPN', 'VPN OpenVPN (puerto por defecto; también puede usar TCP).', ['security']],
  [1433, 'tcp', 'MS SQL Server', 'Base de datos Microsoft SQL Server.', ['database']],
  [1521, 'tcp', 'Oracle DB', 'Listener de Oracle Database.', ['database']],
  [1701, 'udp', 'L2TP', 'Túnel de capa 2, normalmente protegido con IPsec (L2TP/IPsec).', ['security']],
  [1723, 'tcp', 'PPTP', 'VPN PPTP, considerada insegura.', ['security', 'insecure'], 'OpenVPN, IPsec o WireGuard'],
  [1812, 'udp', 'RADIUS auth', 'Autenticación RADIUS (802.1X, Wi-Fi empresarial, VPN).', ['security', 'management']],
  [1813, 'udp', 'RADIUS accounting', 'Contabilidad de sesiones RADIUS.', ['security', 'management']],
  [2049, 'tcp/udp', 'NFS', 'Sistema de archivos de red de Unix/Linux.', ['file-transfer']],
  [3128, 'tcp', 'Squid proxy', 'Puerto habitual de un proxy web Squid.', ['web']],
  [3306, 'tcp', 'MySQL / MariaDB', 'Base de datos MySQL y MariaDB.', ['database']],
  [3389, 'tcp', 'RDP', 'Escritorio remoto de Windows. No lo expongas directamente a Internet.', ['remote-access']],
  [4500, 'udp', 'IPsec NAT-T', 'IPsec encapsulado en UDP para atravesar NAT.', ['security']],
  [5060, 'tcp/udp', 'SIP', 'Señalización de telefonía IP (sin cifrar).', ['voice-video', 'insecure'], 'SIP TLS (5061)'],
  [5061, 'tcp', 'SIP TLS', 'Señalización SIP cifrada.', ['voice-video', 'security']],
  [5432, 'tcp', 'PostgreSQL', 'Base de datos PostgreSQL.', ['database']],
  [5900, 'tcp', 'VNC', 'Escritorio remoto VNC (el cifrado depende de la implementación).', ['remote-access', 'insecure'], 'VNC sobre túnel SSH o VPN'],
  [5985, 'tcp', 'WinRM HTTP', 'Administración remota de Windows (PowerShell remoting).', ['remote-access', 'management']],
  [5986, 'tcp', 'WinRM HTTPS', 'WinRM cifrado con TLS.', ['remote-access', 'management', 'security']],
  [6379, 'tcp', 'Redis', 'Base de datos en memoria Redis. No debe quedar abierta a Internet.', ['database']],
  [8080, 'tcp', 'HTTP alternate', 'Servidores web alternativos, proxies y paneles de administración.', ['web', 'insecure'], 'HTTPS (443 u 8443)'],
  [8443, 'tcp', 'HTTPS alternate', 'HTTPS alternativo, común en paneles de administración.', ['web', 'security']],
  [9100, 'tcp', 'JetDirect', 'Impresión directa RAW a impresoras de red.', ['management']],
  [10050, 'tcp', 'Zabbix agent', 'Agente de monitoreo Zabbix.', ['management']],
  [27017, 'tcp', 'MongoDB', 'Base de datos MongoDB.', ['database']],
  [51820, 'udp', 'WireGuard', 'VPN WireGuard (puerto por defecto).', ['security']],
];

export const PORT_ENTRIES: readonly PortEntry[] = RAW.map(([port, transport, name, purpose, tags, secure]) => ({
  port,
  transport,
  name,
  purpose,
  ...(secure ? { secureAlternative: secure } : {}),
  tags,
  range: port <= 1023 ? ('well-known' as const) : ('registered' as const),
}));

export const PORT_RANGES = [
  { id: 'well-known', from: 0, to: 1023, name: 'System / well-known ports', text: 'Servicios estándar; en Unix/Linux solo root puede abrirlos.' },
  { id: 'registered', from: 1024, to: 49151, name: 'Registered ports', text: 'Aplicaciones registradas ante IANA (bases de datos, VPN, etc.).' },
  { id: 'dynamic', from: 49152, to: 65535, name: 'Dynamic / ephemeral ports', text: 'Puertos de origen temporales que el sistema asigna a los clientes (rango IANA; Linux usa 32768-60999 por defecto).' },
] as const;

export function findPort(port: number, transport?: 'tcp' | 'udp'): PortEntry[] {
  return PORT_ENTRIES.filter(
    (e) => e.port === port && (!transport || e.transport === transport || e.transport === 'tcp/udp'),
  );
}

/** Case-insensitive search by name, purpose or number. */
export function searchPorts(query: string): PortEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...PORT_ENTRIES];
  return PORT_ENTRIES.filter(
    (e) => String(e.port) === q || e.name.toLowerCase().includes(q) || e.purpose.toLowerCase().includes(q),
  );
}

export function portsByTag(tag: PortTag): PortEntry[] {
  return PORT_ENTRIES.filter((e) => e.tags.includes(tag));
}

export function portRangeOf(port: number): (typeof PORT_RANGES)[number] | null {
  if (!Number.isInteger(port) || port < 0 || port > 65535) return null;
  return PORT_RANGES.find((r) => port >= r.from && port <= r.to) ?? null;
}
