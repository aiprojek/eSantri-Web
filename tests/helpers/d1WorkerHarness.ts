import { createRequire } from 'node:module';
import type { DatabaseSync as NodeSqliteDatabaseSync } from 'node:sqlite';
import {
    SYNC_D1_SQL_SCHEMA,
    SYNC_D1_WORKER_SCRIPT,
} from '../../services/syncD1WorkerScripts';

const nodeRequire = createRequire(import.meta.url);
let DatabaseSync: any = null;
let hasNodeSqlite = false;
try {
    const mod = nodeRequire('node:sqlite');
    DatabaseSync = mod.DatabaseSync;
    hasNodeSqlite = Boolean(DatabaseSync);
} catch {
    hasNodeSqlite = false;
}
export { hasNodeSqlite };

export interface D1PreparedStatementEmulator {
    bind: (...args: any[]) => D1PreparedStatementEmulator;
    first: (col?: string) => Promise<any>;
    all: () => Promise<{ results: any[]; success: boolean }>;
    run: () => Promise<{ success: boolean; meta: { changes: number; last_row_id: number } }>;
    _executeSync: () => any;
}

export interface D1DatabaseEmulator {
    sqlite: NodeSqliteDatabaseSync;
    prepare: (sql: string) => D1PreparedStatementEmulator;
    batch: (stmts: D1PreparedStatementEmulator[]) => Promise<any[]>;
    close: () => void;
}

const D1_MAX_SQL_BYTES = 100_000;
const D1_MAX_BOUND_PARAMS = 100;
const D1_MAX_VALUE_BYTES = 2_000_000;

const utf8ByteLength = (val: string): number => Buffer.byteLength(val, 'utf8');

const validateD1StatementLimits = (sql: string, args: any[]) => {
    if (utf8ByteLength(sql) > D1_MAX_SQL_BYTES) {
        throw new Error(`D1_LIMIT_ERROR: SQL statement exceeds ${D1_MAX_SQL_BYTES} bytes`);
    }
    if (args.length > D1_MAX_BOUND_PARAMS) {
        throw new Error(`D1_LIMIT_ERROR: Too many bound parameters (${args.length} > ${D1_MAX_BOUND_PARAMS})`);
    }
    for (const arg of args) {
        if (typeof arg === 'string' && utf8ByteLength(arg) > D1_MAX_VALUE_BYTES) {
            throw new Error(`D1_LIMIT_ERROR: String value exceeds ${D1_MAX_VALUE_BYTES} bytes`);
        }
        if (arg instanceof Uint8Array && arg.byteLength > D1_MAX_VALUE_BYTES) {
            throw new Error(`D1_LIMIT_ERROR: BLOB value exceeds ${D1_MAX_VALUE_BYTES} bytes`);
        }
    }
};

const normalizeSqlArg = (arg: any) => {
    if (arg === undefined) return null;
    if (typeof arg === 'boolean') return arg ? 1 : 0;
    return arg;
};

export const createSqliteD1Database = (initSchema: boolean = true): D1DatabaseEmulator => {
    if (!DatabaseSync) {
        throw new Error('node:sqlite (Node >= 22.5) tidak tersedia. Tes D1 dilewati.');
    }
    const sqlite = new DatabaseSync(':memory:');
    if (initSchema) {
        sqlite.exec(SYNC_D1_SQL_SCHEMA);
    }

    const makePrepared = (sql: string, boundArgs: any[] = []): D1PreparedStatementEmulator => {
        const executeAllSync = () => {
            const cleanArgs = boundArgs.map(normalizeSqlArg);
            validateD1StatementLimits(sql, cleanArgs);
            const stmt = sqlite.prepare(sql);
            if (/^\s*SELECT\b/i.test(sql)) {
                const rows = stmt.all(...cleanArgs);
                return { results: rows, success: true };
            }
            const info = stmt.run(...cleanArgs);
            return {
                results: [],
                success: true,
                meta: {
                    changes: Number(info.changes),
                    last_row_id: Number(info.lastInsertRowid),
                },
            };
        };

        return {
            bind(...args: any[]) {
                return makePrepared(sql, args);
            },
            async first(col?: string) {
                const cleanArgs = boundArgs.map(normalizeSqlArg);
                validateD1StatementLimits(sql, cleanArgs);
                const row = sqlite.prepare(sql).get(...cleanArgs) as Record<string, any> | undefined;
                if (!row) return null;
                return col ? row[col] ?? null : row;
            },
            async all() {
                const res = executeAllSync();
                return { results: res.results, success: true };
            },
            async run() {
                const cleanArgs = boundArgs.map(normalizeSqlArg);
                validateD1StatementLimits(sql, cleanArgs);
                const info = sqlite.prepare(sql).run(...cleanArgs);
                return {
                    success: true,
                    meta: {
                        changes: Number(info.changes),
                        last_row_id: Number(info.lastInsertRowid),
                    },
                };
            },
            _executeSync: executeAllSync,
        };
    };

    return {
        sqlite,
        prepare(sql: string) {
            return makePrepared(sql, []);
        },
        async batch(stmts: D1PreparedStatementEmulator[]) {
            sqlite.exec('BEGIN IMMEDIATE');
            try {
                const results = stmts.map((s) => s._executeSync());
                sqlite.exec('COMMIT');
                return results;
            } catch (err) {
                try {
                    sqlite.exec('ROLLBACK');
                } catch {
                    // ignore rollback failure
                }
                throw err;
            }
        },
        close() {
            sqlite.close();
        },
    };
};

export interface D1WorkerModule {
    fetch: (request: Request, env: any) => Promise<Response>;
}

export const instantiateD1Worker = (script: string = SYNC_D1_WORKER_SCRIPT): D1WorkerModule => {
    const transformed = script.replace(/\bexport\s+default\s+/, 'return ');
    const factory = new Function(transformed);
    return factory() as D1WorkerModule;
};

export const createD1WorkerFetch = (worker: D1WorkerModule, env: any): typeof fetch => {
    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        return worker.fetch(req, env);
    }) as typeof fetch;
};
