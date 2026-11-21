export declare class Timer {
    when: any;
    static now(): number;
    constructor();
    start(msecs: number): number;
    stop(): number;
    close(): void;
    ref(): void;
    unref(): void;
}
