import { USyscalls } from '../browser-node/syscall';
export interface SyscallCallback {
    (response: [number, number, number]): void;
}
export declare function Syscall(cb: Function, trap: number): void;
export declare var Syscall6: typeof Syscall;
export declare var internal: USyscalls;
