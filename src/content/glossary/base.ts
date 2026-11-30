import type { GlossaryCategory, GlossaryEntry } from './types';

function t(
  id: string,
  term: string,
  category: GlossaryCategory,
  definition: string,
  aka?: string[],
  related?: string[],
): GlossaryEntry {
  return { id, term, category, definition, ...(aka ? { aka } : {}), ...(related ? { related } : {}) };
}

export const terms: GlossaryEntry[] = [
  // ---- redes ----
  t('ip-address', 'IP address', 'redes', 'Número que identifica a un equipo dentro de una red, por ejemplo 192.168.1.10. Con él los demás equipos saben a dónde enviarle datos.', ['dirección IP', 'IP'], ['subnet-mask', 'mac-address']),
  t('subnet-mask', 'subnet mask', 'redes', 'Valor que indica qué parte de una IP address identifica la red y cuál identifica al equipo, por ejemplo 255.255.255.0. Con ella un equipo decide si el destino está en su misma red.', ['máscara de subred', 'netmask'], ['cidr', 'ip-address']),
  t('cidr', 'CIDR', 'redes', 'Forma corta de escribir una red con su máscara: 192.168.1.0/24 significa que los primeros 24 bits identifican la red. Cuanto mayor es el número tras la barra, más pequeña es la red.', ['notación CIDR', 'prefijo', 'prefix length'], ['subnet-mask']),
  t('subnet', 'subnet', 'redes', 'Porción de una red más grande, separada para ordenar o aislar equipos. Cada subnet tiene su propio rango de direcciones.', ['subred'], ['cidr', 'subnet-mask']),
  t('default-gateway', 'default gateway', 'redes', 'Dirección del router al que un equipo envía todo el tráfico cuyo destino está fuera de su red. Sin default gateway, el equipo solo habla con su propia red.', ['puerta de enlace', 'gateway'], ['router', 'subnet-mask']),
  t('mac-address', 'MAC address', 'redes', 'Identificador de 48 bits grabado en cada tarjeta de red, escrito como AA:BB:CC:DD:EE:FF. Se usa para entregar tramas dentro de la misma red local.', ['dirección MAC', 'MAC'], ['arp', 'ip-address']),
  t('arp', 'ARP', 'redes', 'Protocolo que descubre la MAC address que corresponde a una IP address dentro de la red local. Un equipo pregunta por broadcast "¿quién tiene esta IP?" y el dueño responde.', ['Address Resolution Protocol'], ['mac-address', 'broadcast']),
  t('broadcast', 'broadcast', 'redes', 'Mensaje que se envía a todos los equipos de una red local a la vez. Los routers no lo reenvían a otras redes.', ['difusión'], ['broadcast-domain', 'arp']),
  t('broadcast-domain', 'broadcast domain', 'redes', 'Conjunto de equipos que reciben los mismos broadcast. Un router o una VLAN separan un broadcast domain de otro.', ['dominio de broadcast'], ['broadcast', 'vlan']),
  t('bandwidth', 'bandwidth', 'redes', 'Capacidad máxima de un enlace para transportar datos, medida en bits por segundo (por ejemplo 1 Gbps). No es lo mismo que la velocidad real que obtienes.', ['ancho de banda'], ['latency', 'throughput']),
  t('throughput', 'throughput', 'redes', 'Cantidad de datos que realmente se transfieren por segundo en un momento dado. Siempre es igual o menor que el bandwidth del enlace.', ['rendimiento', 'caudal'], ['bandwidth']),
  t('latency', 'latency', 'redes', 'Tiempo que tarda un paquete en ir de un equipo a otro, normalmente medido en milisegundos. El ping muestra la latency de ida y vuelta.', ['latencia', 'retardo'], ['ping', 'bandwidth']),
  t('packet-loss', 'packet loss', 'redes', 'Porcentaje de paquetes que no llegan a su destino. Una pérdida alta indica un enlace defectuoso, saturado o mal configurado.', ['pérdida de paquetes'], ['ping']),
  t('ping', 'ping', 'redes', 'Comando que envía mensajes ICMP echo a un equipo y mide si responde y cuánto tarda. Es la primera prueba para saber si hay conectividad.', ['prueba de conectividad', 'ICMP echo'], ['latency', 'traceroute']),
  t('traceroute', 'traceroute', 'redes', 'Comando que muestra los routers por los que pasa un paquete hasta llegar al destino. Sirve para encontrar en qué salto se corta o se retrasa el tráfico.', ['tracert', 'trazar ruta'], ['ping', 'router']),
  t('dns', 'DNS', 'redes', 'Servicio que traduce nombres como www.ejemplo.com a direcciones IP. Sin DNS tendrías que recordar la IP de cada sitio.', ['sistema de nombres de dominio', 'resolución de nombres'], ['ip-address', 'hostname']),
  t('hostname', 'hostname', 'redes', 'Nombre que identifica a un equipo en la red, como "sw-core-01" o "srv-web". Conviene que siga una convención clara para ubicar el equipo fácilmente.', ['nombre de host'], ['dns']),
  t('nat', 'NAT', 'redes', 'Técnica en la que un router cambia las IP address privadas de la red interna por una IP pública al salir a internet. Permite que muchos equipos compartan una sola IP pública.', ['traducción de direcciones', 'Network Address Translation'], ['router', 'ip-address']),
  t('tcp', 'TCP', 'redes', 'Protocolo que entrega los datos en orden y confirma su llegada, reenviando lo que se pierde. Lo usan la web, el correo y SSH.', ['Transmission Control Protocol'], ['udp', 'port']),
  t('udp', 'UDP', 'redes', 'Protocolo que envía datos sin confirmar su llegada. Es más rápido y ligero que TCP; lo usan DNS, voz y video.', ['User Datagram Protocol'], ['tcp', 'port']),
  t('port', 'port', 'redes', 'Número (0 a 65535) que identifica un servicio dentro de un equipo, por ejemplo 22 para SSH o 443 para HTTPS. Junto con la IP address indica exactamente a qué programa va el tráfico.', ['puerto', 'puerto TCP/UDP'], ['tcp', 'udp']),
  t('lan', 'LAN', 'redes', 'Red local que conecta equipos cercanos, como una oficina o un laboratorio. Normalmente es propia y de alta velocidad.', ['red de área local'], ['wan']),
  t('wan', 'WAN', 'redes', 'Red que conecta ubicaciones distantes, por ejemplo dos sucursales a través de un proveedor de internet.', ['red de área amplia'], ['lan']),
  t('mtu', 'MTU', 'redes', 'Tamaño máximo de un paquete que un enlace puede transportar sin fragmentarlo; en Ethernet es 1500 bytes. Un MTU mal ajustado causa lentitud o conexiones que se cuelgan.', ['unidad máxima de transmisión'], ['bandwidth']),

  // ---- switching ----
  t('switch', 'switch', 'switching', 'Equipo que conecta dispositivos de una misma red local y reenvía cada trama solo al puerto del destino, usando la MAC address. Es el punto de unión de una LAN.', ['conmutador'], ['mac-table', 'vlan']),
  t('mac-table', 'MAC address table', 'switching', 'Tabla donde el switch guarda qué MAC address está detrás de cada puerto. La aprende sola mirando el origen de las tramas que recibe.', ['tabla MAC', 'CAM table'], ['switch', 'mac-address']),
  t('vlan', 'VLAN', 'switching', 'Red lógica creada dentro de un switch que separa equipos como si estuvieran en switches distintos. Se identifica con un número (1 a 4094).', ['red de área local virtual', 'LAN virtual'], ['trunk', 'access-port', 'broadcast-domain']),
  t('access-port', 'access port', 'switching', 'Puerto de switch que pertenece a una sola VLAN y se conecta a un equipo final como una PC o impresora. El equipo no sabe que existen VLAN.', ['puerto de acceso'], ['trunk', 'vlan']),
  t('trunk', 'trunk', 'switching', 'Enlace entre switches (o hacia un router) que transporta el tráfico de varias VLAN a la vez, marcando cada trama con su número de VLAN.', ['enlace troncal', '802.1Q'], ['vlan', 'access-port']),
  t('native-vlan', 'native VLAN', 'switching', 'VLAN cuyo tráfico viaja sin etiqueta por un trunk. Debe coincidir en ambos extremos o aparecen errores y fugas entre VLAN.', ['VLAN nativa'], ['trunk']),
  t('stp', 'STP', 'switching', 'Protocolo que evita bucles entre switches bloqueando los enlaces redundantes y reactivándolos si falla el principal. Un bucle sin STP satura la red en segundos.', ['Spanning Tree Protocol', 'árbol de expansión'], ['switch', 'broadcast']),
  t('uplink', 'uplink', 'switching', 'Enlace que sube de un switch de acceso hacia un switch de nivel superior o hacia el router. Suele ser más rápido que los puertos de usuario.', ['enlace ascendente'], ['switch', 'trunk']),
  t('port-security', 'port security', 'switching', 'Función del switch que limita qué MAC address pueden usar un puerto. Si aparece una no permitida, el puerto puede bloquearse.', ['seguridad de puerto'], ['mac-address', 'switch']),
  t('etherchannel', 'EtherChannel', 'switching', 'Agrupación de varios enlaces físicos en uno lógico para sumar bandwidth y tener redundancia. También se conoce como link aggregation o LACP.', ['agregación de enlaces', 'LAG', 'LACP', 'port-channel'], ['uplink']),
  t('poe', 'PoE', 'switching', 'Tecnología que alimenta un dispositivo (teléfono IP, cámara, access point) con electricidad por el mismo cable de red que transporta los datos.', ['Power over Ethernet', 'alimentación por Ethernet'], ['switch']),

  // ---- routing ----
  t('router', 'router', 'routing', 'Equipo que conecta redes distintas y decide por dónde enviar cada paquete según su IP de destino. Es lo que une tu LAN con otras redes e internet.', ['enrutador'], ['routing-table', 'default-gateway']),
  t('routing-table', 'routing table', 'routing', 'Lista de redes que un router conoce y por qué interfaz o siguiente salto alcanzarlas. El router busca en ella la ruta más específica para cada paquete.', ['tabla de rutas', 'tabla de enrutamiento'], ['router', 'static-route']),
  t('static-route', 'static route', 'routing', 'Ruta que un administrador escribe a mano en el router. Es simple y predecible, pero no se adapta si algo falla.', ['ruta estática'], ['routing-table', 'ospf']),
  t('ospf', 'OSPF', 'routing', 'Protocolo de routing dinámico en el que los routers comparten el mapa de la red y calculan por sí mismos el mejor camino. Se adapta solo cuando un enlace cae.', ['Open Shortest Path First'], ['routing-table', 'router']),
  t('inter-vlan-routing', 'inter-VLAN routing', 'routing', 'Proceso que permite que equipos de VLAN distintas se comuniquen, porque cada VLAN es una red aparte y necesita un router o un switch de capa 3.', ['enrutamiento entre VLAN', 'router-on-a-stick'], ['vlan', 'router']),
  t('acl', 'ACL', 'routing', 'Lista de reglas permit/deny que un router o firewall revisa de arriba abajo para decidir qué tráfico pasa. Al final siempre hay un deny implícito.', ['lista de control de acceso'], ['firewall', 'router']),
  t('next-hop', 'next hop', 'routing', 'Siguiente router al que se envía un paquete en su camino hacia el destino. Cada ruta indica su next hop.', ['siguiente salto'], ['routing-table']),
  t('loopback', 'loopback', 'routing', 'Interfaz virtual que siempre está activa y no depende de ningún cable. Se usa como dirección estable de un equipo; 127.0.0.1 es el loopback de cada sistema.', ['interfaz de bucle invertido'], ['ip-address']),

  // ---- servicios ----
  t('dhcp', 'DHCP', 'servicios', 'Servicio que entrega automáticamente IP address, subnet mask, default gateway y DNS a los equipos que se conectan. Evita configurar cada equipo a mano.', ['Dynamic Host Configuration Protocol', 'asignación automática de IP'], ['lease', 'ip-address']),
  t('lease', 'lease', 'servicios', 'Tiempo durante el cual un servidor DHCP presta una IP address a un equipo. Cuando vence, el equipo debe renovarla o la pierde.', ['concesión', 'arrendamiento'], ['dhcp']),
  t('dhcp-relay', 'DHCP relay', 'servicios', 'Función de un router que reenvía las solicitudes DHCP de una red al servidor DHCP ubicado en otra red. En Cisco se configura con ip helper-address.', ['agente de retransmisión DHCP', 'ip helper-address'], ['dhcp', 'router']),
  t('http', 'HTTP/HTTPS', 'servicios', 'Protocolo de la web: el navegador pide páginas a un servidor. HTTPS agrega cifrado para que nadie pueda leer ni alterar el contenido.', ['web', 'HTTPS'], ['port', 'tls']),
  t('ntp', 'NTP', 'servicios', 'Protocolo que sincroniza el reloj de los equipos con una fuente de hora confiable. Con relojes distintos, los logs no se pueden correlacionar y fallan certificados.', ['Network Time Protocol', 'sincronización de hora'], ['syslog']),
  t('syslog', 'syslog', 'servicios', 'Estándar para que los equipos envíen sus mensajes de registro (logs) a un servidor central. Facilita encontrar qué pasó y cuándo.', ['registro de eventos', 'logs'], ['snmp', 'ntp']),
  t('snmp', 'SNMP', 'servicios', 'Protocolo para consultar el estado de equipos de red (CPU, tráfico, temperatura) desde un sistema de monitoreo. Es la base de muchas herramientas de monitoring.', ['Simple Network Management Protocol', 'monitoreo'], ['syslog']),
  t('uptime', 'uptime', 'servicios', 'Tiempo que un equipo o servicio lleva funcionando sin reiniciarse ni caerse. También se usa como porcentaje de disponibilidad, por ejemplo 99,9 %.', ['tiempo en línea', 'disponibilidad'], ['backup']),

  // ---- hardware ----
  t('rack-unit', 'rack unit', 'hardware', 'Medida de altura en un rack: 1U equivale a 4,45 cm. Un servidor "1U" ocupa un espacio y un rack estándar tiene 42U.', ['unidad de rack', 'U'], ['rack', 'patch-panel']),
  t('rack', 'rack', 'hardware', 'Armario metálico de 19 pulgadas donde se montan servidores, switches y paneles ordenados verticalmente, con espacio para cableado, energía y ventilación.', ['gabinete', 'bastidor'], ['rack-unit']),
  t('psu', 'PSU', 'hardware', 'Fuente de poder: convierte la corriente de la pared en los voltajes que usan los componentes. Los servidores suelen tener dos para redundancia.', ['fuente de alimentación', 'power supply'], ['hot-swap', 'ups']),
  t('ups', 'UPS', 'hardware', 'Batería que mantiene los equipos encendidos durante un corte de luz y filtra picos de voltaje, dando tiempo para apagar con orden.', ['sistema de alimentación ininterrumpida', 'no-break'], ['psu']),
  t('hot-swap', 'hot-swap', 'hardware', 'Capacidad de cambiar un componente (disco, fuente, ventilador) con el equipo encendido y sin detener el servicio.', ['intercambio en caliente'], ['raid', 'psu']),
  t('ecc', 'ECC', 'hardware', 'Memoria RAM que detecta y corrige errores de un bit automáticamente. Es estándar en servidores porque un bit alterado puede corromper datos.', ['Error-Correcting Code', 'memoria con corrección de errores'], ['ram']),
  t('ram', 'RAM', 'hardware', 'Memoria de trabajo del servidor donde viven los programas y datos en uso. Es rápida pero se vacía al apagar.', ['memoria'], ['ecc']),
  t('cpu', 'CPU', 'hardware', 'Procesador: el componente que ejecuta las instrucciones de los programas. Se describe por núcleos (cores), hilos y frecuencia.', ['procesador', 'core'], ['ram']),
  t('bmc', 'BMC', 'hardware', 'Mini computadora dentro del servidor que permite encenderlo, ver sensores y abrir su consola por red aunque el sistema operativo esté caído. Se accede por interfaces como iDRAC, iLO o IPMI.', ['Baseboard Management Controller', 'IPMI', 'iDRAC', 'iLO', 'gestión remota'], ['post']),
  t('post', 'POST', 'hardware', 'Autoprueba que el servidor hace al encender para comprobar CPU, memoria y dispositivos antes de cargar el sistema operativo. Si falla, suele avisar con pitidos o luces.', ['Power-On Self-Test', 'autodiagnóstico'], ['bios', 'bmc']),
  t('bios', 'BIOS/UEFI', 'hardware', 'Firmware que inicia el hardware al encender y decide desde qué disco arrancar. Desde ahí se ajustan fecha, orden de arranque y opciones de virtualización.', ['UEFI', 'firmware'], ['post', 'boot']),
  t('boot', 'boot', 'hardware', 'Proceso de arranque: el firmware inicia el hardware, carga el bootloader y este carga el sistema operativo.', ['arranque', 'bootloader'], ['bios', 'post']),
  t('nic', 'NIC', 'hardware', 'Tarjeta o chip de red que conecta un equipo a la red; tiene su propia MAC address. Los servidores suelen tener varias.', ['tarjeta de red', 'network interface card'], ['mac-address']),
  t('sfp', 'SFP', 'hardware', 'Módulo pequeño e intercambiable que se inserta en un puerto de switch para usar fibra o cobre a distintas distancias y velocidades (SFP, SFP+).', ['transceiver', 'transceptor', 'GBIC'], ['fiber', 'uplink']),

  // ---- almacenamiento ----
  t('raid', 'RAID', 'almacenamiento', 'Técnica que combina varios discos en uno solo para ganar velocidad, tolerancia a fallos o ambas. RAID no reemplaza al backup.', ['matriz de discos', 'Redundant Array of Independent Disks'], ['hot-swap', 'backup']),
  t('raid-1', 'RAID 1', 'almacenamiento', 'Espejo: guarda los mismos datos en dos discos. Si uno falla, el otro sigue funcionando; aprovechas la mitad de la capacidad.', ['espejo', 'mirroring'], ['raid']),
  t('raid-5', 'RAID 5', 'almacenamiento', 'Reparte datos y paridad entre tres o más discos; tolera la falla de uno solo. La capacidad útil es la suma de todos menos un disco.', ['paridad distribuida'], ['raid']),
  t('raid-10', 'RAID 10', 'almacenamiento', 'Combina espejos con reparto de datos (mínimo cuatro discos): rápido y tolera fallas, pero solo aprovecha la mitad de la capacidad.', ['RAID 1+0'], ['raid', 'raid-1']),
  t('ssd', 'SSD', 'almacenamiento', 'Disco sin partes móviles que guarda datos en memoria flash. Es mucho más rápido que un disco duro mecánico (HDD).', ['unidad de estado sólido', 'HDD', 'NVMe'], ['raid']),
  t('backup', 'backup', 'almacenamiento', 'Copia de los datos guardada en otro lugar para poder recuperarlos si se pierden, se dañan o se borran. Una copia solo sirve si se comprueba que se puede restaurar.', ['copia de seguridad', 'respaldo'], ['raid', 'rpo']),
  t('rpo', 'RPO', 'almacenamiento', 'Cantidad máxima de datos que puedes permitirte perder, medida en tiempo. Con un RPO de 4 horas, los backup deben hacerse al menos cada 4 horas.', ['Recovery Point Objective'], ['backup']),
  t('filesystem', 'filesystem', 'almacenamiento', 'Forma en que un disco organiza archivos y carpetas (ext4, XFS, NTFS). Hay que crearlo y montarlo antes de poder usar un disco nuevo.', ['sistema de archivos', 'ext4', 'xfs', 'ntfs'], ['mount']),
  t('mount', 'mount', 'almacenamiento', 'Acción de conectar un filesystem a una carpeta del sistema para poder usarlo, por ejemplo /mnt/datos. Los montajes permanentes se definen en /etc/fstab.', ['montar', 'fstab'], ['filesystem']),
  t('nas', 'NAS', 'almacenamiento', 'Dispositivo de almacenamiento conectado a la red que comparte archivos con varios equipos por protocolos como NFS o SMB.', ['almacenamiento en red', 'NFS', 'SMB'], ['raid']),

  // ---- linux ----
  t('ssh', 'SSH', 'linux', 'Protocolo para administrar un equipo remoto por línea de comandos con la conexión cifrada. Usa el puerto 22 y reemplazó a Telnet.', ['Secure Shell', 'acceso remoto'], ['port', 'telnet']),
  t('telnet', 'Telnet', 'linux', 'Protocolo antiguo de acceso remoto que envía todo sin cifrar, incluidas las contraseñas. Debe sustituirse por SSH.', ['acceso remoto inseguro'], ['ssh']),
  t('sudo', 'sudo', 'linux', 'Comando que ejecuta una orden con privilegios de administrador (root) sin iniciar sesión como root. Queda registrado quién lo usó.', ['superusuario', 'root'], ['permissions']),
  t('permissions', 'permissions', 'linux', 'En Linux, cada archivo define qué puede hacer su dueño, su grupo y los demás: leer (r), escribir (w) y ejecutar (x). Se cambian con chmod, por ejemplo chmod 640 archivo.', ['permisos', 'chmod', 'chown'], ['sudo']),
  t('systemd', 'systemd', 'linux', 'Sistema que arranca y supervisa los servicios en la mayoría de distribuciones Linux. Se controla con systemctl (start, stop, enable, status).', ['systemctl', 'servicio', 'daemon'], ['journalctl']),
  t('journalctl', 'journalctl', 'linux', 'Comando que muestra los logs que recolecta systemd. Con -u servicio ves solo los de un servicio y con -f sigues los nuevos en vivo.', ['logs de systemd'], ['systemd', 'syslog']),
  t('package-manager', 'package manager', 'linux', 'Herramienta que instala, actualiza y quita software resolviendo dependencias: apt en Debian/Ubuntu, dnf en Red Hat/Fedora.', ['gestor de paquetes', 'apt', 'dnf', 'yum'], ['systemd']),
  t('cron', 'cron', 'linux', 'Programador de tareas de Linux: ejecuta comandos a horas fijas o con repetición, por ejemplo un backup cada noche.', ['tarea programada', 'crontab'], ['backup']),
  t('process', 'process', 'linux', 'Programa en ejecución. Se listan con ps o top, y se detienen con kill usando su número (PID).', ['proceso', 'PID'], ['cpu']),
  t('iptables', 'iptables/nftables', 'linux', 'Herramientas que definen las reglas del firewall del kernel de Linux: qué paquetes entran, salen o se reenvían.', ['nftables', 'ufw', 'firewalld'], ['firewall']),

  // ---- seguridad ----
  t('firewall', 'firewall', 'seguridad', 'Equipo o software que permite o bloquea tráfico entre redes según reglas (origen, destino, puerto). Aplica una política: lo no permitido se descarta.', ['cortafuegos'], ['acl', 'dmz']),
  t('dmz', 'DMZ', 'seguridad', 'Zona intermedia entre internet y la red interna donde se colocan servidores públicos (web, correo). Si alguno es atacado, la red interna sigue protegida.', ['zona desmilitarizada'], ['firewall']),
  t('vpn', 'VPN', 'seguridad', 'Túnel cifrado que conecta un equipo o una sucursal a otra red a través de internet como si estuvieran en la misma red local.', ['red privada virtual'], ['tls']),
  t('tls', 'TLS', 'seguridad', 'Protocolo que cifra la comunicación y verifica la identidad del servidor con un certificado. Es lo que hay detrás del candado de HTTPS.', ['SSL', 'certificado', 'cifrado'], ['http']),
  t('mfa', 'MFA', 'seguridad', 'Inicio de sesión que exige dos o más pruebas de identidad, por ejemplo contraseña más un código del teléfono. Frena el acceso con contraseñas robadas.', ['autenticación multifactor', '2FA'], ['least-privilege']),
  t('least-privilege', 'least privilege', 'seguridad', 'Principio de dar a cada usuario o servicio solo los permisos que necesita para su tarea, y nada más. Reduce el daño de un error o un ataque.', ['mínimo privilegio'], ['permissions', 'sudo']),
  t('hardening', 'hardening', 'seguridad', 'Reducir la superficie de ataque de un equipo: cerrar puertos que no se usan, quitar servicios innecesarios, cambiar contraseñas por defecto y aplicar parches.', ['endurecimiento', 'bastionado'], ['firewall', 'patch']),
  t('patch', 'patch', 'seguridad', 'Actualización que corrige un error o una vulnerabilidad de seguridad. Aplicarlas a tiempo es una de las tareas de mantenimiento más importantes.', ['parche', 'actualización'], ['hardening']),

  // ---- cableado ----
  t('patch-panel', 'patch panel', 'cableado', 'Panel del rack con muchos conectores donde terminan los cables que llegan de las oficinas. Con cables cortos (patch cords) lo unes al switch, ordenando el cableado.', ['panel de parcheo'], ['patch-cord', 'rack']),
  t('patch-cord', 'patch cord', 'cableado', 'Cable corto con conectores en ambos extremos que une un equipo con el patch panel o dos equipos entre sí.', ['cable de parcheo', 'latiguillo'], ['patch-panel']),
  t('utp', 'UTP', 'cableado', 'Cable de cobre con cuatro pares trenzados sin blindaje, el más usado en redes Ethernet. Se clasifica por categorías (Cat5e, Cat6) y alcanza hasta 100 m.', ['par trenzado', 'Cat5e', 'Cat6', 'Ethernet'], ['rj45', 'straight-through']),
  t('rj45', 'RJ45', 'cableado', 'Conector de ocho pines usado en cables de red de cobre. Se engasta con una pinza siguiendo un orden de colores (T568A o T568B).', ['conector', 'T568B', 'T568A', 'crimpado'], ['utp']),
  t('straight-through', 'straight-through', 'cableado', 'Cable con el mismo orden de colores en ambos extremos. Conecta equipos de distinto tipo, como PC a switch; los equipos modernos con auto-MDIX aceptan cualquiera.', ['cable directo'], ['crossover', 'rj45']),
  t('crossover', 'crossover', 'cableado', 'Cable con pares cruzados entre sus extremos. Conecta equipos del mismo tipo, como switch con switch, en equipos sin auto-MDIX.', ['cable cruzado', 'auto-MDIX'], ['straight-through']),
  t('fiber', 'fiber optic', 'cableado', 'Cable de vidrio que transporta datos con luz. Llega a mayores distancias y velocidades que el cobre y no sufre interferencia eléctrica. Puede ser monomodo o multimodo.', ['fibra óptica', 'monomodo', 'multimodo', 'SMF', 'MMF'], ['sfp']),
  t('console-cable', 'console cable', 'cableado', 'Cable que conecta tu computador al puerto de consola de un switch o router para configurarlo directamente, sin necesidad de red.', ['cable de consola', 'rollover'], ['router', 'switch']),
  t('cable-management', 'cable management', 'cableado', 'Ordenar y etiquetar los cables del rack con peinadores y velcro. Facilita el mantenimiento y mejora la circulación de aire.', ['orden de cables', 'etiquetado'], ['rack', 'patch-panel']),

  // ---- mantenimiento ----
  t('monitoring', 'monitoring', 'mantenimiento', 'Vigilar de forma continua el estado de equipos y servicios (CPU, disco, enlaces) para detectar problemas antes de que los usuarios los noten.', ['monitoreo', 'supervisión'], ['snmp', 'uptime']),
  t('baseline', 'baseline', 'mantenimiento', 'Medición del comportamiento normal de un sistema. Sin baseline no puedes saber si un valor actual es anormal.', ['línea base'], ['monitoring']),
  t('troubleshooting', 'troubleshooting', 'mantenimiento', 'Método ordenado para encontrar la causa de una falla: reproducir el problema, formular hipótesis, probar una a una y verificar la solución.', ['diagnóstico', 'resolución de problemas'], ['ping', 'traceroute']),
  t('failover', 'failover', 'mantenimiento', 'Cambio automático a un componente de respaldo cuando el principal falla, para que el servicio continúe.', ['conmutación por error', 'redundancia'], ['hot-swap', 'uptime']),
  t('change-window', 'change window', 'mantenimiento', 'Horario acordado para hacer cambios en producción, normalmente de poco uso, con plan de reversa por si algo sale mal.', ['ventana de mantenimiento', 'rollback'], ['backup']),
  t('config-backup', 'config backup', 'mantenimiento', 'Copia de la configuración de un equipo de red guardada antes de cada cambio. Permite restaurar un switch o router en minutos.', ['respaldo de configuración', 'running-config'], ['backup']),
  t('firmware', 'firmware', 'mantenimiento', 'Software interno de un dispositivo (BIOS, BMC, switch, disco). Actualizarlo corrige errores, pero conviene hacerlo con plan y sin interrumpir la energía.', ['actualización de firmware'], ['patch', 'bios']),
  t('thermal-throttling', 'thermal throttling', 'mantenimiento', 'Reducción automática de velocidad de la CPU cuando se calienta demasiado. Si el servidor va lento, revisa temperatura, ventiladores y polvo.', ['sobrecalentamiento', 'temperatura'], ['cpu', 'monitoring']),
];
