/**
 * Terminal module: `<Terminal>` renders any ShellSession (src/shell/types.ts) and works as well with
 * an on-screen keyboard as with a physical one.
 *
 *   const ref = useRef<TerminalHandle>(null);
 *   <Terminal ref={ref} session={session} autoFocus onCommand={(line) => …} />
 *   await ref.current?.run('show ip interface brief');
 *
 * The component fills its parent: give the parent a definite height.
 */
export { Terminal } from './Terminal';
export type { TerminalHandle, TerminalProps } from './Terminal';
export { createDemoSession } from './demoShell';
export type { DemoSession, DemoSessionOptions } from './demoShell';
