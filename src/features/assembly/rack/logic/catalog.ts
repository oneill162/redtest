/**
 * Catalog of racks and rack equipment.
 * Generic, vendor-neutral models with figures in the range of real products of each class (they are teaching values,
 * not a datasheet). Names and descriptions are learner-facing: Spanish, technical terms in English.
 */
import type {
  EquipmentCategory,
  EquipmentModel,
  InletType,
  InputPlug,
  OutletType,
  PdType,
  PoeStandard,
  RackModel,
  SiteVoltage,
} from './types';

/** Height of one rack unit (EIA-310): 1.75 in. */
export const U_MM = 44.45;

export const RACKS: RackModel[] = [
  {
    id: 'rack-42u',
    name: 'Rack de piso 42U (profundo)',
    description:
      'Gabinete cerrado de 600 × 1070 mm para servidores. Cuatro postes, puertas perforadas y canal trasero para dos PDU verticales 0U.',
    heightU: 42,
    mounting: 'floor',
    widthMm: 600,
    externalDepthMm: 1070,
    usableDepthMm: 900,
    weightCapacityKg: 1000,
    zeroUSlots: 2,
    baseHeightMm: 100,
  },
  {
    id: 'rack-24u',
    name: 'Rack de piso 24U',
    description:
      'Gabinete de media altura de 600 × 1000 mm. Sirve para un cuarto de comunicaciones o una sala pequeña; los equipos muy profundos quedan justos.',
    heightU: 24,
    mounting: 'floor',
    widthMm: 600,
    externalDepthMm: 1000,
    usableDepthMm: 850,
    weightCapacityKg: 500,
    zeroUSlots: 2,
    baseHeightMm: 100,
  },
  {
    id: 'rack-12u-wall',
    name: 'Rack de pared 12U (poco profundo)',
    description:
      'Gabinete mural de 600 × 600 mm para una sucursal. Poca profundidad y poco peso: aquí no entra un servidor estándar y la carga depende del anclaje a la pared.',
    heightU: 12,
    mounting: 'wall',
    widthMm: 600,
    externalDepthMm: 600,
    usableDepthMm: 500,
    weightCapacityKg: 60,
    zeroUSlots: 0,
    baseHeightMm: null,
  },
];

const PF = 0.95;

export const EQUIPMENT: EquipmentModel[] = [
  // ---- Servers --------------------------------------------------------------------------------------------------
  {
    id: 'srv-1u',
    category: 'server',
    name: 'Servidor 1U (2 PSU hot-swap)',
    shortName: 'Servidor 1U',
    description:
      'Servidor de rack de uso general. Va sobre rails y ocupa casi toda la profundidad; sus dos PSU deben ir a PDUs distintos.',
    rackUnits: 1,
    depthMm: 720,
    weightKg: 18,
    mounting: 'rails',
    airflow: 'front-to-back',
    power: { typicalW: 250, maxW: 500, powerFactor: PF, psuCount: 2, inlet: 'C14' },
  },
  {
    id: 'srv-2u',
    category: 'server',
    name: 'Servidor 2U (2 PSU hot-swap)',
    shortName: 'Servidor 2U',
    description:
      'Servidor con más bahías de disco y tarjetas. Pesa 28 kg: se monta entre dos personas y en la mitad baja del rack.',
    rackUnits: 2,
    depthMm: 760,
    weightKg: 28,
    mounting: 'rails',
    airflow: 'front-to-back',
    power: { typicalW: 400, maxW: 800, powerFactor: PF, psuCount: 2, inlet: 'C14' },
  },
  {
    id: 'srv-4u',
    category: 'server',
    name: 'Servidor 4U para GPU (2 PSU, inlet C20)',
    shortName: 'Servidor 4U GPU',
    description:
      'Servidor de alta densidad. Sus PSU usan inlet C20, así que necesitan outlets C19, y disipa tanto calor como cuatro servidores 1U.',
    rackUnits: 4,
    depthMm: 800,
    weightKg: 45,
    mounting: 'rails',
    airflow: 'front-to-back',
    power: { typicalW: 1000, maxW: 1600, powerFactor: PF, psuCount: 2, inlet: 'C20' },
  },

  // ---- Storage --------------------------------------------------------------------------------------------------
  {
    id: 'stor-2u-12',
    category: 'storage',
    name: 'Storage shelf 2U, 12 bahías (SAS)',
    shortName: 'Storage 2U',
    description:
      'Gabinete de discos (JBOD) con 12 discos de 3.5". Con los discos puestos pesa 26 kg; consume casi lo mismo todo el día porque los discos nunca paran.',
    rackUnits: 2,
    depthMm: 600,
    weightKg: 26,
    mounting: 'rails',
    airflow: 'front-to-back',
    power: { typicalW: 280, maxW: 400, powerFactor: PF, psuCount: 2, inlet: 'C14' },
  },
  {
    id: 'stor-4u-24',
    category: 'storage',
    name: 'Storage shelf 4U, 24 bahías (SAS)',
    shortName: 'Storage 4U',
    description:
      'Gabinete de 24 discos de 3.5". Pesa 42 kg cargado: es de lo primero que se monta, abajo, y a veces conviene sacar los discos para levantarlo.',
    rackUnits: 4,
    depthMm: 700,
    weightKg: 42,
    mounting: 'rails',
    airflow: 'front-to-back',
    power: { typicalW: 550, maxW: 750, powerFactor: PF, psuCount: 2, inlet: 'C14' },
  },

  // ---- Switches, router, firewall ---------------------------------------------------------------------------------
  {
    id: 'sw-24',
    category: 'switch',
    name: 'Switch de acceso 24 puertos',
    shortName: 'Switch 24p',
    description: 'Switch Gigabit de 24 puertos con 4 uplinks SFP+. Se fija por las orejas con cage nuts; una sola PSU.',
    rackUnits: 1,
    depthMm: 250,
    weightKg: 3.5,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 25, maxW: 40, powerFactor: PF, psuCount: 1, inlet: 'C14' },
    network: { ports: 24, uplinks: 4, media: 'copper' },
  },
  {
    id: 'sw-48',
    category: 'switch',
    name: 'Switch de acceso 48 puertos',
    shortName: 'Switch 48p',
    description: 'Switch Gigabit de 48 puertos con 4 uplinks SFP+. Una sola PSU: en un rack con feeds A y B es un punto único de falla.',
    rackUnits: 1,
    depthMm: 300,
    weightKg: 4.5,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 45, maxW: 65, powerFactor: PF, psuCount: 1, inlet: 'C14' },
    network: { ports: 48, uplinks: 4, media: 'copper' },
  },
  {
    id: 'sw-24-poe',
    category: 'switch',
    name: 'Switch 24 puertos PoE+ (802.3at, PoE budget 370 W)',
    shortName: 'Switch 24p PoE+',
    description:
      'Entrega hasta 30 W por puerto y 370 W en total. Lo que alimenta por PoE se suma a su consumo: con el budget lleno pide unos 470 W.',
    rackUnits: 1,
    depthMm: 350,
    weightKg: 5.5,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 40, maxW: 60, powerFactor: PF, psuCount: 1, inlet: 'C14' },
    network: { ports: 24, uplinks: 4, media: 'copper' },
    poe: { standard: '802.3at', maxClass: 4, budgetW: 370 },
  },
  {
    id: 'sw-48-poe',
    category: 'switch',
    name: 'Switch 48 puertos PoE+ (802.3at, PoE budget 740 W)',
    shortName: 'Switch 48p PoE+',
    description:
      'Entrega hasta 30 W por puerto y 740 W en total. Es más profundo (440 mm) y con el budget lleno pide más de 900 W: revisa el PDU y el UPS antes de agregarlo.',
    rackUnits: 1,
    depthMm: 440,
    weightKg: 7.5,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 60, maxW: 90, powerFactor: PF, psuCount: 1, inlet: 'C14' },
    network: { ports: 48, uplinks: 4, media: 'copper' },
    poe: { standard: '802.3at', maxClass: 4, budgetW: 740 },
  },
  {
    id: 'sw-24-poe-bt',
    category: 'switch',
    name: 'Switch 24 puertos PoE++ (802.3bt, PoE budget 720 W)',
    shortName: 'Switch 24p PoE++',
    description:
      'Entrega hasta 60 W por puerto (802.3bt Type 3) para access points y cámaras de alto consumo que un puerto 802.3at no puede alimentar.',
    rackUnits: 1,
    depthMm: 400,
    weightKg: 7,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 70, maxW: 100, powerFactor: PF, psuCount: 1, inlet: 'C14' },
    network: { ports: 24, uplinks: 4, media: 'copper' },
    poe: { standard: '802.3bt', maxClass: 6, budgetW: 720 },
  },
  {
    id: 'sw-core',
    category: 'switch',
    name: 'Core switch modular 4U (chassis, 2 PSU C20)',
    shortName: 'Core switch 4U',
    description:
      'Chassis con tarjetas de fibra. Pesa 38 kg, sus PSU usan inlet C20 y su airflow es side-to-side: no se mezcla sin más con equipos front-to-back.',
    rackUnits: 4,
    depthMm: 450,
    weightKg: 38,
    mounting: 'rails',
    airflow: 'side-to-side',
    power: { typicalW: 600, maxW: 1400, powerFactor: PF, psuCount: 2, inlet: 'C20' },
    network: { ports: 48, uplinks: 8, media: 'fiber' },
  },
  {
    id: 'router-1u',
    category: 'router',
    name: 'Router 1U',
    shortName: 'Router',
    description: 'Router de borde para el enlace WAN. Una PSU y montaje por las orejas.',
    rackUnits: 1,
    depthMm: 360,
    weightKg: 6,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 60, maxW: 110, powerFactor: PF, psuCount: 1, inlet: 'C14' },
    network: { ports: 4, uplinks: 2, media: 'copper' },
  },
  {
    id: 'fw-1u',
    category: 'firewall',
    name: 'Firewall 1U (2 PSU)',
    shortName: 'Firewall',
    description: 'Firewall con dos PSU redundantes: solo sirven de algo si cada una llega a una fuente distinta.',
    rackUnits: 1,
    depthMm: 400,
    weightKg: 7,
    mounting: 'cage-nuts',
    airflow: 'front-to-back',
    power: { typicalW: 80, maxW: 150, powerFactor: PF, psuCount: 2, inlet: 'C14' },
    network: { ports: 8, uplinks: 2, media: 'copper' },
  },

  // ---- Patching and cable management ------------------------------------------------------------------------------
  {
    id: 'pp-24',
    category: 'patch-panel',
    name: 'Patch panel 24 puertos Cat 6 (1U)',
    shortName: 'Patch panel 24p',
    description: 'Termina el cableado horizontal de cobre. Se parchea al switch con patch cords cortos y ordenados en un cable manager.',
    rackUnits: 1,
    depthMm: 100,
    weightKg: 1.6,
    mounting: 'cage-nuts',
    airflow: 'passive',
    patch: { ports: 24, media: 'copper' },
  },
  {
    id: 'pp-48',
    category: 'patch-panel',
    name: 'Patch panel 48 puertos Cat 6 (2U)',
    shortName: 'Patch panel 48p',
    description: 'Dos filas de 24 puertos en 2U. Con 48 patch cords saliendo de aquí, el cable manager de al lado no es opcional.',
    rackUnits: 2,
    depthMm: 100,
    weightKg: 2.8,
    mounting: 'cage-nuts',
    airflow: 'passive',
    patch: { ports: 48, media: 'copper' },
  },
  {
    id: 'fiber-1u',
    category: 'patch-panel',
    name: 'Fiber enclosure 1U (24 LC duplex)',
    shortName: 'Fiber enclosure',
    description:
      'Bandeja cerrada donde se empalma o conectoriza el backbone de fibra. Protege el radio de curvatura; suele ir arriba, lejos del tráfico de patch cords de cobre.',
    rackUnits: 1,
    depthMm: 280,
    weightKg: 3,
    mounting: 'cage-nuts',
    airflow: 'passive',
    patch: { ports: 24, media: 'fiber' },
  },
  {
    id: 'cm-1u',
    category: 'cable-manager',
    name: 'Cable manager horizontal 1U',
    shortName: 'Cable manager 1U',
    description: 'Peine con tapa que guía los patch cords hacia los costados. Regla práctica: 1U de manager por cada 48 puertos.',
    rackUnits: 1,
    depthMm: 80,
    weightKg: 1,
    mounting: 'cage-nuts',
    airflow: 'passive',
  },
  {
    id: 'cm-2u',
    category: 'cable-manager',
    name: 'Cable manager horizontal 2U',
    shortName: 'Cable manager 2U',
    description: 'Como el de 1U pero con el doble de capacidad, para bloques de 48 a 96 puertos.',
    rackUnits: 2,
    depthMm: 100,
    weightKg: 1.8,
    mounting: 'cage-nuts',
    airflow: 'passive',
  },
  {
    id: 'brush-1u',
    category: 'brush-panel',
    name: 'Brush panel 1U',
    shortName: 'Brush panel',
    description: 'Panel con cepillo para pasar cables del frente a la parte trasera sin dejar un hueco por donde regrese aire caliente.',
    rackUnits: 1,
    depthMm: 20,
    weightKg: 0.5,
    mounting: 'cage-nuts',
    airflow: 'passive',
  },
  {
    id: 'blank-1u',
    category: 'blanking',
    name: 'Blanking panel 1U',
    shortName: 'Blanking 1U',
    description: 'Tapa ciega. Cierra una U vacía para que el aire caliente de atrás no regrese al frente de los equipos.',
    rackUnits: 1,
    depthMm: 10,
    weightKg: 0.2,
    mounting: 'cage-nuts',
    airflow: 'passive',
  },
  {
    id: 'blank-2u',
    category: 'blanking',
    name: 'Blanking panel 2U',
    shortName: 'Blanking 2U',
    description: 'Tapa ciega de 2U: lo mismo que dos de 1U con menos tornillos.',
    rackUnits: 2,
    depthMm: 10,
    weightKg: 0.35,
    mounting: 'cage-nuts',
    airflow: 'passive',
  },

  // ---- UPS and batteries --------------------------------------------------------------------------------------------
  {
    id: 'ups-1500-120',
    category: 'ups',
    name: 'UPS 1500 VA line-interactive, 120 V (1440 VA / 1000 W)',
    shortName: 'UPS 1500 VA 120 V',
    description:
      'UPS de 2U y poca profundidad con plug NEMA 5-15P y seis outlets NEMA 5-15R. Pesa 24 kg por sus baterías: va en U1. No admite battery packs.',
    rackUnits: 2,
    depthMm: 400,
    weightKg: 24,
    mounting: 'rails',
    airflow: 'front-to-back',
    ups: {
      topology: 'line-interactive',
      ratedVA: 1440,
      ratedW: 1000,
      voltages: [120],
      inputPlug: 'NEMA 5-15P',
      outlets: [{ type: 'NEMA 5-15R', count: 6 }],
      efficiency: 0.97,
      batteryWh: 270,
      maxBatteryPacks: 0,
    },
  },
  {
    id: 'ups-1500-230',
    category: 'ups',
    name: 'UPS 1500 VA line-interactive, 230 V (1500 VA / 1000 W)',
    shortName: 'UPS 1500 VA 230 V',
    description:
      'UPS de 2U y poca profundidad con inlet C14 y cuatro outlets C13. Pesa 24 kg: va en U1. No admite battery packs.',
    rackUnits: 2,
    depthMm: 400,
    weightKg: 24,
    mounting: 'rails',
    airflow: 'front-to-back',
    ups: {
      topology: 'line-interactive',
      ratedVA: 1500,
      ratedW: 1000,
      voltages: [230],
      inputPlug: 'C14',
      outlets: [{ type: 'C13', count: 4 }],
      efficiency: 0.97,
      batteryWh: 270,
      maxBatteryPacks: 0,
    },
  },
  {
    id: 'ups-3000-120',
    category: 'ups',
    name: 'UPS 3000 VA online, 120 V (3000 VA / 2700 W)',
    shortName: 'UPS 3000 VA 120 V',
    description:
      'UPS online de doble conversión, 2U y 38 kg. Su plug NEMA L5-30P exige un circuito dedicado de 30 A. Admite battery packs externos.',
    rackUnits: 2,
    depthMm: 640,
    weightKg: 38,
    mounting: 'rails',
    airflow: 'front-to-back',
    ups: {
      topology: 'online',
      ratedVA: 3000,
      ratedW: 2700,
      voltages: [120],
      inputPlug: 'NEMA L5-30P',
      outlets: [{ type: 'NEMA 5-20R', count: 8 }],
      efficiency: 0.94,
      batteryWh: 450,
      maxBatteryPacks: 4,
    },
  },
  {
    id: 'ups-3000-230',
    category: 'ups',
    name: 'UPS 3000 VA online, 208/230 V (3000 VA / 2700 W)',
    shortName: 'UPS 3000 VA 230 V',
    description:
      'UPS online de doble conversión, 2U y 38 kg, con inlet C20, ocho outlets C13 y dos C19. Admite battery packs externos.',
    rackUnits: 2,
    depthMm: 640,
    weightKg: 38,
    mounting: 'rails',
    airflow: 'front-to-back',
    ups: {
      topology: 'online',
      ratedVA: 3000,
      ratedW: 2700,
      voltages: [208, 230],
      inputPlug: 'C20',
      outlets: [
        { type: 'C13', count: 8 },
        { type: 'C19', count: 2 },
      ],
      efficiency: 0.94,
      batteryWh: 450,
      maxBatteryPacks: 4,
    },
  },
  {
    id: 'ups-6000-230',
    category: 'ups',
    name: 'UPS 6000 VA online, 208/230 V (6000 VA / 5400 W)',
    shortName: 'UPS 6000 VA',
    description:
      'UPS online de 4U y 60 kg. Se cablea fijo (hardwired) a un circuito de 30/32 A. Seis outlets C13 y cuatro C19; admite battery packs.',
    rackUnits: 4,
    depthMm: 720,
    weightKg: 60,
    mounting: 'rails',
    airflow: 'front-to-back',
    ups: {
      topology: 'online',
      ratedVA: 6000,
      ratedW: 5400,
      voltages: [208, 230],
      inputPlug: 'hardwired',
      outlets: [
        { type: 'C13', count: 6 },
        { type: 'C19', count: 4 },
      ],
      efficiency: 0.95,
      batteryWh: 1000,
      maxBatteryPacks: 4,
    },
  },
  {
    id: 'bp-3000',
    category: 'battery',
    name: 'Battery pack externo 2U (para UPS 3000 VA)',
    shortName: 'Battery pack 2U',
    description:
      'Baterías adicionales para alargar el runtime del UPS de 3000 VA. Pesa 40 kg y se conecta con un cable corto de DC: va pegado al UPS, abajo.',
    rackUnits: 2,
    depthMm: 600,
    weightKg: 40,
    mounting: 'rails',
    airflow: 'passive',
    battery: { energyWh: 900, compatibleUps: ['ups-3000-120', 'ups-3000-230'] },
  },
  {
    id: 'bp-6000',
    category: 'battery',
    name: 'Battery pack externo 3U (para UPS 6000 VA)',
    shortName: 'Battery pack 3U',
    description: 'Baterías adicionales para el UPS de 6000 VA. Pesa 85 kg: se monta primero, en el fondo del rack, entre dos personas o con elevador.',
    rackUnits: 3,
    depthMm: 650,
    weightKg: 85,
    mounting: 'rails',
    airflow: 'passive',
    battery: { energyWh: 2000, compatibleUps: ['ups-6000-230'] },
  },

  // ---- PDUs ---------------------------------------------------------------------------------------------------------
  {
    id: 'pdu-1u-120-15a',
    category: 'pdu',
    name: 'PDU horizontal 1U básico, 120 V 15 A (8 × NEMA 5-15R)',
    shortName: 'PDU 1U 120 V 15 A',
    description: 'Regleta de rack con plug NEMA 5-15P. Carga continua máxima: 12 A (80 % de 15 A), unos 1440 VA.',
    rackUnits: 1,
    depthMm: 60,
    weightKg: 1.5,
    mounting: 'cage-nuts',
    airflow: 'passive',
    pdu: {
      form: 'horizontal',
      ratedAmps: { 120: 15 },
      inputPlug: 'NEMA 5-15P',
      outlets: [{ type: 'NEMA 5-15R', count: 8 }],
      metered: false,
    },
  },
  {
    id: 'pdu-1u-120-20a-m',
    category: 'pdu',
    name: 'PDU horizontal 1U metered, 120 V 20 A (8 × NEMA 5-20R)',
    shortName: 'PDU 1U 120 V 20 A',
    description:
      'PDU con medidor de corriente y plug NEMA 5-20P. Carga continua máxima: 16 A (80 % de 20 A). Sus outlets 5-20R aceptan equipos con inlet C14 y C20.',
    rackUnits: 1,
    depthMm: 110,
    weightKg: 2.5,
    mounting: 'cage-nuts',
    airflow: 'passive',
    pdu: {
      form: 'horizontal',
      ratedAmps: { 120: 20 },
      inputPlug: 'NEMA 5-20P',
      outlets: [{ type: 'NEMA 5-20R', count: 8 }],
      metered: true,
    },
  },
  {
    id: 'pdu-1u-230-10a',
    category: 'pdu',
    name: 'PDU horizontal 1U básico, 208/230 V 10 A (8 × C13, plug C14)',
    shortName: 'PDU 1U 10 A',
    description:
      'Regleta con plug C14 que entra en un outlet C13 de un UPS pequeño. Nominal 10 A en 230 V (IEC) o 15 A en 208 V (UL).',
    rackUnits: 1,
    depthMm: 60,
    weightKg: 1.5,
    mounting: 'cage-nuts',
    airflow: 'passive',
    pdu: {
      form: 'horizontal',
      ratedAmps: { 208: 15, 230: 10 },
      inputPlug: 'C14',
      outlets: [{ type: 'C13', count: 8 }],
      metered: false,
    },
  },
  {
    id: 'pdu-1u-230-16a',
    category: 'pdu',
    name: 'PDU horizontal 1U básico, 208/230 V 16 A (8 × C13, inlet C20)',
    shortName: 'PDU 1U 16 A',
    description: 'PDU de 16 A en 230 V (IEC) o 20 A en 208 V (UL). Su inlet C20 necesita un outlet C19 del UPS o un circuito propio del feed.',
    rackUnits: 1,
    depthMm: 60,
    weightKg: 1.5,
    mounting: 'cage-nuts',
    airflow: 'passive',
    pdu: {
      form: 'horizontal',
      ratedAmps: { 208: 20, 230: 16 },
      inputPlug: 'C20',
      outlets: [{ type: 'C13', count: 8 }],
      metered: false,
    },
  },
  {
    id: 'pdu-1u-230-16a-m',
    category: 'pdu',
    name: 'PDU horizontal 1U metered, 208/230 V 16 A (8 × C13 + 2 × C19)',
    shortName: 'PDU 1U 16 A metered',
    description:
      'Como el básico de 16 A, con medidor de corriente y dos outlets C19 para equipos con inlet C20. El medidor permite comprobar la carga real contra el 80 %.',
    rackUnits: 1,
    depthMm: 110,
    weightKg: 2.5,
    mounting: 'cage-nuts',
    airflow: 'passive',
    pdu: {
      form: 'horizontal',
      ratedAmps: { 208: 20, 230: 16 },
      inputPlug: 'C20',
      outlets: [
        { type: 'C13', count: 8 },
        { type: 'C19', count: 2 },
      ],
      metered: true,
    },
  },
  {
    id: 'pdu-0u-half-16a',
    category: 'pdu',
    name: 'PDU vertical 0U media altura metered, 208/230 V 16 A (12 × C13 + 2 × C19)',
    shortName: 'PDU 0U 16 A',
    description:
      'PDU vertical de 900 mm para racks de 24U o más. No ocupa rack units: va en el canal trasero. Inlet C20, así que también puede colgar de un outlet C19 del UPS.',
    rackUnits: 0,
    depthMm: 60,
    weightKg: 3,
    mounting: 'zero-u',
    airflow: 'passive',
    pdu: {
      form: 'vertical',
      ratedAmps: { 208: 20, 230: 16 },
      inputPlug: 'C20',
      outlets: [
        { type: 'C13', count: 12 },
        { type: 'C19', count: 2 },
      ],
      metered: true,
      lengthMm: 900,
    },
  },
  {
    id: 'pdu-0u-full-32a',
    category: 'pdu',
    name: 'PDU vertical 0U altura completa metered, 208 V 30 A / 230 V 32 A (20 × C13 + 4 × C19)',
    shortName: 'PDU 0U 30/32 A',
    description:
      'PDU vertical de 1780 mm para racks de 42U. Plug NEMA L6-30P (208 V, 30 A) o IEC 60309 de 32 A (230 V): solo se conecta a un circuito dedicado del feed.',
    rackUnits: 0,
    depthMm: 60,
    weightKg: 6.5,
    mounting: 'zero-u',
    airflow: 'passive',
    pdu: {
      form: 'vertical',
      ratedAmps: { 208: 30, 230: 32 },
      inputPlug: 'NEMA L6-30P / IEC 60309 32 A',
      outlets: [
        { type: 'C13', count: 20 },
        { type: 'C19', count: 4 },
      ],
      metered: true,
      lengthMm: 1780,
    },
  },

  // ---- Console, shelves, cooling, desktop gear --------------------------------------------------------------------
  {
    id: 'kvm-1u',
    category: 'kvm',
    name: 'KVM console drawer 1U (pantalla, teclado y touchpad)',
    shortName: 'KVM console',
    description:
      'Cajón con consola abatible. Se usa de pie, así que va a la altura de los codos: entre 85 y 125 cm del piso.',
    rackUnits: 1,
    depthMm: 550,
    weightKg: 13,
    mounting: 'rails',
    airflow: 'passive',
    power: { typicalW: 20, maxW: 40, powerFactor: 0.9, psuCount: 1, inlet: 'C14' },
  },
  {
    id: 'shelf-cantilever',
    category: 'shelf',
    name: 'Shelf cantilever 1U (2 postes, hasta 20 kg)',
    shortName: 'Shelf cantilever',
    description: 'Bandeja en voladizo que se fija solo a los postes frontales. Para equipos pequeños sin orejas de rack; no carga más de 20 kg.',
    rackUnits: 1,
    depthMm: 300,
    weightKg: 2,
    mounting: 'cage-nuts',
    airflow: 'passive',
    shelf: { capacityKg: 20 },
  },
  {
    id: 'shelf-fixed',
    category: 'shelf',
    name: 'Shelf fijo 1U (4 postes, hasta 60 kg)',
    shortName: 'Shelf fijo',
    description: 'Bandeja apoyada en los cuatro postes. Carga hasta 60 kg y ocupa toda la profundidad de su U.',
    rackUnits: 1,
    depthMm: 480,
    weightKg: 4.5,
    mounting: 'rails',
    airflow: 'passive',
    shelf: { capacityKg: 60 },
  },
  {
    id: 'modem-isp',
    category: 'desktop',
    name: 'Módem / ONT del ISP (de sobremesa)',
    shortName: 'ONT del ISP',
    description:
      'Equipo del proveedor sin orejas de rack: necesita un shelf debajo. Su adaptador de corriente tiene mal power factor (0.6), por eso pide más VA que W.',
    rackUnits: 1,
    depthMm: 180,
    weightKg: 0.5,
    mounting: 'shelf',
    airflow: 'passive',
    power: { typicalW: 10, maxW: 15, powerFactor: 0.6, psuCount: 1, inlet: 'C14' },
  },
  {
    id: 'fan-tray-1u',
    category: 'fan-tray',
    name: 'Fan tray 1U',
    shortName: 'Fan tray',
    description: 'Bandeja de ventiladores que saca el aire caliente hacia arriba. Útil en gabinetes cerrados de pared, montada en la parte alta.',
    rackUnits: 1,
    depthMm: 300,
    weightKg: 3.5,
    mounting: 'cage-nuts',
    airflow: 'bottom-to-top',
    power: { typicalW: 30, maxW: 40, powerFactor: 0.8, psuCount: 1, inlet: 'C14' },
  },
];

/** Spanish labels to group the palette. */
export const CATEGORY_LABELS: Record<EquipmentCategory, string> = {
  server: 'Servidores',
  storage: 'Storage',
  switch: 'Switches',
  router: 'Routers',
  firewall: 'Firewalls',
  'patch-panel': 'Patch panels y fibra',
  'cable-manager': 'Cable managers',
  ups: 'UPS',
  battery: 'Battery packs',
  pdu: 'PDU',
  kvm: 'Consola KVM',
  shelf: 'Shelves',
  blanking: 'Blanking panels',
  'fan-tray': 'Fan trays',
  'brush-panel': 'Brush panels',
  desktop: 'Equipos de sobremesa',
};

/** PoE powered devices the learner can plan. `pseWatts` is the power a switch reserves per port for that IEEE class. */
export const PD_TYPES: PdType[] = [
  { id: 'ip-phone', name: 'Teléfono IP (PoE Class 2)', poeClass: 2, pseWatts: 7 },
  { id: 'camera', name: 'Cámara IP (PoE Class 3)', poeClass: 3, pseWatts: 15.4 },
  { id: 'ap-wifi', name: 'Access point Wi-Fi (PoE+ Class 4)', poeClass: 4, pseWatts: 30 },
  { id: 'ap-wifi-bt', name: 'Access point Wi-Fi de alto consumo (PoE++ Class 6)', poeClass: 6, pseWatts: 60 },
];

/** Highest PD class each PoE generation can power (802.3bt Type 4 reaches class 8). */
export const POE_MAX_CLASS: Record<PoeStandard, number> = { '802.3af': 3, '802.3at': 4, '802.3bt': 8 };

// ---- Lookups ----------------------------------------------------------------------------------------------------------

const RACK_BY_ID = new Map(RACKS.map((r) => [r.id, r]));
const ITEM_BY_ID = new Map(EQUIPMENT.map((e) => [e.id, e]));
const PD_BY_ID = new Map(PD_TYPES.map((p) => [p.id, p]));

export function getRack(id: string): RackModel | undefined {
  return RACK_BY_ID.get(id);
}

export function getItem(id: string): EquipmentModel | undefined {
  return ITEM_BY_ID.get(id);
}

export function getPdType(id: string): PdType | undefined {
  return PD_BY_ID.get(id);
}

/** Catalog items, optionally of one category, in catalog order. */
export function listEquipment(category?: EquipmentCategory): EquipmentModel[] {
  return category ? EQUIPMENT.filter((e) => e.category === category) : EQUIPMENT;
}

// ---- Connectors -------------------------------------------------------------------------------------------------------

/**
 * Outlets a plug can use with a standard power cord:
 * - C14 inlet: C13 (jumper cord C13–C14) or a NEMA 5-15R/5-20R (cord NEMA 5-15P–C13).
 * - C20 inlet: C19 (jumper cord C19–C20) or a NEMA 5-20R (cord NEMA 5-20P–C19, 16 A continuous).
 * - NEMA 5-15P fits 5-15R and the T-slot 5-20R; NEMA 5-20P only fits 5-20R.
 * - 30/32 A plugs and hardwired units only go to a dedicated circuit of a site feed.
 */
const OUTLETS_FOR_PLUG: Record<InletType | InputPlug, OutletType[]> = {
  C14: ['C13', 'NEMA 5-15R', 'NEMA 5-20R'],
  C20: ['C19', 'NEMA 5-20R'],
  'NEMA 5-15P': ['NEMA 5-15R', 'NEMA 5-20R'],
  'NEMA 5-20P': ['NEMA 5-20R'],
  'NEMA L5-30P': [],
  'NEMA L6-30P / IEC 60309 32 A': [],
  hardwired: [],
};

export function compatibleOutlets(plug: InletType | InputPlug): OutletType[] {
  return OUTLETS_FOR_PLUG[plug];
}

export function plugFitsOutlet(plug: InletType | InputPlug, outlet: OutletType): boolean {
  return OUTLETS_FOR_PLUG[plug].includes(outlet);
}

/** Flat list of the outlet types of a PDU / UPS, in the order `listOutlets` numbers them. */
export function outletTypesOf(item: EquipmentModel): OutletType[] {
  const groups = item.pdu?.outlets ?? item.ups?.outlets ?? [];
  const out: OutletType[] = [];
  for (const g of groups) for (let i = 0; i < g.count; i++) out.push(g.type);
  return out;
}

/** Voltages a PDU or UPS is built for (`null` for everything else: PSUs of IT equipment are 100–240 V). */
export function supportedVoltages(item: EquipmentModel): SiteVoltage[] | null {
  if (item.pdu) return (Object.keys(item.pdu.ratedAmps) as string[]).map((k) => Number(k) as SiteVoltage);
  if (item.ups) return item.ups.voltages;
  return null;
}
