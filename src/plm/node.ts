// Node helpers: open a local PLM database file with the schema applied. Node only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { nodeSqliteDriver } from "../../knowledge/drivers/node-sqlite";
import { PlmStore, type PlmOptions } from "./store";

export const PLM_SCHEMA_PATH = fileURLToPath(new URL("../../knowledge/plm.sql", import.meta.url));

export function plmSchemaSql(): string {
  return readFileSync(PLM_SCHEMA_PATH, "utf8");
}

/** Open a PLM store on a SQLite file (":memory:" for tests) and create its tables. */
export async function openLocalPlm(path = ":memory:", opts: PlmOptions = {}): Promise<PlmStore> {
  const store = new PlmStore(nodeSqliteDriver(path), opts);
  await store.init(plmSchemaSql());
  return store;
}
