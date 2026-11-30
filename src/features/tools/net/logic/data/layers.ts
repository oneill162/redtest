/** OSI and TCP/IP layers with PDU names, devices, protocols and typical faults for troubleshooting. */

export interface LayerInfo {
  /** OSI layer number 1-7. */
  number: number;
  id: string;
  name: string;
  /** Spanish name. */
  spanishName: string;
  /** Protocol Data Unit name. */
  pdu: string;
  /** Spanish description. */
  description: string;
  devices: string[];
  protocols: string[];
  addressing: string;
  /** Typical faults a technician sees at this layer (Spanish). */
  typicalFaults: string[];
  /** Quick troubleshooting checks (Spanish). */
  checks: string[];
  /** TCP/IP layer id this OSI layer maps to. */
  tcpipLayer: 'application' | 'transport' | 'internet' | 'link';
}

export const OSI_LAYERS: readonly LayerInfo[] = [
  {
    number: 1, id: 'physical', name: 'Physical', spanishName: 'Física', pdu: 'Bits',
    description: 'Transmite bits como señales eléctricas, de luz o de radio por el medio: cables, conectores, voltajes, frecuencias.',
    devices: ['Hub', 'Repeater', 'Cable UTP / fibra', 'NIC (parte física)', 'Access point (radio)', 'Transceiver SFP'],
    protocols: ['Ethernet PHY (1000BASE-T)', 'RS-232', 'DSL', 'IEEE 802.11 PHY'],
    addressing: 'Ninguno',
    typicalFaults: ['Cable cortado o conector mal crimpado', 'Puerto sin link (LED apagado)', 'Cable demasiado largo (más de 100 m en UTP)', 'Interferencia o crosstalk', 'Transceiver SFP incompatible o fibra sucia', 'Dúplex o velocidad mal negociados'],
    checks: ['Revisa los LEDs de link', 'Prueba con otro cable o puerto', 'Usa un cable tester', 'show interfaces: estado "down/down"'],
    tcpipLayer: 'link',
  },
  {
    number: 2, id: 'data-link', name: 'Data Link', spanishName: 'Enlace de datos', pdu: 'Frame (trama)',
    description: 'Entrega tramas entre equipos del mismo segmento usando direcciones MAC; detecta errores con FCS y separa dominios con VLANs.',
    devices: ['Switch', 'Bridge', 'NIC', 'Access point (802.11 MAC)'],
    protocols: ['Ethernet (802.3)', 'Wi-Fi (802.11)', 'ARP (entre L2 y L3)', 'STP', 'VLAN 802.1Q', 'LACP', 'PPP'],
    addressing: 'Dirección MAC (48 bits)',
    typicalFaults: ['VLAN equivocada en el puerto', 'Trunk mal configurado (VLAN nativa distinta)', 'Bucle de capa 2 (broadcast storm) por falta de STP', 'Port security bloqueó el puerto (err-disabled)', 'Tabla MAC sin la dirección del equipo', 'Errores CRC y colisiones por dúplex incorrecto'],
    checks: ['show vlan brief', 'show mac address-table', 'show interfaces trunk', 'show spanning-tree'],
    tcpipLayer: 'link',
  },
  {
    number: 3, id: 'network', name: 'Network', spanishName: 'Red', pdu: 'Packet (paquete)',
    description: 'Direccionamiento lógico y enrutamiento de paquetes entre redes distintas.',
    devices: ['Router', 'Switch capa 3', 'Firewall (filtrado por IP)'],
    protocols: ['IPv4', 'IPv6', 'ICMP', 'OSPF', 'EIGRP', 'BGP', 'IPsec'],
    addressing: 'Dirección IP',
    typicalFaults: ['IP, máscara o gateway mal configurados', 'IP duplicada en la red', 'Falta una ruta o hay una ruta equivocada', 'ACL que bloquea el tráfico', 'Problema de NAT', 'MTU demasiado pequeña con paquetes fragmentados'],
    checks: ['ping al gateway y luego a un destino remoto', 'traceroute / tracert', 'ip route / show ip route', 'show access-lists'],
    tcpipLayer: 'internet',
  },
  {
    number: 4, id: 'transport', name: 'Transport', spanishName: 'Transporte', pdu: 'Segment (TCP) / Datagram (UDP)',
    description: 'Comunicación extremo a extremo entre procesos mediante puertos; TCP ofrece fiabilidad y control de flujo, UDP ofrece baja latencia.',
    devices: ['Firewall (filtrado por puerto)', 'Balanceador de carga L4', 'Host (sistema operativo)'],
    protocols: ['TCP', 'UDP', 'QUIC', 'SCTP'],
    addressing: 'Número de puerto (16 bits)',
    typicalFaults: ['Puerto cerrado o servicio no iniciado', 'Firewall bloquea el puerto', 'Agotamiento de puertos efímeros o tabla NAT llena', 'Retransmisiones por pérdida de paquetes', 'Timeout de conexión (SYN sin respuesta)'],
    checks: ['ss -tulpn / netstat -an', 'nc -zv host puerto', 'Revisar reglas del firewall', 'Capturar con Wireshark: SYN sin SYN-ACK'],
    tcpipLayer: 'transport',
  },
  {
    number: 5, id: 'session', name: 'Session', spanishName: 'Sesión', pdu: 'Data',
    description: 'Abre, mantiene y cierra diálogos entre aplicaciones; puntos de control y reanudación.',
    devices: ['Host', 'Servidor de aplicaciones', 'Gateway de aplicación'],
    protocols: ['NetBIOS', 'RPC', 'PPTP', 'SOCKS', 'NFS (sesiones RPC)'],
    addressing: 'Identificadores de sesión',
    typicalFaults: ['Sesiones que caducan antes de tiempo', 'Autenticación de sesión fallida', 'Sesiones colgadas tras un corte de red', 'Límite de sesiones simultáneas alcanzado'],
    checks: ['Revisar timeouts de sesión', 'Logs de autenticación', 'Ver sesiones activas del servicio'],
    tcpipLayer: 'application',
  },
  {
    number: 6, id: 'presentation', name: 'Presentation', spanishName: 'Presentación', pdu: 'Data',
    description: 'Traduce, comprime y cifra los datos para que ambos extremos los entiendan (formatos, codificación, TLS).',
    devices: ['Host', 'Servidor', 'Offload de TLS (balanceador)'],
    protocols: ['TLS/SSL', 'ASCII / UTF-8', 'JPEG', 'MPEG', 'JSON / XML'],
    addressing: 'Ninguno',
    typicalFaults: ['Certificado TLS vencido o con nombre incorrecto', 'Versiones o cifrados TLS incompatibles', 'Codificación de caracteres incorrecta (acentos mal)', 'Formato de archivo no soportado'],
    checks: ['openssl s_client -connect host:443', 'Revisar fecha de expiración del certificado', 'Comprobar la hora del equipo'],
    tcpipLayer: 'application',
  },
  {
    number: 7, id: 'application', name: 'Application', spanishName: 'Aplicación', pdu: 'Data',
    description: 'Interfaz entre la red y las aplicaciones: servicios que el usuario o el software usan directamente.',
    devices: ['Servidor', 'Proxy', 'Firewall de aplicación (WAF)', 'Cliente'],
    protocols: ['HTTP/HTTPS', 'DNS', 'DHCP', 'SMTP', 'IMAP', 'FTP', 'SSH', 'SNMP', 'NTP'],
    addressing: 'Nombres (URL, FQDN)',
    typicalFaults: ['Nombre no resuelve (DNS mal configurado)', 'Servicio detenido o con error de configuración', 'Credenciales incorrectas', 'Error HTTP 4xx/5xx', 'Servidor DHCP sin direcciones disponibles'],
    checks: ['nslookup / dig', 'curl -v', 'systemctl status servicio', 'Revisar logs de la aplicación'],
    tcpipLayer: 'application',
  },
];

export interface TcpIpLayer {
  id: 'application' | 'transport' | 'internet' | 'link';
  name: string;
  spanishName: string;
  pdu: string;
  osiLayers: number[];
  description: string;
  protocols: string[];
  devices: string[];
}

export const TCPIP_LAYERS: readonly TcpIpLayer[] = [
  { id: 'application', name: 'Application', spanishName: 'Aplicación', pdu: 'Data / Message', osiLayers: [5, 6, 7], description: 'Reúne las capas 5, 6 y 7 de OSI: protocolos de aplicación, formato de datos y sesiones.', protocols: ['HTTP', 'HTTPS', 'DNS', 'DHCP', 'SMTP', 'SSH', 'FTP'], devices: ['Servidor', 'Proxy', 'WAF'] },
  { id: 'transport', name: 'Transport', spanishName: 'Transporte', pdu: 'Segment / Datagram', osiLayers: [4], description: 'Equivale a la capa 4 de OSI: puertos, fiabilidad (TCP) o velocidad (UDP).', protocols: ['TCP', 'UDP', 'QUIC'], devices: ['Firewall stateful', 'Balanceador L4'] },
  { id: 'internet', name: 'Internet', spanishName: 'Internet', pdu: 'Packet', osiLayers: [3], description: 'Equivale a la capa 3 de OSI: direccionamiento IP y enrutamiento.', protocols: ['IPv4', 'IPv6', 'ICMP', 'IPsec', 'OSPF', 'BGP'], devices: ['Router', 'Switch capa 3'] },
  { id: 'link', name: 'Network Access (Link)', spanishName: 'Acceso a red', pdu: 'Frame / Bits', osiLayers: [1, 2], description: 'Reúne las capas 1 y 2 de OSI: tramas, direcciones MAC y medio físico.', protocols: ['Ethernet', 'Wi-Fi 802.11', 'ARP', 'PPP', 'VLAN 802.1Q'], devices: ['Switch', 'Access point', 'NIC', 'Cable'] },
];

export function layerByNumber(n: number): LayerInfo | null {
  return OSI_LAYERS.find((l) => l.number === n) ?? null;
}

/** Spanish message for an ordinal-style layer label: "Capa 3 (Network)". */
export function layerLabel(layer: LayerInfo): string {
  return `Capa ${layer.number} (${layer.name})`;
}

/** Mnemonic to remember the order (layer 7 down to 1 and 1 up to 7). */
export const OSI_MNEMONIC = {
  topDown: 'Application, Presentation, Session, Transport, Network, Data Link, Physical',
  bottomUp: 'Physical, Data Link, Network, Transport, Session, Presentation, Application',
  english: 'Please Do Not Throw Sausage Pizza Away (Physical → Application)',
};
