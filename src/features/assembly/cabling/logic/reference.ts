/**
 * Reference data: copper categories, installation rules, fiber types, connectors, transceivers, PoE.
 * Values follow TIA-568 / ISO 11801 / IEEE 802.3 practice. Where a number is a rule of thumb or typical vendor
 * figure it says so in `notes`. Every number here feeds a rule engine (see the tests).
 */

// ---------------------------------------------------------------- Copper

export type CopperCategoryId = 'cat5e' | 'cat6' | 'cat6a' | 'cat7' | 'cat8';
export type SpeedId = '1G' | '10G' | '40G' | '100G';
export const SPEED_MBPS: Record<SpeedId, number> = { '1G': 1000, '10G': 10000, '40G': 40000, '100G': 100000 };

export interface CopperCategory {
  id: CopperCategoryId;
  label: string;
  bandwidthMHz: number;
  maxRateLabel: string;
  /** Maximum distance in metres at each Ethernet rate over BASE-T (0 = not supported). */
  reachM: { '1G': number; '2.5G': number; '5G': number; '10G': number; '25G': number; '40G': number };
  /** Constructions normally sold (U = unshielded, F = foil, S = braid; X/YTP = overall/per pair). */
  shielding: string[];
  typicalUse: string;
  notes: string;
}

export const COPPER_CATEGORIES: Record<CopperCategoryId, CopperCategory> = {
  cat5e: {
    id: 'cat5e', label: 'Cat 5e', bandwidthMHz: 100, maxRateLabel: '1 Gb/s (2,5/5 Gb/s con 802.3bz)',
    reachM: { '1G': 100, '2.5G': 100, '5G': 100, '10G': 0, '25G': 0, '40G': 0 },
    shielding: ['U/UTP', 'F/UTP'],
    typicalUse: 'Escritorio con gigabit, telefonía IP, cámaras de bajo ancho de banda. Mínimo aceptable en instalaciones nuevas.',
    notes: '2,5G y 5GBASE-T (802.3bz) llegan a 100 m si el entorno de crosstalk entre cables vecinos (alien crosstalk) lo permite.',
  },
  cat6: {
    id: 'cat6', label: 'Cat 6', bandwidthMHz: 250, maxRateLabel: '10 Gb/s hasta 55 m',
    reachM: { '1G': 100, '2.5G': 100, '5G': 100, '10G': 55, '25G': 0, '40G': 0 },
    shielding: ['U/UTP', 'F/UTP'],
    typicalUse: 'Gigabit a 100 m con margen; 10GBASE-T solo en tramos cortos.',
    notes: 'Regla práctica: 10GBASE-T en Cat 6 depende del alien crosstalk; 37-55 m según la instalación. 55 m es el máximo bajo buenas condiciones.',
  },
  cat6a: {
    id: 'cat6a', label: 'Cat 6A', bandwidthMHz: 500, maxRateLabel: '10 Gb/s a 100 m',
    reachM: { '1G': 100, '2.5G': 100, '5G': 100, '10G': 100, '25G': 0, '40G': 0 },
    shielding: ['U/UTP', 'F/UTP', 'U/FTP', 'S/FTP'],
    typicalUse: 'Cableado horizontal nuevo con 10GBASE-T, Wi-Fi 6/7 con uplink multigigabit, PoE de alta potencia.',
    notes: 'Es más grueso y rígido que Cat 6: exige radios de curvatura mayores y bandejas con más espacio.',
  },
  cat7: {
    id: 'cat7', label: 'Cat 7 (ISO clase F)', bandwidthMHz: 600, maxRateLabel: '10 Gb/s a 100 m',
    reachM: { '1G': 100, '2.5G': 100, '5G': 100, '10G': 100, '25G': 0, '40G': 0 },
    shielding: ['S/FTP'],
    typicalUse: 'Entornos con mucho ruido electromagnético o mercados que lo prefieren. Ofrece poco sobre Cat 6A para Ethernet.',
    notes: 'Es una categoría ISO/IEC, no de TIA. Usa conectores GG45/TERA; con RJ45 se rebaja a Cat 6A en la práctica.',
  },
  cat8: {
    id: 'cat8', label: 'Cat 8 (8.1 / clase I)', bandwidthMHz: 2000, maxRateLabel: '25/40 Gb/s hasta 30 m',
    reachM: { '1G': 100, '2.5G': 100, '5G': 100, '10G': 100, '25G': 30, '40G': 30 },
    shielding: ['F/UTP', 'S/FTP'],
    typicalUse: 'Enlaces cortos de centro de datos entre servidor y switch top-of-rack (25GBASE-T / 40GBASE-T, canal de dos conectores).',
    notes: 'Siempre apantallado. 30 m es la longitud máxima de canal; se ve poco fuera del data center.',
  },
};

export const CABLING_RULES = {
  /** Horizontal permanent link maximum (wall outlet to patch panel), metres. */
  permanentLinkMaxM: 90,
  /** Total of patch cords at both ends of a copper channel, metres. */
  patchCordsMaxM: 10,
  /** Full channel: permanent link + all cords, metres. */
  channelMaxM: 100,
  /** UTP bend radius, as multiples of the cable outside diameter (rule of thumb, manufacturer's value wins). */
  utpBendRadiusInstalled: 4,
  utpBendRadiusPulling: 8,
  /** Maximum pulling tension for 4-pair UTP, newtons (TIA: 110 N = 25 lbf). */
  utpPullTensionN: 110,
  /** Fiber: indoor cable bend radius multiples (rule of thumb); tension: use the manufacturer's rating. */
  fiberBendRadiusInstalled: 10,
  fiberBendRadiusPulling: 20,
  /** Max untwist at the termination, Cat 5e (mm); keep it as short as possible for higher categories. */
  maxUntwistMm: 13,
  /**
   * Minimum separation from unshielded power cables in open or non-metallic pathways, mm, by power level
   * (typical TIA-569 table; local code wins). Metal conduit/trays reduce the figure a lot.
   */
  powerSeparationMm: { under2kVA: 127, from2to5kVA: 305, over5kVA: 610 },
  /** Practical rule of thumb for fluorescent lights, motors and transformers, mm. */
  nonPowerEmiSeparationMm: 300,
  notes: {
    permanentLink: 'El canal de 100 m = 90 m de permanent link + 10 m de patch cords (suma de ambos extremos). Si los cords pasan de 10 m, hay que acortar el permanent link.',
    power: 'Cruza los cables de energía a 90°, nunca en paralelo largo. Un tray metálico con tapa y conexión a tierra reduce la separación necesaria.',
  },
} as const;

// ---------------------------------------------------------------- Fiber

export type FiberTypeId = 'om1' | 'om2' | 'om3' | 'om4' | 'om5' | 'os1' | 'os2';
export const FIBER_TYPE_IDS: readonly FiberTypeId[] = ['om1', 'om2', 'om3', 'om4', 'om5', 'os1', 'os2'];
export type Wavelength = 850 | 1300 | 1310 | 1550;

export interface FiberType {
  id: FiberTypeId;
  label: string;
  mode: 'multimode' | 'singlemode';
  coreUm: number;
  claddingUm: 125;
  jacketColour: string;
  /** Max attenuation in dB/km (standard maximum; real cable is usually better). */
  attenuationDbPerKm: Partial<Record<Wavelength, number>>;
  /** Distance in metres for the common optic of each speed (1G SX/LX, 10G SR/LR, 40G SR4/LR4, 100G SR4/LR4). 0 = not supported. */
  reachM: Record<SpeedId, number>;
  modalBandwidthMHzKm?: number;
  notes: string;
}

export const FIBER_TYPES: Record<FiberTypeId, FiberType> = {
  om1: {
    id: 'om1', label: 'OM1 (62,5/125 µm)', mode: 'multimode', coreUm: 62.5, claddingUm: 125, jacketColour: 'naranja',
    attenuationDbPerKm: { 850: 3.5, 1300: 1.5 }, reachM: { '1G': 275, '10G': 33, '40G': 0, '100G': 0 }, modalBandwidthMHzKm: 200,
    notes: 'Heredada; no se recomienda en instalaciones nuevas. Se mezcla mal con 50 µm (pérdida alta al conectar).',
  },
  om2: {
    id: 'om2', label: 'OM2 (50/125 µm)', mode: 'multimode', coreUm: 50, claddingUm: 125, jacketColour: 'naranja',
    attenuationDbPerKm: { 850: 3.5, 1300: 1.5 }, reachM: { '1G': 550, '10G': 82, '40G': 0, '100G': 0 }, modalBandwidthMHzKm: 500,
    notes: 'Heredada; mismo color de chaqueta que OM1, así que se distingue por el núcleo impreso en la chaqueta.',
  },
  om3: {
    id: 'om3', label: 'OM3 (50/125 µm láser optimizado)', mode: 'multimode', coreUm: 50, claddingUm: 125, jacketColour: 'aqua',
    attenuationDbPerKm: { 850: 3.0, 1300: 1.0 }, reachM: { '1G': 550, '10G': 300, '40G': 100, '100G': 70 }, modalBandwidthMHzKm: 2000,
    notes: 'Mínimo razonable para multimode nuevo con VCSEL a 850 nm.',
  },
  om4: {
    id: 'om4', label: 'OM4 (50/125 µm)', mode: 'multimode', coreUm: 50, claddingUm: 125, jacketColour: 'aqua (algunos fabricantes usan violeta)',
    attenuationDbPerKm: { 850: 3.0, 1300: 1.0 }, reachM: { '1G': 550, '10G': 400, '40G': 150, '100G': 100 }, modalBandwidthMHzKm: 4700,
    notes: 'Más alcance que OM3 a 10/40/100G con el mismo tipo de transceiver.',
  },
  om5: {
    id: 'om5', label: 'OM5 (50/125 µm wideband)', mode: 'multimode', coreUm: 50, claddingUm: 125, jacketColour: 'verde lima',
    attenuationDbPerKm: { 850: 3.0, 1300: 1.0 }, reachM: { '1G': 550, '10G': 400, '40G': 150, '100G': 100 }, modalBandwidthMHzKm: 4700,
    notes: 'Con los transceivers SR habituales rinde como OM4; su ventaja es el SWDM (varias longitudes de onda 850-950 nm en un par).',
  },
  os1: {
    id: 'os1', label: 'OS1 (9/125 µm, interior)', mode: 'singlemode', coreUm: 9, claddingUm: 125, jacketColour: 'amarillo',
    attenuationDbPerKm: { 1310: 1.0, 1550: 1.0 }, reachM: { '1G': 10000, '10G': 10000, '40G': 10000, '100G': 10000 },
    notes: 'Tight-buffered, para interior. Para exterior o largas distancias se usa OS2.',
  },
  os2: {
    id: 'os2', label: 'OS2 (9/125 µm, loose-tube)', mode: 'singlemode', coreUm: 9, claddingUm: 125, jacketColour: 'amarillo',
    attenuationDbPerKm: { 1310: 0.4, 1550: 0.4 }, reachM: { '1G': 10000, '10G': 10000, '40G': 10000, '100G': 10000 },
    notes: 'Para campus, exterior y largas distancias. El alcance real lo fija el transceiver (LR 10 km, ER 40 km, ZR 80 km).',
  },
};

/** Connector loss allowances (dB) per mated pair and per splice. */
export const LOSS_ALLOWANCES = {
  standard: { connectorPair: 0.75, fusionSplice: 0.3, mechanicalSplice: 0.75 },
  typical: { connectorPair: 0.3, fusionSplice: 0.1, mechanicalSplice: 0.3 },
  notes: 'standard = máximos de la norma TIA-568.3 (para diseñar); typical = valores habituales de buenos conectores (para estimar). Margen de diseño recomendado: 3 dB (regla práctica).',
} as const;

// ---------------------------------------------------------------- Connectors

export type ConnectorId = 'rj45' | 'lc' | 'sc' | 'st' | 'mpo' | 'integral';

export interface ConnectorInfo {
  id: ConnectorId;
  label: string;
  medium: 'copper' | 'fiber' | 'assembly';
  ferruleMm?: number;
  description: string;
}

export const CONNECTORS: Record<ConnectorId, ConnectorInfo> = {
  rj45: { id: 'rj45', label: 'RJ45 (8P8C)', medium: 'copper', description: 'Conector modular de 8 contactos para par trenzado.' },
  lc: { id: 'lc', label: 'LC', medium: 'fiber', ferruleMm: 1.25, description: 'Ferrule de 1,25 mm, dúplex, el estándar actual de transceivers SFP/SFP+.' },
  sc: { id: 'sc', label: 'SC', medium: 'fiber', ferruleMm: 2.5, description: 'Ferrule de 2,5 mm, push-pull cuadrado. Común en telecom, GPON y equipos antiguos.' },
  st: { id: 'st', label: 'ST', medium: 'fiber', ferruleMm: 2.5, description: 'Ferrule de 2,5 mm con acople de bayoneta. Heredado en multimode.' },
  mpo: { id: 'mpo', label: 'MPO/MTP', medium: 'fiber', description: 'Conector multifibra (12, 16 o 24 fibras) para óptica paralela 40G/100G SR4. Tiene polaridad (tipo A/B/C) y guías macho/hembra.' },
  integral: { id: 'integral', label: 'Integrado (DAC/AOC)', medium: 'assembly', description: 'El cable ya trae los módulos soldados en ambos extremos; no se termina en campo.' },
};

export type PolishId = 'upc' | 'apc';
export const POLISH: Record<PolishId, { label: string; colour: string; returnLossDb: number; use: string; notes: string }> = {
  upc: {
    label: 'UPC (Ultra Physical Contact)', colour: 'azul (single-mode), beige/aqua (multimode)', returnLossDb: 50,
    use: 'Ethernet single-mode estándar y multimode.',
    notes: 'Return loss típico ≥ 50 dB. Ferrule recto.',
  },
  apc: {
    label: 'APC (Angled Physical Contact)', colour: 'verde', returnLossDb: 60,
    use: 'PON/FTTH, vídeo/CATV y enlaces sensibles a reflexiones.',
    notes: 'Ferrule pulido a 8°, return loss ≥ 60 dB. Nunca conectes APC con UPC: el ángulo no cierra, la pérdida es alta y puedes dañar la cara del conector.',
  },
};

// ---------------------------------------------------------------- Media catalogue (what the learner picks)

export type MediumId =
  | 'cat5e-utp' | 'cat6-utp' | 'cat6a-utp' | 'cat6a-sftp' | 'cat7-sftp' | 'cat8-sftp'
  | 'om1' | 'om2' | 'om3' | 'om4' | 'om5' | 'os1' | 'os2' | 'dac' | 'aoc';

export type Jacket = 'riser' | 'plenum' | 'outdoor';

export interface Medium {
  id: MediumId;
  family: 'copper' | 'fiber' | 'assembly';
  label: string;
  category?: CopperCategoryId;
  fiber?: FiberTypeId;
  shielded: boolean;
  /** Relative cost units per metre (not real prices). */
  costPerM: number;
  connectors: ConnectorId[];
  jackets: Jacket[];
  /** Legacy media are not recommended for new installations. */
  legacy?: boolean;
  /** Cannot be pulled through conduit or patched through a panel (pre-terminated assemblies). */
  preTerminated?: boolean;
}

const cu = (id: MediumId, category: CopperCategoryId, label: string, shielded: boolean, costPerM: number): Medium => ({
  id, family: 'copper', label, category, shielded, costPerM, connectors: ['rj45'], jackets: ['riser', 'plenum', 'outdoor'],
});
const fb = (id: FiberTypeId, costPerM: number, connectors: ConnectorId[], extra: Partial<Medium> = {}): Medium => ({
  id, family: 'fiber', label: FIBER_TYPES[id].label, fiber: id, shielded: false, costPerM, connectors, jackets: ['riser', 'plenum', 'outdoor'], ...extra,
});

export const MEDIA: Record<MediumId, Medium> = {
  'cat5e-utp': cu('cat5e-utp', 'cat5e', 'Cat 5e U/UTP', false, 0.4),
  'cat6-utp': cu('cat6-utp', 'cat6', 'Cat 6 U/UTP', false, 0.5),
  'cat6a-utp': cu('cat6a-utp', 'cat6a', 'Cat 6A U/UTP', false, 0.9),
  'cat6a-sftp': cu('cat6a-sftp', 'cat6a', 'Cat 6A S/FTP (apantallado)', true, 1.3),
  'cat7-sftp': cu('cat7-sftp', 'cat7', 'Cat 7 S/FTP', true, 1.6),
  'cat8-sftp': cu('cat8-sftp', 'cat8', 'Cat 8 S/FTP', true, 2.2),
  om1: fb('om1', 1.2, ['lc', 'sc', 'st'], { legacy: true }),
  om2: fb('om2', 1.4, ['lc', 'sc', 'st'], { legacy: true }),
  om3: fb('om3', 1.8, ['lc', 'sc', 'st', 'mpo']),
  om4: fb('om4', 2.4, ['lc', 'sc', 'st', 'mpo']),
  om5: fb('om5', 3.2, ['lc', 'sc', 'mpo']),
  os1: fb('os1', 1.3, ['lc', 'sc'], { jackets: ['riser', 'plenum'] }),
  os2: fb('os2', 1.2, ['lc', 'sc', 'mpo']),
  dac: { id: 'dac', family: 'assembly', label: 'DAC (twinax de cobre, pasivo)', shielded: true, costPerM: 0, connectors: ['integral'], jackets: ['riser'], preTerminated: true },
  aoc: { id: 'aoc', family: 'assembly', label: 'AOC (cable óptico activo)', shielded: false, costPerM: 0.5, connectors: ['integral'], jackets: ['riser'], preTerminated: true },
};

export const JACKET_COST_FACTOR: Record<Jacket, number> = { riser: 1, plenum: 1.5, outdoor: 1.4 };
export const CONNECTOR_TERMINATION_COST: Record<ConnectorId, number> = { rj45: 6, lc: 15, sc: 14, st: 12, mpo: 40, integral: 0 };

// ---------------------------------------------------------------- Transceivers

export type PortId = 'rj45-1g' | 'rj45-10g' | 'rj45-40g' | 'sfp' | 'sfp-plus' | 'qsfp-plus' | 'qsfp28';

export interface Transceiver {
  id: string;
  label: string;
  standard: string;
  speed: SpeedId;
  form: PortId;
  connector: ConnectorId;
  wavelengthNm?: number;
  /** Reach in metres by medium. Missing medium = not supported. */
  reachM: Partial<Record<MediumId, number>>;
  /** Typical power budget in dB (Tx min - Rx sensitivity). */
  powerBudgetDb?: number;
  /** Rx overload: minimum link loss in dB before an attenuator is needed. */
  minLossDb?: number;
  /** Cost per module (per assembly for DAC/AOC), relative units. */
  cost: number;
  notes: string;
}

const copperReach = (cats: Partial<Record<CopperCategoryId, number>>): Partial<Record<MediumId, number>> => {
  const r: Partial<Record<MediumId, number>> = {};
  for (const m of Object.values(MEDIA)) if (m.category && cats[m.category]) r[m.id] = cats[m.category];
  return r;
};
const fiberReach = (speed: SpeedId, ids: FiberTypeId[]): Partial<Record<MediumId, number>> => {
  const r: Partial<Record<MediumId, number>> = {};
  for (const id of ids) if (FIBER_TYPES[id].reachM[speed] > 0) r[id] = FIBER_TYPES[id].reachM[speed];
  return r;
};
const MM: FiberTypeId[] = ['om1', 'om2', 'om3', 'om4', 'om5'];
const SM: FiberTypeId[] = ['os1', 'os2'];

export const TRANSCEIVERS: Record<string, Transceiver> = {
  '1000base-t': {
    id: '1000base-t', label: '1000BASE-T', standard: 'IEEE 802.3ab', speed: '1G', form: 'rj45-1g', connector: 'rj45',
    reachM: copperReach(Object.fromEntries(Object.entries(COPPER_CATEGORIES).map(([k, v]) => [k, v.reachM['1G']])) as Partial<Record<CopperCategoryId, number>>),
    cost: 0, notes: 'Cuatro pares, 100 m. Es el puerto RJ45 integrado; no necesita módulo.',
  },
  '1000base-sx': {
    id: '1000base-sx', label: '1000BASE-SX', standard: 'IEEE 802.3z', speed: '1G', form: 'sfp', connector: 'lc', wavelengthNm: 850,
    reachM: fiberReach('1G', MM), powerBudgetDb: 7.5, cost: 12, notes: 'Multimode a 850 nm: 275 m en OM1 y 550 m en OM2 o superior.',
  },
  '1000base-lx': {
    id: '1000base-lx', label: '1000BASE-LX', standard: 'IEEE 802.3z', speed: '1G', form: 'sfp', connector: 'lc', wavelengthNm: 1310,
    reachM: fiberReach('1G', SM), powerBudgetDb: 8, cost: 25, notes: 'Single-mode a 1310 nm hasta 10 km. En multimode exige un mode-conditioning patch cord.',
  },
  '10gbase-t': {
    id: '10gbase-t', label: '10GBASE-T', standard: 'IEEE 802.3an', speed: '10G', form: 'rj45-10g', connector: 'rj45',
    reachM: copperReach({ cat6: 55, cat6a: 100, cat7: 100, cat8: 100 }), cost: 0,
    notes: 'RJ45 a 10 Gb/s: 100 m en Cat 6A o superior, hasta 55 m en Cat 6. Consume más potencia y añade más latencia que la fibra.',
  },
  '10gbase-sr': {
    id: '10gbase-sr', label: '10GBASE-SR', standard: 'IEEE 802.3ae', speed: '10G', form: 'sfp-plus', connector: 'lc', wavelengthNm: 850,
    reachM: fiberReach('10G', MM), powerBudgetDb: 2.6, cost: 25, notes: 'OM3 300 m, OM4 400 m (OM1 33 m, OM2 82 m). Presupuesto de pérdida muy pequeño: cuenta cada conector.',
  },
  '10gbase-lr': {
    id: '10gbase-lr', label: '10GBASE-LR', standard: 'IEEE 802.3ae', speed: '10G', form: 'sfp-plus', connector: 'lc', wavelengthNm: 1310,
    reachM: fiberReach('10G', SM), powerBudgetDb: 6.2, cost: 60, notes: 'Single-mode a 1310 nm hasta 10 km.',
  },
  '10gbase-er': {
    id: '10gbase-er', label: '10GBASE-ER', standard: 'IEEE 802.3ae', speed: '10G', form: 'sfp-plus', connector: 'lc', wavelengthNm: 1550,
    reachM: { os1: 40000, os2: 40000 }, powerBudgetDb: 11.1, minLossDb: 5, cost: 350,
    notes: 'Single-mode a 1550 nm hasta 40 km. En enlaces cortos puede saturar el receptor (necesita atenuador).',
  },
  '10g-dac': {
    id: '10g-dac', label: '10G DAC (SFP+ pasivo)', standard: 'SFF-8431', speed: '10G', form: 'sfp-plus', connector: 'integral',
    reachM: { dac: 5 }, cost: 30, notes: 'Regla práctica: hasta 5 m (los pasivos llegan a 5-7 m). Barato y de baja latencia, ideal dentro del rack.',
  },
  '10g-aoc': {
    id: '10g-aoc', label: '10G AOC (SFP+)', standard: 'SFF-8431', speed: '10G', form: 'sfp-plus', connector: 'integral',
    reachM: { aoc: 100 }, cost: 70, notes: 'Hasta 100 m con multimode. Liviano y flexible, pero de longitud fija y no se puede pasar por un patch panel.',
  },
  '40gbase-t': {
    id: '40gbase-t', label: '40GBASE-T', standard: 'IEEE 802.3bq', speed: '40G', form: 'rj45-40g', connector: 'rj45',
    reachM: { 'cat8-sftp': 30 }, cost: 0, notes: 'Cat 8, máximo 30 m de canal. Poco común fuera del data center.',
  },
  '40gbase-sr4': {
    id: '40gbase-sr4', label: '40GBASE-SR4', standard: 'IEEE 802.3ba', speed: '40G', form: 'qsfp-plus', connector: 'mpo', wavelengthNm: 850,
    reachM: fiberReach('40G', MM), powerBudgetDb: 1.9, cost: 150, notes: 'Cuatro carriles de 10G sobre 8 fibras con MPO-12: OM3 100 m, OM4/OM5 150 m.',
  },
  '40gbase-lr4': {
    id: '40gbase-lr4', label: '40GBASE-LR4', standard: 'IEEE 802.3ba', speed: '40G', form: 'qsfp-plus', connector: 'lc', wavelengthNm: 1310,
    reachM: fiberReach('40G', SM), powerBudgetDb: 6.7, cost: 700, notes: 'Cuatro longitudes de onda CWDM por un par single-mode hasta 10 km.',
  },
  '40g-dac': {
    id: '40g-dac', label: '40G DAC (QSFP+ pasivo)', standard: 'SFF-8436', speed: '40G', form: 'qsfp-plus', connector: 'integral',
    reachM: { dac: 5 }, cost: 80, notes: 'Regla práctica: hasta 3-5 m.',
  },
  '100gbase-sr4': {
    id: '100gbase-sr4', label: '100GBASE-SR4', standard: 'IEEE 802.3bm', speed: '100G', form: 'qsfp28', connector: 'mpo', wavelengthNm: 850,
    reachM: fiberReach('100G', MM), powerBudgetDb: 1.9, cost: 200, notes: 'MPO-12 sobre multimode: OM3 70 m, OM4/OM5 100 m.',
  },
  '100gbase-lr4': {
    id: '100gbase-lr4', label: '100GBASE-LR4', standard: 'IEEE 802.3ba', speed: '100G', form: 'qsfp28', connector: 'lc', wavelengthNm: 1310,
    reachM: fiberReach('100G', SM), powerBudgetDb: 6.3, cost: 1100, notes: 'Cuatro lambdas de ~25G por un par single-mode hasta 10 km.',
  },
  '100g-dac': {
    id: '100g-dac', label: '100G DAC (QSFP28 pasivo)', standard: 'SFF-8665', speed: '100G', form: 'qsfp28', connector: 'integral',
    reachM: { dac: 3 }, cost: 120, notes: 'Regla práctica: hasta 3 m (5 m con cable más grueso).',
  },
};

/** What fits in each physical port (cage). SFP+ cages usually accept 1G SFP optics, QSFP28 accepts QSFP+: check vendor support. */
export const PORT_ACCEPTS: Record<PortId, PortId[]> = {
  'rj45-1g': ['rj45-1g'],
  'rj45-10g': ['rj45-10g', 'rj45-1g'],
  'rj45-40g': ['rj45-40g', 'rj45-10g', 'rj45-1g'],
  sfp: ['sfp'],
  'sfp-plus': ['sfp-plus', 'sfp'],
  'qsfp-plus': ['qsfp-plus'],
  qsfp28: ['qsfp28', 'qsfp-plus'],
};

// ---------------------------------------------------------------- PoE

export interface PoeClass {
  cls: number;
  /** Power type (1 = af, 2 = at, 3/4 = bt). */
  type: 1 | 2 | 3 | 4;
  standard: '802.3af' | '802.3at' | '802.3bt';
  /** Power the PSE reserves at its port (W). */
  pseW: number;
  /** Power guaranteed at the PD after cable losses (W). */
  pdW: number;
  pairs: 2 | 4;
}

export const POE_CLASSES: PoeClass[] = [
  { cls: 0, type: 1, standard: '802.3af', pseW: 15.4, pdW: 12.95, pairs: 2 },
  { cls: 1, type: 1, standard: '802.3af', pseW: 4, pdW: 3.84, pairs: 2 },
  { cls: 2, type: 1, standard: '802.3af', pseW: 7, pdW: 6.49, pairs: 2 },
  { cls: 3, type: 1, standard: '802.3af', pseW: 15.4, pdW: 12.95, pairs: 2 },
  { cls: 4, type: 2, standard: '802.3at', pseW: 30, pdW: 25.5, pairs: 2 },
  { cls: 5, type: 3, standard: '802.3bt', pseW: 45, pdW: 40, pairs: 4 },
  { cls: 6, type: 3, standard: '802.3bt', pseW: 60, pdW: 51, pairs: 4 },
  { cls: 7, type: 4, standard: '802.3bt', pseW: 75, pdW: 62, pairs: 4 },
  { cls: 8, type: 4, standard: '802.3bt', pseW: 90, pdW: 71.3, pairs: 4 },
];

export const POE_NOTES = {
  allocation: 'El switch reserva la potencia de la CLASE detectada (PSE), no lo que el equipo consume de verdad; por eso un PD clase 0 reserva 15,4 W aunque gaste 3 W. LLDP/CDP permite negociar menos.',
  cable: 'PoE funciona sobre Cat 5e o superior; 802.3bt tipo 4 (hasta 90 W) pide Cat 6A o superior por el calentamiento en haces grandes.',
  names: 'af = Type 1 (PSE 15,4 W), at = PoE+ Type 2 (30 W), bt = PoE++ Type 3 (60 W) y Type 4 (90 W).',
} as const;

export function poeClass(cls: number): PoeClass {
  const c = POE_CLASSES.find((p) => p.cls === cls);
  if (!c) throw new Error(`Unknown PoE class ${cls}`);
  return c;
}
