/**
 * Terminal module: `<Terminal>` renders any ShellSession (src/shell/types.ts) and works as well with
 * an on-screen keyboard as with a physical one.
 *
 *   const ref = useRef<TerminalHandle>(null);
 *   <Terminal ref={ref} session={session} autoFocus onCommand={(line) => …} />
 *   await ref.current?.run('show ip interface brief');
 *
 * The component fills its parent: give the parent a definite height.
 *
 * `getTerminalController(session)` gives access to the per-session state (scrollback, history, queue) without a
 * mounted view: `getTerminalController(session).run('ping 10.0.0.1')` types a command into a terminal that is
 * not on screen right now.
 */
export { Terminal } from './Terminal';
export type { TerminalHandle, TerminalProps } from './Terminal';
export { getTerminalController } from './controller';
export type { TerminalController } from './controller';
export { createDemoSession } from './demoShell';
export type { DemoSession, DemoSessionOptions } from './demoShell';
