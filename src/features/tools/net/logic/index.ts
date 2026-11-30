/**
 * Network tools logic layer: pure TypeScript, no framework. Every public function takes plain input and returns
 * `Result<T>` (`{ ok: true, value } | { ok: false, error }`) with Spanish error messages; nothing throws.
 * See README.md for a function-by-function guide.
 */

export * from './result';
export * from './format';
export * from './ipv4-core';
export * from './subnet';
export * from './vlsm';
export * from './summarize';
export * from './wildcard';
export * from './bases';
export * from './ipv6-core';
export * from './ipv6';
export * from './mac-tools';
export * from './transfer';
export * from './prng';
export * from './practice';
export * from './flashcards';
export * from './data/reserved';
export * from './data/ports';
export * from './data/layers';
export * from './data/misc';
