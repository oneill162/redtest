/** Port-number flashcards and "which layer?" questions built from the datasets. Deterministic per seed. */

import { PORT_ENTRIES } from './data/ports';
import type { PortEntry } from './data/ports';
import { OSI_LAYERS } from './data/layers';
import { createRng } from './prng';
import type { Rng } from './prng';

export interface Flashcard {
  id: string;
  kind: 'port-to-name' | 'name-to-port' | 'port-to-purpose' | 'layer';
  /** Spanish question. */
  prompt: string;
  /** Four options (shuffled), one of them correct. */
  choices: string[];
  /** The correct choice text. */
  answer: string;
  /** Other texts accepted when typing the answer instead of choosing. */
  acceptedAnswers: string[];
  /** Spanish explanation shown after answering. */
  explanation: string;
}

export interface FlashcardCheck {
  correct: boolean;
  expected: string;
  explanation: string;
}

export interface PortCardOptions {
  seed?: number | string;
  count?: number;
  direction?: 'port-to-name' | 'name-to-port' | 'port-to-purpose' | 'mixed';
  /** Only ports with all of these tags. */
  tags?: readonly string[];
  /** Restrict to the first N most common ports (list order). */
  pool?: readonly PortEntry[];
}

const label = (e: PortEntry) => `${e.name}`;
const portText = (e: PortEntry) => `${e.port}/${e.transport === 'tcp/udp' ? 'TCP y UDP' : e.transport.toUpperCase()}`;

function sample<T>(rng: Rng, items: readonly T[], n: number, exclude: (t: T) => boolean): T[] {
  return rng.shuffle(items.filter((t) => !exclude(t))).slice(0, n);
}

export function generatePortFlashcards(options: PortCardOptions = {}): Flashcard[] {
  const rng = createRng(options.seed ?? 1);
  const count = Math.max(1, Math.min(100, Math.trunc(options.count ?? 10)));
  let pool = options.pool ?? PORT_ENTRIES;
  if (options.tags?.length) pool = pool.filter((e) => options.tags!.every((t) => (e.tags as string[]).includes(t)));
  if (pool.length < 4) pool = PORT_ENTRIES;
  const order = rng.shuffle(pool);
  const cards: Flashcard[] = [];
  for (let i = 0; i < count; i++) {
    const entry = order[i % order.length];
    const dir = options.direction && options.direction !== 'mixed' ? options.direction : rng.pick(['port-to-name', 'name-to-port', 'port-to-purpose'] as const);
    const others = sample(rng, pool.length >= 4 ? pool : PORT_ENTRIES, 3, (e) => e.port === entry.port || e.name === entry.name);
    const detail = `${entry.name} usa ${portText(entry)}: ${entry.purpose}${entry.secureAlternative ? ` Alternativa segura: ${entry.secureAlternative}.` : ''}`;
    if (dir === 'port-to-name') {
      const answer = label(entry);
      cards.push({
        id: `port-${i + 1}`, kind: dir,
        prompt: `¿Qué protocolo usa el puerto ${entry.port}${entry.transport === 'tcp/udp' ? '' : `/${entry.transport.toUpperCase()}`}?`,
        choices: rng.shuffle([answer, ...others.map(label)]), answer, acceptedAnswers: [answer], explanation: detail,
      });
    } else if (dir === 'name-to-port') {
      const answer = String(entry.port);
      cards.push({
        id: `port-${i + 1}`, kind: dir,
        prompt: `¿Qué número de puerto usa ${entry.name} por defecto?`,
        choices: rng.shuffle([answer, ...others.map((e) => String(e.port))]), answer, acceptedAnswers: [answer], explanation: detail,
      });
    } else {
      const answer = label(entry);
      cards.push({
        id: `port-${i + 1}`, kind: dir,
        prompt: `¿Qué protocolo cumple esta función? ${entry.purpose}`,
        choices: rng.shuffle([answer, ...others.map(label)]), answer, acceptedAnswers: [answer], explanation: detail,
      });
    }
  }
  return cards;
}

interface LayerTerm {
  term: string;
  layer: number;
  kind: 'protocol' | 'device' | 'pdu' | 'address' | 'fault';
}

/** Terms that belong clearly to a single OSI layer. */
const LAYER_TERMS: readonly LayerTerm[] = [
  { term: 'HTTP', layer: 7, kind: 'protocol' }, { term: 'DNS', layer: 7, kind: 'protocol' },
  { term: 'DHCP', layer: 7, kind: 'protocol' }, { term: 'SMTP', layer: 7, kind: 'protocol' },
  { term: 'SSH', layer: 7, kind: 'protocol' }, { term: 'FTP', layer: 7, kind: 'protocol' },
  { term: 'TLS (cifrado)', layer: 6, kind: 'protocol' }, { term: 'Codificación UTF-8', layer: 6, kind: 'protocol' },
  { term: 'NetBIOS (sesiones)', layer: 5, kind: 'protocol' }, { term: 'RPC', layer: 5, kind: 'protocol' },
  { term: 'TCP', layer: 4, kind: 'protocol' }, { term: 'UDP', layer: 4, kind: 'protocol' },
  { term: 'Segment', layer: 4, kind: 'pdu' }, { term: 'Número de puerto', layer: 4, kind: 'address' },
  { term: 'IPv4', layer: 3, kind: 'protocol' }, { term: 'ICMP', layer: 3, kind: 'protocol' },
  { term: 'OSPF', layer: 3, kind: 'protocol' }, { term: 'Router', layer: 3, kind: 'device' },
  { term: 'Packet', layer: 3, kind: 'pdu' }, { term: 'Dirección IP', layer: 3, kind: 'address' },
  { term: 'Ethernet (tramas)', layer: 2, kind: 'protocol' }, { term: 'STP', layer: 2, kind: 'protocol' },
  { term: 'VLAN 802.1Q', layer: 2, kind: 'protocol' }, { term: 'Switch (L2)', layer: 2, kind: 'device' },
  { term: 'Frame', layer: 2, kind: 'pdu' }, { term: 'Dirección MAC', layer: 2, kind: 'address' },
  { term: 'Hub', layer: 1, kind: 'device' }, { term: 'Cable UTP', layer: 1, kind: 'device' },
  { term: 'Repeater', layer: 1, kind: 'device' }, { term: 'Bits', layer: 1, kind: 'pdu' },
];

export interface LayerCardOptions {
  seed?: number | string;
  count?: number;
  /** 'terms' = protocols/devices/PDUs; 'faults' = troubleshooting symptoms; 'mixed' (default). */
  mode?: 'terms' | 'faults' | 'mixed';
}

const layerChoiceText = (n: number): string => {
  const l = OSI_LAYERS.find((x) => x.number === n)!;
  return `Capa ${n} (${l.name})`;
};

export function generateLayerQuestions(options: LayerCardOptions = {}): Flashcard[] {
  const rng = createRng(options.seed ?? 1);
  const count = Math.max(1, Math.min(100, Math.trunc(options.count ?? 10)));
  const mode = options.mode ?? 'mixed';
  const cards: Flashcard[] = [];
  const terms = rng.shuffle(LAYER_TERMS);
  const faults = rng.shuffle(OSI_LAYERS.flatMap((l) => l.typicalFaults.map((f) => ({ fault: f, layer: l.number }))));
  for (let i = 0; i < count; i++) {
    const useFault = mode === 'faults' || (mode === 'mixed' && rng.chance(0.4));
    let layerNumber: number;
    let prompt: string;
    let explanation: string;
    if (useFault) {
      const f = faults[i % faults.length];
      layerNumber = f.layer;
      prompt = `Síntoma de troubleshooting: "${f.fault}". ¿En qué capa OSI está el problema?`;
      const l = OSI_LAYERS[f.layer - 1];
      explanation = `Es un fallo típico de la capa ${f.layer} (${l.name}), cuyo PDU es ${l.pdu}. ${l.description}`;
    } else {
      const t = terms[i % terms.length];
      layerNumber = t.layer;
      const what = { protocol: 'El protocolo', device: 'El dispositivo', pdu: 'La PDU', address: 'El direccionamiento', fault: 'El elemento' }[t.kind];
      prompt = `${what} "${t.term}" opera principalmente en la capa...`;
      const l = OSI_LAYERS[t.layer - 1];
      explanation = `${t.term} pertenece a la capa ${t.layer} (${l.name}, ${l.spanishName}). ${l.description}`;
    }
    const answer = layerChoiceText(layerNumber);
    const wrong = rng.shuffle([1, 2, 3, 4, 5, 6, 7].filter((n) => n !== layerNumber)).slice(0, 3).map(layerChoiceText);
    const layer = OSI_LAYERS[layerNumber - 1];
    cards.push({
      id: `layer-${i + 1}`, kind: 'layer', prompt, choices: rng.shuffle([answer, ...wrong]), answer,
      acceptedAnswers: [answer, String(layerNumber), `capa ${layerNumber}`, `l${layerNumber}`, `layer ${layerNumber}`, layer.name.toLowerCase(), layer.spanishName.toLowerCase()],
      explanation,
    });
  }
  return cards;
}

/** Tolerant check for typed or chosen answers (case, accents, "capa 3", "L3", "3"). */
export function checkFlashcard(card: Flashcard, input: string): FlashcardCheck {
  const norm = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
  const typed = norm(input);
  const correct = typed !== '' && card.acceptedAnswers.some((a) => norm(a) === typed);
  return { correct, expected: card.answer, explanation: card.explanation };
}
