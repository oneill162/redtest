import { describe, expect, it } from 'vitest';
import { lineText, ScrollBuffer } from './buffer';

const texts = (buffer: ScrollBuffer) => buffer.lines.map(lineText);

describe('ScrollBuffer', () => {
  it('splits text on newlines and keeps the unterminated tail open', () => {
    const buffer = new ScrollBuffer();
    buffer.write('uno\ndos\ntres');
    expect(texts(buffer)).toEqual(['uno', 'dos', 'tres']);
    expect(buffer.open).toBe(true);
    expect(buffer.openLine && lineText(buffer.openLine)).toBe('tres');

    buffer.write('!\n');
    expect(texts(buffer)).toEqual(['uno', 'dos', 'tres!']);
    expect(buffer.open).toBe(false);
    expect(buffer.openLine).toBeNull();
  });

  it('appends progressive writes to the same line and merges equal styles', () => {
    const buffer = new ScrollBuffer();
    buffer.write('!');
    buffer.write('!');
    buffer.write('.', 'warn');
    buffer.write('!');
    expect(texts(buffer)).toEqual(['!!.!']);
    expect(buffer.lines[0]!.segs).toEqual([
      { text: '!!', style: 'normal' },
      { text: '.', style: 'warn' },
      { text: '!', style: 'normal' },
    ]);
  });

  it('replaces the line object but keeps its id when a line grows', () => {
    const buffer = new ScrollBuffer();
    buffer.write('a');
    const first = buffer.lines[0]!;
    buffer.write('b');
    expect(buffer.lines[0]).not.toBe(first);
    expect(buffer.lines[0]!.id).toBe(first.id);
  });

  it('keeps empty lines', () => {
    const buffer = new ScrollBuffer();
    buffer.write('\n');
    buffer.write('a\n\nb\n');
    expect(texts(buffer)).toEqual(['', 'a', '', 'b']);
    expect(buffer.open).toBe(false);
  });

  it('normalises CRLF, treats a lone CR as "restart the line" and drops escape sequences', () => {
    const buffer = new ScrollBuffer();
    buffer.write('uno\r\ndos\r\n');
    buffer.write('10%');
    buffer.write('\r50%');
    buffer.write('\r100%\n');
    buffer.write('\u001b[31mrojo\u001b[0m\u0007\n');
    expect(texts(buffer)).toEqual(['uno', 'dos', '100%', 'rojo']);
  });

  it('writeLine builds one styled line and never leaves it open', () => {
    const buffer = new ScrollBuffer();
    buffer.writeLine([
      { text: 'R1# ', style: 'prompt' },
      { text: 'show\nversion', style: 'input' },
    ]);
    expect(texts(buffer)).toEqual(['R1# show version']);
    expect(buffer.lines[0]!.segs.map((seg) => seg.style)).toEqual(['prompt', 'input']);
    expect(buffer.open).toBe(false);
  });

  it('caps the scrollback, dropping the oldest lines in batches', () => {
    const buffer = new ScrollBuffer(100, 10);
    for (let i = 0; i < 1000; i++) buffer.write(`line ${i}\n`);
    expect(buffer.lines.length).toBeGreaterThanOrEqual(100);
    expect(buffer.lines.length).toBeLessThanOrEqual(110);
    expect(lineText(buffer.lines[buffer.lines.length - 1]!)).toBe('line 999');
    const ids = buffer.lines.map((line) => line.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('uses about 3000 lines by default', () => {
    const buffer = new ScrollBuffer();
    for (let i = 0; i < 10000; i++) buffer.write(`${i}\n`);
    expect(buffer.lines.length).toBeGreaterThanOrEqual(3000);
    expect(buffer.lines.length).toBeLessThanOrEqual(3300);
  });

  it('force-wraps a runaway unterminated line', () => {
    const buffer = new ScrollBuffer();
    for (let i = 0; i < 1000; i++) buffer.write('0123456789');
    expect(buffer.lines.length).toBeGreaterThan(1);
    expect(texts(buffer).join('')).toHaveLength(10000);
    expect(Math.max(...texts(buffer).map((t) => t.length))).toBeLessThanOrEqual(4000);
  });

  it('clear empties everything and bumps the version', () => {
    const buffer = new ScrollBuffer();
    buffer.write('a\nb');
    const version = buffer.version;
    buffer.clear();
    expect(buffer.lines).toEqual([]);
    expect(buffer.open).toBe(false);
    expect(buffer.version).toBeGreaterThan(version);
    buffer.write('c');
    expect(buffer.toText()).toBe('c');
  });

  it('softBreak starts the next output on a new line without ever leaving a blank one', () => {
    const glued = new ScrollBuffer();
    glued.write('!!^C');
    glued.softBreak();
    glued.write('Success rate is 40 percent\n');
    expect(texts(glued)).toEqual(['!!^C', 'Success rate is 40 percent']);

    const terminated = new ScrollBuffer();
    terminated.write('!!^C');
    terminated.softBreak();
    terminated.write('\n');
    terminated.write('Success rate is 40 percent\n');
    expect(texts(terminated)).toEqual(['!!^C', 'Success rate is 40 percent']);

    const nothingOpen = new ScrollBuffer();
    nothingOpen.write('done\n');
    nothingOpen.softBreak();
    nothingOpen.write('next\n');
    expect(texts(nothingOpen)).toEqual(['done', 'next']);
  });

  it('closeLine terminates the open line without adding text', () => {
    const buffer = new ScrollBuffer();
    buffer.write('abc');
    buffer.closeLine();
    buffer.write('def\n');
    expect(texts(buffer)).toEqual(['abc', 'def']);
  });
});
