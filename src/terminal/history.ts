/**
 * Command history with ArrowUp/ArrowDown navigation. Consecutive duplicates are collapsed and the
 * line being typed is stashed while the user walks through older entries.
 */
export class History {
  private entries: string[] = [];
  /** Position while navigating; `entries.length` means "the new line being typed". */
  private index = 0;
  private stash = '';
  private readonly max: number;

  constructor(max = 500) {
    this.max = Math.max(1, max);
  }

  get list(): readonly string[] {
    return this.entries;
  }

  /** Record an executed line and leave navigation at the newest position. */
  add(line: string): void {
    if (line.trim() !== '' && this.entries[this.entries.length - 1] !== line) {
      this.entries.push(line);
      if (this.entries.length > this.max) this.entries.shift();
    }
    this.reset();
  }

  /** Older entry, or null when there is none. `current` is what the input holds right now. */
  prev(current: string): string | null {
    if (this.index === 0) return null;
    if (this.index >= this.entries.length) {
      this.index = this.entries.length;
      this.stash = current;
    }
    this.index--;
    return this.entries[this.index]!;
  }

  /** Newer entry (finally the stashed line), or null when already at the newest position. */
  next(): string | null {
    if (this.index >= this.entries.length) return null;
    this.index++;
    return this.index === this.entries.length ? this.stash : this.entries[this.index]!;
  }

  reset(): void {
    this.index = this.entries.length;
    this.stash = '';
  }
}
