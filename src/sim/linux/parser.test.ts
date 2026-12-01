import { describe, expect, it } from 'vitest';
import { parseLine, ParseError, type Word } from './parser';

const text = (w: Word): string => w.parts.map((p) => `${p.quote === 'none' ? '' : p.quote === 'single' ? "'" : '"'}${p.text}`).join('|');
const words = (line: string): string[] => parseLine(line)[0].pipeline.commands[0].words.map(text);

describe('parser', () => {
  it('splits words on whitespace and keeps quoted text together', () => {
    expect(words('ping -c 3  10.0.0.1')).toEqual(['ping', '-c', '3', '10.0.0.1']);
    expect(words('echo "a b" \'c d\' e\\ f')).toEqual(['echo', '"a b', "'c d", "e|' |f"]);
  });

  it('keeps empty quoted strings as words', () => {
    expect(words('echo "" x')).toEqual(['echo', '"', 'x']);
    expect(parseLine("echo ''")[0].pipeline.commands[0].words).toHaveLength(2);
  });

  it('builds pipelines and connectors', () => {
    const items = parseLine('a | b | c && d || e ; f');
    expect(items.map((i) => i.pipeline.commands.length)).toEqual([3, 1, 1, 1]);
    expect(items.map((i) => i.next)).toEqual(['&&', '||', ';', null]);
  });

  it('recognises assignments only before the command name', () => {
    const [item] = parseLine('FOO=1 BAR="x y" env A=B');
    const cmd = item.pipeline.commands[0];
    expect(cmd.assigns.map((a) => a.name)).toEqual(['FOO', 'BAR']);
    expect(cmd.words.map(text)).toEqual(['env', 'A=B']);
  });

  it('parses redirections, including 2>&1 and &>', () => {
    const cmd = parseLine('ping x > /dev/null 2>&1')[0].pipeline.commands[0];
    expect(cmd.words.map(text)).toEqual(['ping', 'x']);
    expect(cmd.redirs.map((r) => [r.fd, r.mode, r.dupTo])).toEqual([[1, '>', undefined], [2, 'dup', 1]]);
    const both = parseLine('cmd &>> out')[0].pipeline.commands[0];
    expect(both.redirs[0]).toMatchObject({ fd: 'both', mode: '>>' });
    const err = parseLine('cmd 2>/dev/null')[0].pipeline.commands[0];
    expect(err.redirs[0]).toMatchObject({ fd: 2, mode: '>' });
  });

  it('does not mistake digits inside words for file descriptors', () => {
    expect(words('ping 10.0.0.2')).toEqual(['ping', '10.0.0.2']);
    expect(words('echo 2')).toEqual(['echo', '2']);
  });

  it('keeps $(...) together even with spaces and quotes inside', () => {
    expect(words('echo $(hostname -I | cut -d" " -f1) x')).toHaveLength(3);
    expect(words('echo "$(echo a b)"')).toHaveLength(2);
  });

  it('turns backticks into $()', () => {
    expect(words('echo `hostname`')[1]).toBe('$(hostname)');
  });

  it('ignores comments', () => {
    expect(words('ls # not this')).toEqual(['ls']);
    expect(words('echo a#b')).toEqual(['echo', 'a#b']);
  });

  it('reports syntax errors with bash wording', () => {
    expect(() => parseLine('echo "abc')).toThrow(/unexpected EOF while looking for matching/);
    expect(() => parseLine('| ls')).toThrow("syntax error near unexpected token `|'");
    expect(() => parseLine('ls ;; ls')).toThrow(ParseError);
    expect(() => parseLine('ls &&')).toThrow(/unexpected end of file/);
    expect(() => parseLine('ls >')).toThrow(/newline/);
    expect(() => parseLine('echo (x)')).toThrow(/unexpected token/);
  });

  it('refuses background jobs with an explanation', () => {
    expect(() => parseLine('ping x &')).toThrow(/segundo plano/);
  });
});
