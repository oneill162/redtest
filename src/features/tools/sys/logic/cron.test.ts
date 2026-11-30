import { describe, expect, it } from 'vitest';
import { buildCron, describeCron, nextRuns, parseCron } from './cron';

describe('parseCron', () => {
  it('parses lists, ranges, steps and names', () => {
    const r = parseCron('0,30 9-17/2 * jan-mar mon-fri');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.fields.minute.values).toEqual([0, 30]);
    expect(r.value.fields.hour.values).toEqual([9, 11, 13, 15, 17]);
    expect(r.value.fields.month.values).toEqual([1, 2, 3]);
    expect(r.value.fields.dayOfWeek.values).toEqual([1, 2, 3, 4, 5]);
  });
  it('treats 7 as Sunday and */15 as 0,15,30,45', () => {
    const r = parseCron('*/15 * * * 7');
    expect(r.ok && r.value.fields.minute.values).toEqual([0, 15, 30, 45]);
    expect(r.ok && r.value.fields.dayOfWeek.values).toEqual([0]);
  });
  it('expands shortcuts', () => {
    const r = parseCron('@daily');
    expect(r.ok && r.value.normalized).toBe('0 0 * * *');
    const rb = parseCron('@reboot');
    expect(rb.ok && rb.value.reboot).toBe(true);
  });
  it('reports precise errors', () => {
    const a = parseCron('* * * *');
    expect(!a.ok && a.error.code).toBe('field-count');
    const b = parseCron('60 * * * *');
    expect(!b.ok && b.error.code).toBe('out-of-range');
    expect(!b.ok && b.error.field).toBe('minute');
    const c = parseCron('* * * foo *');
    expect(!c.ok && c.error.code).toBe('unknown-name');
    const d = parseCron('10-5 * * * *');
    expect(!d.ok && d.error.code).toBe('invalid-range');
    const e = parseCron('*/0 * * * *');
    expect(!e.ok && e.error.code).toBe('invalid-step');
    expect(parseCron('').ok).toBe(false);
    expect(parseCron('@foo').ok).toBe(false);
    expect(parseCron('0 0 31 2 *').ok).toBe(false);
  });
});

describe('describeCron', () => {
  const text = (e: string) => {
    const r = describeCron(e);
    return r.ok ? r.value.text : r.error.message;
  };
  it('describes common schedules in Spanish', () => {
    expect(text('30 2 * * *')).toBe('Todos los días a las 02:30');
    expect(text('*/5 * * * *')).toBe('Cada 5 minutos');
    expect(text('* * * * *')).toBe('Cada minuto');
    expect(text('0 * * * *')).toBe('Al inicio de cada hora (minuto 0)');
    expect(text('0 9 * * 1-5')).toBe('De lunes a viernes a las 09:00');
    expect(text('0 0 1 * *')).toBe('El día 1 del mes a las 00:00');
    expect(text('0 3 * * 0')).toBe('Los domingos a las 03:00');
    expect(text('@reboot')).toContain('arranca');
  });
  it('warns about the day OR rule', () => {
    const r = describeCron('0 0 13 * 5');
    expect(r.ok && r.value.warnings.length).toBe(1);
  });
});

describe('nextRuns', () => {
  it('computes next runs in UTC', () => {
    const from = new Date(Date.UTC(2025, 0, 31, 12, 0)); // Fri 31 Jan 2025
    const r = nextRuns('30 2 * * *', from, 3, { timezone: 'utc' });
    expect(r.ok && r.value.map((d) => d.toISOString())).toEqual(['2025-02-01T02:30:00.000Z', '2025-02-02T02:30:00.000Z', '2025-02-03T02:30:00.000Z']);
  });
  it('is strictly after from', () => {
    const from = new Date(Date.UTC(2025, 0, 1, 2, 30));
    const r = nextRuns('30 2 * * *', from, 1, { timezone: 'utc' });
    expect(r.ok && r.value[0].toISOString()).toBe('2025-01-02T02:30:00.000Z');
  });
  it('handles every-15-minutes and weekdays', () => {
    const from = new Date(Date.UTC(2025, 0, 3, 23, 50)); // Friday
    const r = nextRuns('0 9 * * 1-5', from, 2, { timezone: 'utc' });
    expect(r.ok && r.value.map((d) => d.toISOString())).toEqual(['2025-01-06T09:00:00.000Z', '2025-01-07T09:00:00.000Z']);
    const q = nextRuns('*/15 * * * *', new Date(Date.UTC(2025, 0, 1, 0, 1)), 2, { timezone: 'utc' });
    expect(q.ok && q.value.map((d) => d.toISOString())).toEqual(['2025-01-01T00:15:00.000Z', '2025-01-01T00:30:00.000Z']);
  });
  it('uses OR for day-of-month and day-of-week', () => {
    // 13th or any Friday, from Mon 2025-01-06: first Friday is the 10th, then the 13th.
    const r = nextRuns('0 0 13 * 5', new Date(Date.UTC(2025, 0, 6, 0, 0)), 3, { timezone: 'utc' });
    expect(r.ok && r.value.map((d) => d.toISOString().slice(0, 10))).toEqual(['2025-01-10', '2025-01-13', '2025-01-17']);
  });
  it('finds Feb 29 and validates input', () => {
    const r = nextRuns('0 0 29 2 *', new Date(Date.UTC(2025, 0, 1)), 1, { timezone: 'utc' });
    expect(r.ok && r.value[0].toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(nextRuns('@reboot', new Date(), 3).ok && true).toBe(true);
    expect(nextRuns('* * * * *', new Date('x'), 3).ok).toBe(false);
    expect(nextRuns('* * * * *', new Date(), 0).ok).toBe(false);
  });
});

describe('buildCron', () => {
  it('builds expressions', () => {
    const r = buildCron({ every: 'day', hour: 2, minute: 30 });
    expect(r.ok && r.value.expression).toBe('30 2 * * *');
    expect(r.ok && r.value.description).toBe('Todos los días a las 02:30');
    const w = buildCron({ every: 'week', weekdays: [5, 1], hour: 8, minute: 0 });
    expect(w.ok && w.value.expression).toBe('0 8 * * 1,5');
    const m = buildCron({ every: 'minutes', interval: 10 });
    expect(m.ok && m.value.expression).toBe('*/10 * * * *');
  });
  it('rejects invalid choices', () => {
    expect(buildCron({ every: 'day', hour: 25, minute: 0 }).ok).toBe(false);
    expect(buildCron({ every: 'minutes', interval: 0 }).ok).toBe(false);
    expect(buildCron({ every: 'week', weekdays: [], hour: 1, minute: 1 }).ok).toBe(false);
  });
});

describe('weekday plurals', () => {
  it('uses correct plurals', () => {
    const r = describeCron('0 8 * * 1,6');
    expect(r.ok && r.value.text).toBe('Los lunes y sábados a las 08:00');
  });
});
