/**
 * The order book heatmap's recording, kept in this browser's own database
 * (IndexedDB) so a reload or a chart opened again picks up where it left off:
 * a minute of columns a record, keyed by market and its first column, and
 * nothing older than the heatmap shows. Where the browser keeps no database —
 * a private window may not — nothing is kept and nothing breaks.
 */

/** Columns a record: a minute of them. */
export const CHUNK = 20;

export interface Chunk {
  market: string;
  /** Its first column, of all time: `floor(time / SAMPLE_MS)`, a multiple of CHUNK. */
  k: number;
  /** The rows' height in price the columns were sampled at. */
  step: number;
  base: Int32Array;
  mid: Float64Array;
  has: Uint8Array;
  data: Float32Array;
}

let opened: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open('tradoor-heatmap', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('chunks', { keyPath: ['market', 'k'] }).createIndex('k', 'k');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return opened;
}

const done = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));

/** A market's records from column `from` on, oldest first. */
export async function loadChunks(market: string, from: number): Promise<Chunk[]> {
  const db = await open();
  if (!db) return [];
  try {
    return (await done(db.transaction('chunks').objectStore('chunks').getAll(IDBKeyRange.bound([market, from - CHUNK], [market, Number.MAX_SAFE_INTEGER])))) as Chunk[];
  } catch {
    return [];
  }
}

export async function saveChunk(chunk: Chunk): Promise<void> {
  const db = await open();
  try {
    await done(db!.transaction('chunks', 'readwrite').objectStore('chunks').put(chunk));
  } catch {
    // Full, or no database: the heatmap still shows what this page recorded.
  }
}

/** Every market's records before column `before`, gone. */
export async function prune(before: number): Promise<void> {
  const db = await open();
  try {
    const store = db!.transaction('chunks', 'readwrite').objectStore('chunks');
    const req = store.index('k').openCursor(IDBKeyRange.upperBound(before - CHUNK));
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve();
        cursor.delete();
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Nothing kept, nothing to prune.
  }
}
