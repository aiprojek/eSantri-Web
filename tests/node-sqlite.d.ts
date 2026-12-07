declare module 'node:sqlite' {
    export interface StatementSync {
        get(...namedOrPositionalParams: any[]): any;
        all(...namedOrPositionalParams: any[]): any[];
        run(...namedOrPositionalParams: any[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    }

    export class DatabaseSync {
        constructor(path: string, options?: { open?: boolean; readOnly?: boolean; enableForeignKeyConstraints?: boolean });
        exec(sql: string): void;
        prepare(sql: string): StatementSync;
        close(): void;
    }
}
