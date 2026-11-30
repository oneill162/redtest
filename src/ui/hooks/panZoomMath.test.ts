import { describe, expect, it } from 'vitest';
import { IDENTITY, boundsOf, fitBounds, pinchTransform, screenToWorld, worldToScreen, wheelZoomFactor, zoomBy, zoomTo } from './panZoomMath';

describe('pan/zoom math', () => {
  it('screen/world conversion round-trips', () => {
    const t = { x: 30, y: -10, k: 2.5 };
    const p = { x: 123, y: 45 };
    const back = worldToScreen(t, screenToWorld(t, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });
  it('zooming keeps the focal point fixed', () => {
    const t = { x: 10, y: 20, k: 1 };
    const focal = { x: 200, y: 150 };
    const before = screenToWorld(t, focal);
    const next = zoomBy(t, focal, 2, 0.25, 4);
    const after = screenToWorld(next, focal);
    expect(next.k).toBe(2);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
  it('clamps the scale to min/max', () => {
    expect(zoomTo(IDENTITY, { x: 0, y: 0 }, 100, 0.5, 4).k).toBe(4);
    expect(zoomTo(IDENTITY, { x: 0, y: 0 }, 0.001, 0.5, 4).k).toBe(0.5);
  });
  it('pinch doubles the scale when fingers spread to twice the distance, around the midpoint', () => {
    const a0 = { x: 100, y: 100 }, b0 = { x: 200, y: 100 };
    const a1 = { x: 50, y: 100 }, b1 = { x: 250, y: 100 };
    const t = pinchTransform(IDENTITY, a0, b0, a1, b1, 0.25, 4);
    expect(t.k).toBeCloseTo(2);
    const w = screenToWorld(IDENTITY, { x: 150, y: 100 });
    const s = worldToScreen(t, w);
    expect(s.x).toBeCloseTo(150);
    expect(s.y).toBeCloseTo(100);
  });
  it('fitBounds centres the bounds inside the viewport', () => {
    const t = fitBounds({ x: 0, y: 0, width: 400, height: 200 }, { width: 800, height: 600 }, { padding: 0 });
    expect(t.k).toBe(2);
    const c = worldToScreen(t, { x: 200, y: 100 });
    expect(c).toEqual({ x: 400, y: 300 });
  });
  it('wheel zoom factor: scrolling up zooms in, down zooms out', () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
  });
  it('boundsOf returns null for nothing and the box for points', () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([{ x: 10, y: 10 }, { x: 30, y: 50 }])).toMatchObject({ x: 10, y: 10, width: 20, height: 40 });
  });
});
