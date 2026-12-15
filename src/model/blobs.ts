// Imported file bytes are too large for localStorage, so they live in IndexedDB,
// keyed by the id the document stores. Falls back to memory when IndexedDB is
// unavailable (private mode, tests, the artifact build); then files last until reload.
const DB = "napkin-blobs";
const STORE = "blobs";

const memory = new Map<string, Uint8Array>();
let db: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  db ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return db;
}

function run<T>(base: IDBDatabase, mode: IDBTransactionMode, make: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = base.transaction(STORE, mode);
    const req = make(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("storage failed"));
  });
}

export async function putBlob(id: string, bytes: Uint8Array): Promise<void> {
  const base = await open();
  if (base) {
    try {
      await run(base, "readwrite", (s) => s.put(bytes, id));
      return;
    } catch {
      // Quota or a broken database: fall through to memory so this session still works.
    }
  }
  memory.set(id, bytes);
}

export async function getBlob(id: string): Promise<Uint8Array | null> {
  const hit = memory.get(id);
  if (hit) return hit;
  const base = await open();
  if (!base) return null;
  try {
    const got = (await run(base, "readonly", (s) => s.get(id))) as Uint8Array | undefined;
    return got ? new Uint8Array(got) : null;
  } catch {
    return null;
  }
}

export async function deleteBlob(id: string): Promise<void> {
  memory.delete(id);
  const base = await open();
  if (!base) return;
  try {
    await run(base, "readwrite", (s) => s.delete(id));
  } catch {
    // Nothing useful to do; an orphaned blob only wastes space.
  }
}
