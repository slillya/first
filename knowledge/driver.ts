// SQL driver interface: one async API over local SQLite (node:sqlite) and Cloudflare D1.
// Pure types: safe to import anywhere. The node:sqlite driver lives in ./drivers/node-sqlite.ts
// so the browser bundle never pulls in Node-only code.

export type SqlValue = string | number | null | Uint8Array;

export interface RunResult {
  changes: number;
  lastRowId: number | null;
}

export interface SqlDriver {
  /** Execute one or more statements with no parameters (schema scripts). */
  exec(sql: string): Promise<void>;
  /** Execute one statement with positional (?) parameters. */
  run(sql: string, params?: SqlValue[]): Promise<RunResult>;
  /** Query rows with positional (?) parameters. */
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  close(): Promise<void>;
}

// Minimal structural types for a Cloudflare D1 binding, so no Workers types are needed here.
export interface D1PreparedLike {
  bind(...values: unknown[]): D1PreparedLike;
  run(): Promise<{ meta?: { changes?: number; last_row_id?: number } }>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
}
export interface D1Like {
  prepare(sql: string): D1PreparedLike;
  exec(sql: string): Promise<unknown>;
}

/** Driver over a Cloudflare D1 binding (env.DB in a Worker). */
export function d1Driver(db: D1Like): SqlDriver {
  const bind = (sql: string, params: SqlValue[] = []) => (params.length ? db.prepare(sql).bind(...params) : db.prepare(sql));
  return {
    async exec(sql) {
      // D1's exec takes one statement per line; run statements one at a time instead.
      for (const stmt of splitStatements(sql)) await db.prepare(stmt).run();
    },
    async run(sql, params) {
      const r = await bind(sql, params).run();
      return { changes: r.meta?.changes ?? 0, lastRowId: r.meta?.last_row_id ?? null };
    },
    async all<T>(sql: string, params?: SqlValue[]) {
      const r = await bind(sql, params).all<T>();
      return r.results ?? [];
    },
    async close() {},
  };
}

/** Split a schema script into statements (no semicolons inside string literals in our schema). */
export function splitStatements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}
