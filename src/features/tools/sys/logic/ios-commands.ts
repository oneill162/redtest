/** IOS-style command reference for routers and switches, grouped by task, with the show command that verifies each. */
import { normalizeSearch } from './linux-commands';

export type IosGroup = 'navigation' | 'interfaces' | 'vlans' | 'routing' | 'dhcp' | 'acl' | 'nat' | 'security' | 'show' | 'save';
export type IosMode = 'user-exec' | 'privileged-exec' | 'global-config' | 'interface-config' | 'line-config' | 'router-config' | 'vlan-config' | 'dhcp-config' | 'acl-config';
export type IosPlatform = 'router' | 'switch' | 'both';

export interface IosCommand {
  /** Base command, e.g. "switchport mode trunk". */
  command: string;
  group: IosGroup;
  mode: IosMode;
  /** Syntax with <placeholders>. */
  syntax: string;
  /** Spanish purpose. */
  purpose: string;
  /** Realistic example (one line, or several separated by newlines). */
  example: string;
  /** The show command that proves it worked. Empty only for show commands themselves. */
  verify: string;
  platform: IosPlatform;
}

export const IOS_GROUPS: ReadonlyArray<{ id: IosGroup; label: string }> = [
  { id: 'navigation', label: 'Navegación y modos' },
  { id: 'interfaces', label: 'Interfaces' },
  { id: 'vlans', label: 'VLANs y trunks' },
  { id: 'routing', label: 'Routing' },
  { id: 'dhcp', label: 'DHCP' },
  { id: 'acl', label: 'ACL' },
  { id: 'nat', label: 'NAT' },
  { id: 'security', label: 'Seguridad y administración' },
  { id: 'show', label: 'Show y verificación' },
  { id: 'save', label: 'Guardar y restaurar' },
];

export const IOS_MODES: Readonly<Record<IosMode, { prompt: string; label: string; enterWith: string }>> = {
  'user-exec': { prompt: 'Router>', label: 'User EXEC', enterWith: 'Al iniciar sesión' },
  'privileged-exec': { prompt: 'Router#', label: 'Privileged EXEC', enterWith: 'enable' },
  'global-config': { prompt: 'Router(config)#', label: 'Global configuration', enterWith: 'configure terminal' },
  'interface-config': { prompt: 'Router(config-if)#', label: 'Interface configuration', enterWith: 'interface <tipo> <número>' },
  'line-config': { prompt: 'Router(config-line)#', label: 'Line configuration', enterWith: 'line console 0 | line vty 0 15' },
  'router-config': { prompt: 'Router(config-router)#', label: 'Routing protocol configuration', enterWith: 'router ospf <id> | router rip | router eigrp <as>' },
  'vlan-config': { prompt: 'Switch(config-vlan)#', label: 'VLAN configuration', enterWith: 'vlan <id>' },
  'dhcp-config': { prompt: 'Router(dhcp-config)#', label: 'DHCP pool configuration', enterWith: 'ip dhcp pool <nombre>' },
  'acl-config': { prompt: 'Router(config-ext-nacl)#', label: 'Named ACL configuration', enterWith: 'ip access-list extended|standard <nombre>' },
};

type Row = [IosGroup, IosMode, string, string, string, string, string, IosPlatform?];
const R = (r: Row): IosCommand => ({ group: r[0], mode: r[1], command: r[2], syntax: r[3], purpose: r[4], example: r[5], verify: r[6], platform: r[7] ?? 'both' });

const rows: Row[] = [
  // navigation
  ['navigation', 'user-exec', 'enable', 'enable', 'Entra al modo Privileged EXEC (pide enable secret si existe).', 'Router> enable', 'show privilege'],
  ['navigation', 'privileged-exec', 'disable', 'disable', 'Vuelve de Privileged EXEC a User EXEC.', 'Router# disable', 'show privilege'],
  ['navigation', 'privileged-exec', 'configure terminal', 'configure terminal', 'Entra al modo de configuración global (abreviado: conf t).', 'Router# configure terminal', 'show running-config'],
  ['navigation', 'global-config', 'exit', 'exit', 'Sube un nivel de modo.', 'Router(config-if)# exit', 'show privilege'],
  ['navigation', 'global-config', 'end', 'end', 'Vuelve directo a Privileged EXEC desde cualquier modo de configuración (Ctrl+Z hace lo mismo).', 'Router(config-if)# end', 'show running-config'],
  ['navigation', 'global-config', 'hostname', 'hostname <nombre>', 'Cambia el nombre del equipo (se ve en el prompt).', 'Router(config)# hostname R1', 'show running-config | include hostname'],
  ['navigation', 'global-config', 'no', 'no <comando>', 'Niega o elimina un comando de configuración.', 'Router(config)# no ip domain-lookup', 'show running-config'],
  ['navigation', 'global-config', 'do', 'do <comando exec>', 'Ejecuta un comando EXEC (como show) sin salir de configuración.', 'Router(config-if)# do show ip interface brief', 'show ip interface brief'],
  ['navigation', 'global-config', 'no ip domain-lookup', 'no ip domain-lookup', 'Evita que un comando mal escrito se intente resolver como nombre y se quede colgado.', 'Router(config)# no ip domain-lookup', 'show running-config | include domain-lookup'],
  ['navigation', 'global-config', 'banner motd', 'banner motd <delimitador>texto<delimitador>', 'Muestra un aviso legal al conectarse.', 'Router(config)# banner motd #Acceso solo autorizado#', 'show running-config | section banner'],
  // interfaces
  ['interfaces', 'global-config', 'interface', 'interface <tipo> <slot/puerto>', 'Entra a la configuración de una interfaz.', 'Router(config)# interface gigabitethernet 0/0', 'show interfaces gigabitethernet 0/0'],
  ['interfaces', 'global-config', 'interface range', 'interface range <tipo> <inicio> - <fin>', 'Configura varias interfaces a la vez.', 'Switch(config)# interface range fastethernet 0/1 - 24', 'show interfaces status', 'switch'],
  ['interfaces', 'interface-config', 'ip address', 'ip address <ip> <máscara>', 'Asigna una dirección IPv4 a la interfaz.', 'Router(config-if)# ip address 192.168.1.1 255.255.255.0', 'show ip interface brief'],
  ['interfaces', 'interface-config', 'no shutdown', 'no shutdown', 'Activa la interfaz (los puertos de router vienen apagados).', 'Router(config-if)# no shutdown', 'show ip interface brief'],
  ['interfaces', 'interface-config', 'shutdown', 'shutdown', 'Apaga administrativamente la interfaz.', 'Switch(config-if)# shutdown', 'show interfaces status'],
  ['interfaces', 'interface-config', 'description', 'description <texto>', 'Documenta para qué sirve la interfaz.', 'Router(config-if)# description Enlace a ISP', 'show interfaces description'],
  ['interfaces', 'interface-config', 'speed', 'speed {10 | 100 | 1000 | auto}', 'Fija la velocidad del puerto Ethernet.', 'Switch(config-if)# speed 100', 'show interfaces status'],
  ['interfaces', 'interface-config', 'duplex', 'duplex {auto | full | half}', 'Fija el duplex; ambos lados deben coincidir para evitar errores.', 'Switch(config-if)# duplex full', 'show interfaces status'],
  ['interfaces', 'interface-config', 'ip address dhcp', 'ip address dhcp', 'Obtiene la IP del puerto por DHCP (típico hacia el ISP).', 'Router(config-if)# ip address dhcp', 'show ip interface brief'],
  ['interfaces', 'interface-config', 'ipv6 address', 'ipv6 address <prefijo>/<longitud>', 'Asigna una dirección IPv6.', 'Router(config-if)# ipv6 address 2001:db8:1::1/64', 'show ipv6 interface brief'],
  ['interfaces', 'interface-config', 'interface vlan (SVI)', 'interface vlan <id>', 'Crea la interfaz virtual de una VLAN para darle IP al switch.', 'Switch(config)# interface vlan 99\nSwitch(config-if)# ip address 192.168.99.2 255.255.255.0\nSwitch(config-if)# no shutdown', 'show ip interface brief', 'switch'],
  ['interfaces', 'global-config', 'ip default-gateway', 'ip default-gateway <ip>', 'Define el default gateway de un switch de capa 2.', 'Switch(config)# ip default-gateway 192.168.99.1', 'show ip route', 'switch'],
  ['interfaces', 'interface-config', 'encapsulation dot1Q', 'encapsulation dot1Q <vlan>', 'En una subinterfaz de router, etiqueta el tráfico de una VLAN (router-on-a-stick).', 'Router(config)# interface g0/0.10\nRouter(config-subif)# encapsulation dot1Q 10\nRouter(config-subif)# ip address 192.168.10.1 255.255.255.0', 'show ip interface brief', 'router'],
  ['interfaces', 'interface-config', 'clock rate', 'clock rate <bps>', 'Fija el reloj en el extremo DCE de un enlace serial.', 'Router(config-if)# clock rate 64000', 'show controllers serial 0/0/0', 'router'],
  // vlans
  ['vlans', 'global-config', 'vlan', 'vlan <id>', 'Crea una VLAN y entra a su configuración.', 'Switch(config)# vlan 10', 'show vlan brief', 'switch'],
  ['vlans', 'vlan-config', 'name', 'name <nombre>', 'Da nombre a la VLAN.', 'Switch(config-vlan)# name VENTAS', 'show vlan brief', 'switch'],
  ['vlans', 'interface-config', 'switchport mode access', 'switchport mode access', 'Convierte el puerto en access port (una sola VLAN, para equipos finales).', 'Switch(config-if)# switchport mode access', 'show interfaces switchport', 'switch'],
  ['vlans', 'interface-config', 'switchport access vlan', 'switchport access vlan <id>', 'Asigna el access port a una VLAN.', 'Switch(config-if)# switchport access vlan 10', 'show vlan brief', 'switch'],
  ['vlans', 'interface-config', 'switchport mode trunk', 'switchport mode trunk', 'Convierte el puerto en trunk (transporta varias VLAN etiquetadas con 802.1Q).', 'Switch(config-if)# switchport mode trunk', 'show interfaces trunk', 'switch'],
  ['vlans', 'interface-config', 'switchport trunk allowed vlan', 'switchport trunk allowed vlan {<lista> | add <lista> | remove <lista>}', 'Limita qué VLAN viajan por el trunk (sin "add" reemplaza la lista completa).', 'Switch(config-if)# switchport trunk allowed vlan add 20', 'show interfaces trunk', 'switch'],
  ['vlans', 'interface-config', 'switchport trunk native vlan', 'switchport trunk native vlan <id>', 'Define la VLAN sin etiqueta del trunk; debe coincidir en ambos extremos.', 'Switch(config-if)# switchport trunk native vlan 99', 'show interfaces trunk', 'switch'],
  ['vlans', 'interface-config', 'switchport voice vlan', 'switchport voice vlan <id>', 'Asigna una VLAN de voz a un puerto donde hay teléfono IP y PC.', 'Switch(config-if)# switchport voice vlan 150', 'show interfaces switchport', 'switch'],
  ['vlans', 'interface-config', 'switchport nonegotiate', 'switchport nonegotiate', 'Desactiva DTP: evita que el puerto negocie convertirse en trunk.', 'Switch(config-if)# switchport nonegotiate', 'show interfaces switchport', 'switch'],
  ['vlans', 'global-config', 'spanning-tree mode', 'spanning-tree mode {pvst | rapid-pvst | mst}', 'Elige la versión de Spanning Tree que evita bucles de capa 2.', 'Switch(config)# spanning-tree mode rapid-pvst', 'show spanning-tree', 'switch'],
  ['vlans', 'interface-config', 'spanning-tree portfast', 'spanning-tree portfast', 'Pone el access port en forwarding de inmediato (solo para equipos finales, nunca hacia otro switch).', 'Switch(config-if)# spanning-tree portfast', 'show spanning-tree interface <puerto> portfast', 'switch'],
  ['vlans', 'interface-config', 'channel-group', 'channel-group <n> mode {active | passive | on}', 'Agrupa puertos en un EtherChannel (LACP con active/passive).', 'Switch(config-if-range)# channel-group 1 mode active', 'show etherchannel summary', 'switch'],
  ['vlans', 'global-config', 'ip routing', 'ip routing', 'Activa el routing en un switch de capa 3 (inter-VLAN routing con SVIs).', 'Switch(config)# ip routing', 'show ip route', 'switch'],
  // routing
  ['routing', 'global-config', 'ip route', 'ip route <red> <máscara> {<next-hop> | <interfaz>} [<distancia>]', 'Crea una ruta estática; con 0.0.0.0 0.0.0.0 es la ruta por defecto.', 'Router(config)# ip route 0.0.0.0 0.0.0.0 203.0.113.1', 'show ip route static'],
  ['routing', 'global-config', 'router ospf', 'router ospf <process-id>', 'Inicia el proceso OSPF (el process-id es local).', 'Router(config)# router ospf 1', 'show ip protocols'],
  ['routing', 'router-config', 'network (OSPF)', 'network <red> <wildcard> area <n>', 'Activa OSPF en las interfaces dentro de esa red; usa la wildcard mask (inversa de la máscara).', 'Router(config-router)# network 192.168.1.0 0.0.0.255 area 0', 'show ip ospf neighbor'],
  ['routing', 'router-config', 'router-id', 'router-id <a.b.c.d>', 'Fija el identificador del router en OSPF.', 'Router(config-router)# router-id 1.1.1.1', 'show ip ospf'],
  ['routing', 'router-config', 'passive-interface', 'passive-interface <interfaz>', 'Anuncia la red pero no envía hellos por esa interfaz (la LAN de usuarios).', 'Router(config-router)# passive-interface g0/1', 'show ip protocols'],
  ['routing', 'router-config', 'default-information originate', 'default-information originate', 'Anuncia la ruta por defecto a los vecinos OSPF.', 'Router(config-router)# default-information originate', 'show ip route ospf'],
  ['routing', 'global-config', 'router rip', 'router rip', 'Inicia RIP (usa version 2 y no auto-summary).', 'Router(config)# router rip\nRouter(config-router)# version 2\nRouter(config-router)# no auto-summary\nRouter(config-router)# network 192.168.1.0', 'show ip route rip'],
  ['routing', 'global-config', 'router eigrp', 'router eigrp <as>', 'Inicia EIGRP con un número de sistema autónomo común a los vecinos.', 'Router(config)# router eigrp 100\nRouter(config-router)# network 10.0.0.0 0.255.255.255', 'show ip eigrp neighbors'],
  ['routing', 'global-config', 'ipv6 unicast-routing', 'ipv6 unicast-routing', 'Activa el reenvío de paquetes IPv6.', 'Router(config)# ipv6 unicast-routing', 'show ipv6 interface brief', 'router'],
  ['routing', 'global-config', 'ipv6 route', 'ipv6 route <prefijo>/<longitud> <next-hop>', 'Ruta estática IPv6.', 'Router(config)# ipv6 route ::/0 2001:db8:acad::1', 'show ipv6 route', 'router'],
  // dhcp
  ['dhcp', 'global-config', 'ip dhcp excluded-address', 'ip dhcp excluded-address <inicio> [<fin>]', 'Reserva direcciones que el servidor DHCP no debe entregar (gateway, servers).', 'Router(config)# ip dhcp excluded-address 192.168.10.1 192.168.10.20', 'show running-config | include excluded'],
  ['dhcp', 'global-config', 'ip dhcp pool', 'ip dhcp pool <nombre>', 'Crea un pool DHCP y entra a su configuración.', 'Router(config)# ip dhcp pool LAN10', 'show ip dhcp pool'],
  ['dhcp', 'dhcp-config', 'network (DHCP)', 'network <red> <máscara>', 'Define el rango que entrega el pool.', 'Router(dhcp-config)# network 192.168.10.0 255.255.255.0', 'show ip dhcp pool'],
  ['dhcp', 'dhcp-config', 'default-router', 'default-router <ip>', 'Default gateway que reciben los clientes.', 'Router(dhcp-config)# default-router 192.168.10.1', 'show ip dhcp binding'],
  ['dhcp', 'dhcp-config', 'dns-server', 'dns-server <ip> [<ip2>]', 'Servidores DNS que reciben los clientes.', 'Router(dhcp-config)# dns-server 8.8.8.8 1.1.1.1', 'show ip dhcp binding'],
  ['dhcp', 'dhcp-config', 'lease', 'lease {<días> [<horas> [<min>]] | infinite}', 'Duración del lease de las direcciones.', 'Router(dhcp-config)# lease 7', 'show ip dhcp pool'],
  ['dhcp', 'interface-config', 'ip helper-address', 'ip helper-address <ip-del-servidor-dhcp>', 'Reenvía los broadcast DHCP de la LAN a un servidor en otra red (DHCP relay).', 'Router(config-if)# ip helper-address 10.0.0.5', 'show running-config interface <interfaz>', 'router'],
  ['dhcp', 'global-config', 'ip dhcp snooping', 'ip dhcp snooping [vlan <lista>]', 'Activa DHCP snooping: bloquea servidores DHCP falsos en puertos no confiables.', 'Switch(config)# ip dhcp snooping\nSwitch(config)# ip dhcp snooping vlan 10', 'show ip dhcp snooping', 'switch'],
  // acl
  ['acl', 'global-config', 'access-list (estándar)', 'access-list <1-99> {permit | deny} <origen> <wildcard>', 'ACL numerada estándar: filtra solo por IP de origen. Se coloca cerca del destino.', 'Router(config)# access-list 10 permit 192.168.10.0 0.0.0.255', 'show access-lists'],
  ['acl', 'global-config', 'access-list (extendida)', 'access-list <100-199> {permit | deny} <protocolo> <origen> <wildcard> <destino> <wildcard> [eq <puerto>]', 'ACL numerada extendida: protocolo, origen, destino y puerto. Se coloca cerca del origen.', 'Router(config)# access-list 100 permit tcp 192.168.10.0 0.0.0.255 any eq 80', 'show access-lists'],
  ['acl', 'global-config', 'ip access-list', 'ip access-list {standard | extended} <nombre>', 'ACL con nombre: permite editar y borrar líneas individuales.', 'Router(config)# ip access-list extended BLOQUEO-WEB', 'show access-lists'],
  ['acl', 'acl-config', 'permit / deny', '{permit | deny} <protocolo> <origen> <destino> [eq <puerto>]', 'Línea de una ACL con nombre. Hay un deny implícito al final.', 'Router(config-ext-nacl)# deny tcp host 192.168.10.5 any eq 23\nRouter(config-ext-nacl)# permit ip any any', 'show access-lists'],
  ['acl', 'interface-config', 'ip access-group', 'ip access-group {<número> | <nombre>} {in | out}', 'Aplica la ACL a una interfaz en un sentido. Sin este paso la ACL no filtra nada.', 'Router(config-if)# ip access-group BLOQUEO-WEB in', 'show ip interface <interfaz> | include access list'],
  ['acl', 'line-config', 'access-class', 'access-class <acl> in', 'Aplica una ACL estándar a las líneas vty para limitar quién puede entrar por SSH/Telnet.', 'Router(config-line)# access-class 10 in', 'show running-config | section line vty'],
  ['acl', 'global-config', 'remark', 'access-list <n> remark <texto>', 'Comentario para documentar una ACL.', 'Router(config)# access-list 100 remark Permite web de la LAN', 'show access-lists'],
  ['acl', 'privileged-exec', 'clear access-list counters', 'clear access-list counters [<acl>]', 'Pone a cero los contadores de coincidencias para probar una ACL.', 'Router# clear access-list counters 100', 'show access-lists'],
  // nat
  ['nat', 'interface-config', 'ip nat inside', 'ip nat inside', 'Marca la interfaz como lado interno (LAN).', 'Router(config-if)# ip nat inside', 'show ip nat statistics', 'router'],
  ['nat', 'interface-config', 'ip nat outside', 'ip nat outside', 'Marca la interfaz como lado externo (hacia Internet).', 'Router(config-if)# ip nat outside', 'show ip nat statistics', 'router'],
  ['nat', 'global-config', 'ip nat inside source static', 'ip nat inside source static <ip-local> <ip-global>', 'NAT estático uno a uno (publicar un server).', 'Router(config)# ip nat inside source static 192.168.10.10 203.0.113.10', 'show ip nat translations', 'router'],
  ['nat', 'global-config', 'ip nat pool', 'ip nat pool <nombre> <ip-inicio> <ip-fin> netmask <máscara>', 'Define un pool de direcciones públicas para NAT dinámico.', 'Router(config)# ip nat pool PUBLICO 203.0.113.20 203.0.113.30 netmask 255.255.255.0', 'show ip nat translations', 'router'],
  ['nat', 'global-config', 'ip nat inside source list', 'ip nat inside source list <acl> {pool <nombre> | interface <if>} [overload]', 'NAT dinámico; con overload es PAT (muchas IP internas comparten una pública).', 'Router(config)# ip nat inside source list 1 interface g0/1 overload', 'show ip nat translations', 'router'],
  ['nat', 'privileged-exec', 'clear ip nat translation', 'clear ip nat translation *', 'Borra las traducciones dinámicas (útil al probar).', 'Router# clear ip nat translation *', 'show ip nat translations', 'router'],
  // security & management
  ['security', 'global-config', 'enable secret', 'enable secret <contraseña>', 'Protege el modo privilegiado con hash (usa esto, no enable password).', 'Router(config)# enable secret Cl4ve!Fuerte', 'show running-config | include enable'],
  ['security', 'global-config', 'service password-encryption', 'service password-encryption', 'Cifra ligeramente (tipo 7, reversible) las contraseñas en texto claro de la configuración.', 'Router(config)# service password-encryption', 'show running-config | include password'],
  ['security', 'line-config', 'password + login (console)', 'line console 0 / password <p> / login', 'Protege el acceso por el puerto de consola.', 'Router(config)# line console 0\nRouter(config-line)# password cisco123\nRouter(config-line)# login', 'show running-config | section line con'],
  ['security', 'global-config', 'username', 'username <usuario> secret <contraseña>', 'Crea un usuario local con contraseña con hash.', 'Router(config)# username admin secret Adm1n!2025', 'show running-config | include username'],
  ['security', 'global-config', 'ip domain-name', 'ip domain-name <dominio>', 'Necesario junto con el hostname para generar claves RSA de SSH.', 'Router(config)# ip domain-name redlab.local', 'show running-config | include domain-name'],
  ['security', 'global-config', 'crypto key generate rsa', 'crypto key generate rsa modulus <bits>', 'Genera las claves para SSH (usa 2048 bits o más).', 'Router(config)# crypto key generate rsa modulus 2048', 'show crypto key mypubkey rsa'],
  ['security', 'global-config', 'ip ssh version 2', 'ip ssh version 2', 'Obliga a usar SSH versión 2.', 'Router(config)# ip ssh version 2', 'show ip ssh'],
  ['security', 'line-config', 'transport input ssh', 'transport input ssh', 'Permite solo SSH en las líneas vty (rechaza Telnet, que va en texto plano).', 'Router(config)# line vty 0 15\nRouter(config-line)# login local\nRouter(config-line)# transport input ssh', 'show running-config | section line vty'],
  ['security', 'line-config', 'exec-timeout', 'exec-timeout <min> [<seg>]', 'Cierra la sesión inactiva tras ese tiempo.', 'Router(config-line)# exec-timeout 5 0', 'show running-config | section line'],
  ['security', 'global-config', 'login block-for', 'login block-for <seg> attempts <n> within <seg>', 'Bloquea el login tras varios intentos fallidos (contra fuerza bruta).', 'Router(config)# login block-for 120 attempts 3 within 60', 'show login'],
  ['security', 'interface-config', 'switchport port-security', 'switchport port-security', 'Activa port security: limita qué MAC pueden usar el puerto (requiere mode access).', 'Switch(config-if)# switchport mode access\nSwitch(config-if)# switchport port-security\nSwitch(config-if)# switchport port-security maximum 2\nSwitch(config-if)# switchport port-security mac-address sticky\nSwitch(config-if)# switchport port-security violation shutdown', 'show port-security interface <puerto>', 'switch'],
  ['security', 'global-config', 'ntp server', 'ntp server <ip>', 'Sincroniza el reloj con un servidor NTP (logs coherentes).', 'Router(config)# ntp server 192.168.1.10', 'show ntp status'],
  ['security', 'global-config', 'logging host', 'logging host <ip>', 'Envía los logs a un servidor syslog.', 'Router(config)# logging host 192.168.1.50', 'show logging'],
  ['security', 'global-config', 'cdp / lldp', 'no cdp run | lldp run', 'Controla los protocolos de descubrimiento de vecinos (apaga CDP donde no sea necesario).', 'Router(config)# no cdp run', 'show cdp neighbors'],
  ['security', 'global-config', 'snmp-server community', 'snmp-server community <texto> {ro | rw}', 'Define una comunidad SNMP v2c (preferible v3; evita "public").', 'Router(config)# snmp-server community Lectura2025 ro', 'show snmp'],
  // show
  ['show', 'privileged-exec', 'show running-config', 'show running-config [| include|section|begin <texto>]', 'Muestra la configuración activa en RAM.', 'Router# show running-config | section interface', ''],
  ['show', 'privileged-exec', 'show startup-config', 'show startup-config', 'Muestra la configuración guardada en NVRAM, la que se carga al arrancar.', 'Router# show startup-config', ''],
  ['show', 'privileged-exec', 'show ip interface brief', 'show ip interface brief', 'Resumen de interfaces: IP, Status y Protocol (up/up = funciona).', 'Router# show ip interface brief', ''],
  ['show', 'privileged-exec', 'show interfaces', 'show interfaces [<interfaz>]', 'Detalle de una interfaz: estado, MTU, errores y contadores.', 'Router# show interfaces g0/0', ''],
  ['show', 'privileged-exec', 'show ip route', 'show ip route [<protocolo>]', 'Tabla de rutas; C conectada, S estática, O OSPF, * candidata a default.', 'Router# show ip route', ''],
  ['show', 'privileged-exec', 'show version', 'show version', 'Versión de IOS, memoria, uptime y registro de configuración.', 'Router# show version', ''],
  ['show', 'privileged-exec', 'show vlan brief', 'show vlan brief', 'VLAN existentes y los puertos de acceso de cada una.', 'Switch# show vlan brief', '', 'switch'],
  ['show', 'privileged-exec', 'show mac address-table', 'show mac address-table [dynamic] [vlan <id>]', 'Tabla de direcciones MAC aprendidas por puerto.', 'Switch# show mac address-table dynamic', '', 'switch'],
  ['show', 'privileged-exec', 'show cdp neighbors', 'show cdp neighbors [detail]', 'Equipos Cisco vecinos directamente conectados.', 'Router# show cdp neighbors detail', ''],
  ['show', 'privileged-exec', 'show arp', 'show arp', 'Tabla ARP: IP a MAC de la red local.', 'Router# show arp', '', 'router'],
  ['show', 'privileged-exec', 'ping', 'ping <destino>', 'Prueba conectividad; ! es éxito, . es timeout, U es destino inalcanzable.', 'Router# ping 192.168.1.1', ''],
  ['show', 'privileged-exec', 'traceroute', 'traceroute <destino>', 'Muestra los saltos hasta el destino.', 'Router# traceroute 8.8.8.8', ''],
  ['show', 'privileged-exec', 'show ip protocols', 'show ip protocols', 'Protocolos de routing activos, redes anunciadas y vecinos.', 'Router# show ip protocols', ''],
  ['show', 'privileged-exec', 'show logging', 'show logging', 'Buffer de logs local y nivel configurado.', 'Router# show logging', ''],
  ['show', 'privileged-exec', 'debug', 'debug <función>', 'Muestra eventos en vivo; consume CPU. Se apaga con undebug all.', 'Router# debug ip icmp', ''],
  // save / restore
  ['save', 'privileged-exec', 'copy running-config startup-config', 'copy running-config startup-config', 'Guarda la configuración activa para que sobreviva al reinicio (abreviado: wr).', 'Router# copy running-config startup-config', 'show startup-config'],
  ['save', 'privileged-exec', 'copy running-config tftp', 'copy running-config tftp:', 'Respalda la configuración en un servidor TFTP.', 'Router# copy running-config tftp:', 'show flash:'],
  ['save', 'privileged-exec', 'copy tftp running-config', 'copy tftp: running-config', 'Restaura una configuración desde TFTP (se fusiona con la actual).', 'Router# copy tftp: running-config', 'show running-config'],
  ['save', 'privileged-exec', 'erase startup-config', 'erase startup-config', 'Borra la configuración guardada; con reload deja el equipo de fábrica.', 'Router# erase startup-config', 'show startup-config'],
  ['save', 'privileged-exec', 'reload', 'reload [in <min>]', 'Reinicia el equipo (pregunta si guardar los cambios).', 'Router# reload', 'show version'],
  ['show', 'privileged-exec', 'show flash', 'show flash:', 'Archivos en flash: imágenes de IOS y respaldos.', 'Router# show flash:', ''],
  ['save', 'global-config', 'boot system', 'boot system flash:<imagen.bin>', 'Elige qué imagen de IOS arranca.', 'Router(config)# boot system flash:c2900-universalk9-mz.bin', 'show boot'],
];

export const IOS_COMMANDS: readonly IosCommand[] = rows.map(R);

export function iosCommandsByGroup(group: IosGroup): IosCommand[] {
  return IOS_COMMANDS.filter((c) => c.group === group);
}

export interface IosSearchResult {
  command: IosCommand;
  score: number;
}

/** Search by command, purpose, syntax or example (Spanish or English). */
export function searchIosCommands(query: string, options: { group?: IosGroup; platform?: Exclude<IosPlatform, 'both'>; limit?: number } = {}): IosSearchResult[] {
  const q = normalizeSearch(query);
  if (q === '') return [];
  const qt = q.split(' ').filter((t) => t.length > 1);
  const out: IosSearchResult[] = [];
  for (const c of IOS_COMMANDS) {
    if (options.group && c.group !== options.group) continue;
    if (options.platform && c.platform !== 'both' && c.platform !== options.platform) continue;
    const name = normalizeSearch(c.command);
    const purpose = normalizeSearch(c.purpose);
    const rest = normalizeSearch(`${c.syntax} ${c.example} ${c.verify}`);
    let score = 0;
    if (name === q) score += 100;
    else if (name.startsWith(q)) score += 60;
    else if (name.includes(q)) score += 40;
    if (purpose.includes(q)) score += 25;
    const purposeWords = purpose.split(' ');
    for (const t of qt) {
      const stem = t.length >= 5 ? t.slice(0, 5) : t;
      if (name.split(' ').includes(t)) score += 12;
      else if (name.includes(stem)) score += 4;
      if (purposeWords.includes(t)) score += 5;
      else if (purpose.includes(stem)) score += 4;
      if (rest.includes(stem)) score += 1;
    }
    if (score > 0) out.push({ command: c, score });
  }
  out.sort((a, b) => b.score - a.score || a.command.command.localeCompare(b.command.command));
  return out.slice(0, options.limit ?? 20);
}
