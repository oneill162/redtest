/**
 * Logic layer of the `sys` tools: pure, framework-free functions. See README.md for the API.
 * Functions never throw on bad input: they return `{ ok: false, error: { code, message, field? } }` with a Spanish message.
 */
export * from './result';
export * from './format';
export * from './prng';
export * from './units';
export * from './raid';
export * from './power';
export * from './permissions';
export * from './cron';
export * from './availability';
export * from './backup';
export * from './rack';
export * from './linux-commands';
export * from './ios-commands';
export * from './practice';
export * from './survival';
