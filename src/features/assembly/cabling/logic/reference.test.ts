import { describe, expect, it } from 'vitest';
import {
  COPPER_CATEGORIES, CABLING_RULES, FIBER_TYPES, LOSS_ALLOWANCES, MEDIA, POE_CLASSES, TRANSCEIVERS, poeClass,
} from './reference';

describe('copper reference', () => {
  it('category bandwidth and reach', () => {
    expect(COPPER_CATEGORIES.cat5e.bandwidthMHz).toBe(100);
    expect(COPPER_CATEGORIES.cat6.bandwidthMHz).toBe(250);
    expect(COPPER_CATEGORIES.cat6a.bandwidthMHz).toBe(500);
    expect(COPPER_CATEGORIES.cat7.bandwidthMHz).toBe(600);
    expect(COPPER_CATEGORIES.cat8.bandwidthMHz).toBe(2000);
    expect(COPPER_CATEGORIES.cat5e.reachM['1G']).toBe(100);
    expect(COPPER_CATEGORIES.cat5e.reachM['10G']).toBe(0);
    expect(COPPER_CATEGORIES.cat6.reachM['10G']).toBe(55);
    expect(COPPER_CATEGORIES.cat6a.reachM['10G']).toBe(100);
    expect(COPPER_CATEGORIES.cat8.reachM['40G']).toBe(30);
    expect(COPPER_CATEGORIES.cat8.shielding).not.toContain('U/UTP');
  });
  it('channel rules', () => {
    expect(CABLING_RULES.permanentLinkMaxM + CABLING_RULES.patchCordsMaxM).toBe(CABLING_RULES.channelMaxM);
    expect(CABLING_RULES.channelMaxM).toBe(100);
    expect(CABLING_RULES.utpBendRadiusInstalled).toBe(4);
    expect(CABLING_RULES.utpPullTensionN).toBe(110);
    expect(CABLING_RULES.powerSeparationMm.under2kVA).toBeLessThan(CABLING_RULES.powerSeparationMm.over5kVA);
  });
});

describe('fiber reference', () => {
  it('core, colour, attenuation', () => {
    expect(FIBER_TYPES.om1.coreUm).toBe(62.5);
    expect(FIBER_TYPES.om3.jacketColour).toBe('aqua');
    expect(FIBER_TYPES.om5.jacketColour).toBe('verde lima');
    expect(FIBER_TYPES.os2.jacketColour).toBe('amarillo');
    expect(FIBER_TYPES.os2.attenuationDbPerKm[1310]).toBe(0.4);
    expect(FIBER_TYPES.os1.attenuationDbPerKm[1310]).toBe(1.0);
    expect(FIBER_TYPES.om3.attenuationDbPerKm[850]).toBe(3.0);
  });
  it('reach table', () => {
    expect(FIBER_TYPES.om3.reachM['10G']).toBe(300);
    expect(FIBER_TYPES.om4.reachM['10G']).toBe(400);
    expect(FIBER_TYPES.om4.reachM['40G']).toBe(150);
    expect(FIBER_TYPES.om3.reachM['100G']).toBe(70);
    expect(FIBER_TYPES.om1.reachM['1G']).toBe(275);
    expect(FIBER_TYPES.om2.reachM['1G']).toBe(550);
    expect(FIBER_TYPES.os2.reachM['10G']).toBe(10000);
  });
  it('allowances', () => {
    expect(LOSS_ALLOWANCES.standard.connectorPair).toBe(0.75);
    expect(LOSS_ALLOWANCES.standard.fusionSplice).toBe(0.3);
  });
});

describe('transceivers and media', () => {
  it('reach derived from the tables', () => {
    expect(TRANSCEIVERS['10gbase-sr'].reachM.om3).toBe(300);
    expect(TRANSCEIVERS['10gbase-sr'].reachM.om4).toBe(400);
    expect(TRANSCEIVERS['10gbase-sr'].reachM.os2).toBeUndefined();
    expect(TRANSCEIVERS['10gbase-lr'].reachM.os2).toBe(10000);
    expect(TRANSCEIVERS['10gbase-t'].reachM['cat6-utp']).toBe(55);
    expect(TRANSCEIVERS['10gbase-t'].reachM['cat6a-utp']).toBe(100);
    expect(TRANSCEIVERS['10gbase-t'].reachM['cat5e-utp']).toBeUndefined();
    expect(TRANSCEIVERS['1000base-t'].reachM['cat5e-utp']).toBe(100);
    expect(TRANSCEIVERS['1000base-sx'].reachM.om1).toBe(275);
    expect(TRANSCEIVERS['40gbase-sr4'].connector).toBe('mpo');
    expect(TRANSCEIVERS['40gbase-sr4'].reachM.om3).toBe(100);
    expect(TRANSCEIVERS['100gbase-sr4'].reachM.om4).toBe(100);
    expect(TRANSCEIVERS['10g-dac'].reachM.dac).toBe(5);
    expect(TRANSCEIVERS['1000base-sx'].wavelengthNm).toBe(850);
    expect(TRANSCEIVERS['1000base-lx'].wavelengthNm).toBe(1310);
  });
  it('every medium connector is consistent with its family', () => {
    for (const m of Object.values(MEDIA)) {
      if (m.family === 'copper') expect(m.connectors).toEqual(['rj45']);
      if (m.family === 'assembly') expect(m.connectors).toEqual(['integral']);
    }
  });
});

describe('PoE reference', () => {
  it('classes', () => {
    expect(poeClass(3)).toMatchObject({ standard: '802.3af', pseW: 15.4, pdW: 12.95, type: 1 });
    expect(poeClass(4)).toMatchObject({ standard: '802.3at', pseW: 30, pdW: 25.5, type: 2 });
    expect(poeClass(6)).toMatchObject({ standard: '802.3bt', pseW: 60, pdW: 51, type: 3 });
    expect(poeClass(8)).toMatchObject({ pseW: 90, pdW: 71.3, type: 4 });
    expect(poeClass(0).pseW).toBe(poeClass(3).pseW);
    for (const c of POE_CLASSES) expect(c.pdW).toBeLessThan(c.pseW);
    expect(() => poeClass(9)).toThrow();
  });
});
