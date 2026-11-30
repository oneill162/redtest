/**
 * Guided tutorial: mount a small wall rack correctly, from the bottom up, with the reason for every step.
 * Steps are data with a machine-checkable `expect`; `tutorialProgress` evaluates them against any rack state.
 */
import { openFrontUnits, resolvePlacements } from './geometry';
import type { Resolved } from './geometry';
import { validateRack } from './validate';
import type { PoeDemand, RackState, Site, StepExpect, Tutorial, TutorialProgress, TutorialStep } from './types';

function units(state: RackState, itemId: string): Resolved[] {
  return resolvePlacements(state).filter((r) => r.item.id === itemId);
}

function inletCount(r: Resolved): number {
  return r.item.power ? r.item.power.psuCount : 1;
}

/** Is the goal of a step met in this rack? */
export function isExpectMet(expect: StepExpect, state: RackState, site: Site): boolean {
  switch (expect.kind) {
    case 'checklist':
      return state.checklist[expect.item];
    case 'placed': {
      const found = units(state, expect.itemId).filter((r) => {
        if (expect.bottomU === undefined && expect.face === undefined) return true;
        if (r.placement.mount.kind !== 'u') return false;
        if (expect.bottomU !== undefined && r.placement.mount.bottomU !== expect.bottomU) return false;
        return expect.face === undefined || r.placement.mount.face === expect.face;
      });
      return found.length >= (expect.count ?? 1);
    }
    case 'fed-from-feed': {
      const list = units(state, expect.itemId);
      return list.length > 0 && list.every((r) => state.links.some((l) => l.from.placementId === r.placement.id && l.to.kind === 'feed'));
    }
    case 'plugged-into': {
      const list = units(state, expect.itemId);
      return (
        list.length > 0 &&
        list.every((r) => {
          for (let inlet = 0; inlet < inletCount(r); inlet++) {
            const link = state.links.find((l) => l.from.placementId === r.placement.id && l.from.inlet === inlet);
            if (!link || link.to.kind !== 'outlet') return false;
            const target = link.to.placementId;
            if (!resolvePlacements(state).some((t) => t.placement.id === target && t.item.id === expect.sourceItemId)) return false;
          }
          return true;
        })
      );
    }
    case 'poe-plan': {
      return units(state, expect.itemId).some((r) => covers(r.placement.poe ?? [], expect.demand));
    }
    case 'no-open-u':
      return state.placements.length > 0 && openFrontUnits(state).length === 0;
    case 'clean':
      return state.placements.length > 0 && !validateRack(state, site).some((f) => f.severity !== 'info');
  }
}

function covers(plan: PoeDemand[], demand: PoeDemand[]): boolean {
  return demand.every((d) => plan.filter((p) => p.pdTypeId === d.pdTypeId).reduce((s, p) => s + p.count, 0) >= d.count);
}

/** Which steps are done. Steps are checked independently; `currentIndex` is the first one that is not done. */
export function tutorialProgress(tutorial: Tutorial, state: RackState): TutorialProgress {
  const steps = tutorial.steps.map((s) => ({ stepId: s.id, done: isExpectMet(s.expect, state, tutorial.site) }));
  const first = steps.findIndex((s) => !s.done);
  return { steps, currentIndex: first === -1 ? steps.length : first, completed: first === -1 };
}

const step = (
  id: string,
  title: string,
  instruction: string,
  why: string,
  hint: string,
  expect: StepExpect,
  focusItemIds: string[],
): TutorialStep => ({ id, title, instruction, why, hint, expect, focusItemIds });

const UPS = 'ups-1500-120';
const PDU = 'pdu-1u-120-15a';

export const TUTORIAL_SMALL_RACK: Tutorial = {
  id: 'rack-pequeno',
  title: 'Tu primer rack de pared, de abajo hacia arriba',
  intro:
    'Vas a armar el rack de una sucursal pequeña: UPS, PDU, router, switch y cableado de cobre. Se monta siempre de abajo hacia arriba y de lo más pesado a lo más ligero. En cada paso verás por qué.',
  rackId: 'rack-12u-wall',
  site: { voltage: 120, feeds: [{ id: 'A', breakerAmps: 15 }] },
  inventory: [
    { itemId: UPS, max: 1 },
    { itemId: PDU, max: 1 },
    { itemId: 'router-1u', max: 1 },
    { itemId: 'sw-24', max: 1 },
    { itemId: 'cm-1u', max: 1 },
    { itemId: 'pp-24', max: 1 },
    { itemId: 'blank-1u', max: 5 },
    { itemId: 'blank-2u', max: 2 },
  ],
  steps: [
    step(
      'ups',
      'Monta el UPS en U1',
      'Monta el UPS en la posición más baja del rack (U1).',
      'El UPS es lo más pesado (24 kg por sus baterías). Abajo baja el centro de gravedad y es más fácil y seguro de instalar: es la primera regla de montaje.',
      'Arrastra el UPS hasta U1; ocupa 2U (U1 y U2).',
      { kind: 'placed', itemId: UPS, bottomU: 1, face: 'front' },
      [UPS],
    ),
    step(
      'pdu',
      'Monta el PDU encima del UPS',
      'Monta el PDU de 1U en U3, justo sobre el UPS.',
      'El PDU reparte la energía con cables cortos. Cerca del UPS evitas cables largos que cruzan el rack y tapan el flujo de aire.',
      'U1 y U2 son del UPS: el siguiente espacio libre es U3.',
      { kind: 'placed', itemId: PDU, bottomU: 3 },
      [PDU],
    ),
    step(
      'ups-feed',
      'Conecta el UPS a la sala',
      'Conecta el cable de entrada del UPS al feed A de la sala.',
      'El UPS se alimenta de un circuito de pared, nunca de otro equipo del rack: él es la primera fuente de energía.',
      'Toca la entrada del UPS y elige el feed A.',
      { kind: 'fed-from-feed', itemId: UPS },
      [UPS],
    ),
    step(
      'pdu-ups',
      'Conecta el PDU al UPS',
      'Conecta la entrada del PDU a un outlet del UPS.',
      'Todo lo que cuelga del UPS sigue vivo en un corte. El PDU no va a otro PDU (daisy chain), va al UPS o directo al feed.',
      'El plug NEMA 5-15P del PDU entra en un outlet NEMA 5-15R del UPS.',
      { kind: 'plugged-into', itemId: PDU, sourceItemId: UPS },
      [PDU, UPS],
    ),
    step(
      'router',
      'Monta el router',
      'Monta el router de 1U en U4.',
      'El equipo que más consume y más calienta va abajo: el aire frío entra por el frente en la parte baja y sube. Lo ligero y pasivo va arriba.',
      'Un U libre justo sobre el PDU.',
      { kind: 'placed', itemId: 'router-1u', bottomU: 4 },
      ['router-1u'],
    ),
    step(
      'router-power',
      'Alimenta el router',
      'Conecta la PSU del router a un outlet del PDU.',
      'Cada PSU necesita su propio outlet. El inlet C14 del router va a un outlet C13 o NEMA del PDU con un cable de poder estándar.',
      'Toca la PSU del router y luego un outlet libre del PDU.',
      { kind: 'plugged-into', itemId: 'router-1u', sourceItemId: PDU },
      ['router-1u', PDU],
    ),
    step(
      'switch',
      'Monta el switch',
      'Monta el switch de 24 puertos en U5.',
      'El switch queda cerca del router (uplink corto) y debajo de los patch panels, como en un rack de comunicaciones real.',
      'Justo encima del router.',
      { kind: 'placed', itemId: 'sw-24', bottomU: 5 },
      ['sw-24'],
    ),
    step(
      'switch-power',
      'Alimenta el switch',
      'Conecta el switch a un outlet del PDU.',
      'Un equipo sin cable de poder está apagado: el simulador te lo marca como error.',
      'Mismo procedimiento que con el router.',
      { kind: 'plugged-into', itemId: 'sw-24', sourceItemId: PDU },
      ['sw-24', PDU],
    ),
    step(
      'manager',
      'Monta el cable manager',
      'Monta el cable manager horizontal de 1U en U6, sobre el switch.',
      'Los patch cords entre el switch y el patch panel pasan por el manager: ordenados, con radio de curvatura y sin tapar los puertos.',
      'Va entre el switch y el patch panel.',
      { kind: 'placed', itemId: 'cm-1u', bottomU: 6 },
      ['cm-1u'],
    ),
    step(
      'panel',
      'Monta el patch panel',
      'Monta el patch panel de 24 puertos en U7, pegado al cable manager.',
      'El patch panel termina el cableado horizontal que baja a las oficinas. Cerca del switch los patch cords son cortos (0,3 a 1 m) y es fácil seguirlos.',
      'U7, justo sobre el manager.',
      { kind: 'placed', itemId: 'pp-24', bottomU: 7 },
      ['pp-24'],
    ),
    step(
      'blank',
      'Tapa los huecos',
      'Coloca blanking panels en todas las U abiertas (U8 a U12).',
      'Un hueco abierto deja que el aire caliente de atrás regrese a la entrada de los equipos (recirculation). Además queda reservado para crecer.',
      'Hay 5U libres: usa dos de 2U y una de 1U, o cinco de 1U.',
      { kind: 'no-open-u' },
      ['blank-1u', 'blank-2u'],
    ),
    step(
      'ground',
      'Confirma la puesta a tierra',
      'Marca en la lista que el rack está conectado a la barra de tierra.',
      'El grounding y el bonding (ANSI/TIA-607) protegen a las personas y descargan estática. Es una tarea física que el simulador no ve: la confirmas tú.',
      'Toca el punto "Puesta a tierra" de la lista.',
      { kind: 'checklist', item: 'grounded' },
      [],
    ),
    step(
      'labels',
      'Etiqueta todo',
      'Marca en la lista que equipos, PDU y cables están etiquetados.',
      'Etiquetar (ANSI/TIA-606) cuesta minutos hoy y ahorra horas cuando algo falla a las 3 de la mañana.',
      'Toca el punto "Etiquetas" de la lista.',
      { kind: 'checklist', item: 'labeled' },
      [],
    ),
    step(
      'review',
      'Revisión final',
      'Resuelve cualquier aviso que quede hasta que la revisión salga sin errores ni advertencias.',
      'Un rack bien armado no solo "funciona": cumple peso, energía, aire y orden. La revisión resume todo en un lugar.',
      'Abre la lista de hallazgos y corrige uno por uno.',
      { kind: 'clean' },
      [],
    ),
  ],
  outro:
    'Buen trabajo. El orden fue: lo pesado abajo, la energía primero, lo activo, el cableado ordenado, los huecos tapados y la puesta a tierra confirmada. Es el mismo orden de una instalación real.',
};

export const TUTORIALS: Tutorial[] = [TUTORIAL_SMALL_RACK];

export function getTutorial(id: string): Tutorial | undefined {
  return TUTORIALS.find((t) => t.id === id);
}
