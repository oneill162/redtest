import { describe, expect, it } from 'vitest';
import { createUiStore, FULL_SNAP, HALF_SNAP, PEEK_SNAP } from './uiStore';

const device = (id: string) => ({ kind: 'device', id }) as const;

describe('uiStore tools', () => {
  it('starts on the select tool with the clock running in real time', () => {
    const s = createUiStore().getState();
    expect(s.tool).toBe('select');
    expect(s.animMode).toBe('realtime');
    expect(s.running).toBe(true);
  });

  it('opens the palette with the add tool and leaves the tool when the palette closes without a model', () => {
    const store = createUiStore();
    store.getState().setTool('add');
    expect(store.getState().paletteOpen).toBe(true);
    store.getState().setPaletteOpen(false);
    expect(store.getState().tool).toBe('select');
  });

  it('keeps the add tool while a model waits for a tap on the canvas', () => {
    const store = createUiStore();
    store.getState().setTool('add');
    store.getState().setPendingModel('pc');
    expect(store.getState()).toMatchObject({ tool: 'add', paletteOpen: false, pendingModelId: 'pc' });
    store.getState().cancelFlow();
    expect(store.getState()).toMatchObject({ tool: 'select', pendingModelId: null });
  });

  it('starts the cable flow at the first device and leaves it when the tool is tapped again', () => {
    const store = createUiStore();
    store.getState().setTool('cable');
    expect(store.getState().cable).toEqual({ stage: 'pick-a' });
    store.getState().setCable({ stage: 'pick-b', a: { deviceId: 'd1', port: 'eth0' } });
    expect(store.getState().tool).toBe('cable');
    store.getState().setTool('cable');
    expect(store.getState()).toMatchObject({ tool: 'select', cable: null });
  });

  it('"mover" replaces any other flow', () => {
    const store = createUiStore();
    store.getState().setTool('cable');
    store.getState().setMoving('d1');
    expect(store.getState()).toMatchObject({ tool: 'select', cable: null, moving: 'd1' });
  });
});

describe('uiStore selection and the phone sheet', () => {
  it('opens the panel on selection unless asked not to', () => {
    const store = createUiStore();
    store.getState().select(device('d1'), { openPanel: false });
    expect(store.getState().panelOpen).toBe(false);
    store.getState().select(device('d1'));
    expect(store.getState().panelOpen).toBe(true);
  });

  it('remembers the requested tab', () => {
    const store = createUiStore();
    store.getState().select(device('d1'), { tab: 'cli' });
    expect(store.getState().panelTab).toBe('cli');
  });

  it('a new selection with the panel closed peeks, whatever height the sheet had', () => {
    const store = createUiStore();
    store.getState().select(device('d1'));
    store.getState().setSheetSnap(FULL_SNAP);
    store.getState().setPanelOpen(false);
    store.getState().select(device('d2'));
    expect(store.getState()).toMatchObject({ panelOpen: true, sheetSnap: PEEK_SNAP });
  });

  it('a new selection with the sheet at full height comes down to half', () => {
    const store = createUiStore();
    store.getState().select(device('d1'));
    store.getState().setSheetSnap(FULL_SNAP);
    store.getState().select(device('d2'));
    expect(store.getState().sheetSnap).toBe(HALF_SNAP);
  });

  it('the same selection coming back after a canvas flow sits at half at most', () => {
    const store = createUiStore();
    store.getState().select(device('d1'));
    store.getState().setSheetSnap(FULL_SNAP);
    store.getState().setPanelOpen(false);
    store.getState().select(device('d1'));
    expect(store.getState()).toMatchObject({ panelOpen: true, sheetSnap: HALF_SNAP });
  });

  it('re-selecting what is already shown leaves the sheet alone', () => {
    const store = createUiStore();
    store.getState().select(device('d1'));
    store.getState().setSheetSnap(FULL_SNAP);
    store.getState().select(device('d1'));
    expect(store.getState().sheetSnap).toBe(FULL_SNAP);
  });

  it('never raises a low sheet', () => {
    const store = createUiStore();
    store.getState().select(device('d1'));
    store.getState().select(device('d2'));
    expect(store.getState().sheetSnap).toBe(PEEK_SNAP);
  });
});

describe('uiStore animation mode', () => {
  it('pauses the clock in step mode and resumes it in real time', () => {
    const store = createUiStore();
    store.getState().setAnimMode('step');
    expect(store.getState()).toMatchObject({ animMode: 'step', running: false });
    store.getState().setStepInfo('ARP', 12);
    expect(store.getState().stepInfo).toMatchObject({ seq: 1, text: 'ARP', time: 12 });
    store.getState().setAnimMode('realtime');
    expect(store.getState()).toMatchObject({ animMode: 'realtime', running: true, stepInfo: null });
  });

  it('honours the initial mode and autoplay', () => {
    expect(createUiStore({ animMode: 'step' }).getState().running).toBe(false);
    expect(createUiStore({ running: false }).getState().running).toBe(false);
  });
});
