export declare class FSEvent {
    onchange: (status: any, event: any, filename: string) => void;
    onstop: () => void;
    start(filename: string, persistent: boolean, recursive: boolean): any;
    stop(): void;
    close(): void;
}
