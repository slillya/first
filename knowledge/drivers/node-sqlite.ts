// Local SQLite driver on Node's built-in node:sqlite. Node only.
import { DatabaseSync } from "node:sqlite";
import type { SqlDriver, SqlValue } from "../driver";

/** Open (or create) a SQLite file; ":memory:" for an in-memory database. */
export function nodeSqliteDriver(path = ":memory:"): SqlDriver {
  const db = new DatabaseSync(path);
  return {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, params: SqlValue[] = []) {
      const r = db.prepare(sql).run(...params);
      return { changes: Number(r.changes), lastRowId: r.lastInsertRowid == null ? null : Number(r.lastInsertRowid) };
    },
    async all<T>(sql: string, params: SqlValue[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async close() {
      db.close();
    },
  };
}
