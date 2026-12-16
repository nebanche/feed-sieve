const DATABASE_NAME = "feed-sieve";
const STORE_NAME = "posts";
const MAX_ENTRIES = 5000;

let databasePromise;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase() {
  if (!databasePromise) {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE_NAME, { autoIncrement: true });
      store.createIndex("id", "id", { unique: true });
      store.createIndex("hide", "hide");
    };
    databasePromise = requestResult(request).then(database => {
      database.onversionchange = () => {
        database.close();
        databasePromise = undefined;
      };
      database.onclose = () => {
        databasePromise = undefined;
      };
      return database;
    }, error => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

async function transact(mode, operate) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, mode);
  const complete = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new Error("Archive transaction aborted"));
  });
  try {
    const operation = Promise.resolve().then(() => operate(transaction.objectStore(STORE_NAME)));
    const [value] = await Promise.all([operation, complete]);
    return value;
  } catch (error) {
    try {
      transaction.abort();
    } catch (abortError) {
      if (abortError.name !== "InvalidStateError") throw abortError;
    }
    throw error;
  }
}

export async function record(entry) {
  await transact("readwrite", async store => {
    const previousKey = await requestResult(store.index("id").getKey(entry.id));
    if (previousKey !== undefined) await requestResult(store.delete(previousKey));
    // IndexedDB index keys cannot be booleans.
    await requestResult(store.add({ ...entry, hide: Number(entry.hide) }));

    const excess = await requestResult(store.count()) - MAX_ENTRIES;
    if (excess > 0) {
      const oldestKeys = await requestResult(store.getAllKeys(null, excess));
      await requestResult(store.delete(IDBKeyRange.upperBound(oldestKeys.at(-1))));
    }
  });
}

export function list({ filter = "all", query = "", limit = 50, before } = {}) {
  const term = query.trim().toLowerCase();
  const pageSize = Math.min(MAX_ENTRIES, Math.max(1, Math.trunc(limit) || 1));
  const range = before == null ? null : IDBKeyRange.upperBound(before, true);

  return transact("readonly", store => new Promise((resolve, reject) => {
    const items = [];
    let lastKey;
    const request = store.openCursor(range, "prev");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve({ items, next: null });
        return;
      }

      const entry = cursor.value;
      entry.hide = Boolean(entry.hide);
      const matchesFilter = (filter !== "hidden" || entry.hide) && (filter !== "kept" || !entry.hide);
      const matchesQuery = !term || entry.text.toLowerCase().includes(term) || `@${entry.handle.toLowerCase()}`.includes(term);
      if (matchesFilter && matchesQuery) {
        if (items.length === pageSize) {
          resolve({ items, next: lastKey });
          return;
        }
        items.push(entry);
        lastKey = cursor.primaryKey;
      }
      cursor.continue();
    };
  }));
}

export function stats() {
  return transact("readonly", async store => {
    const [total, hidden] = await Promise.all([
      requestResult(store.count()),
      requestResult(store.index("hide").count(1)),
    ]);
    return { total, hidden };
  });
}

export async function remove(id) {
  await transact("readwrite", async store => {
    const key = await requestResult(store.index("id").getKey(id));
    if (key !== undefined) await requestResult(store.delete(key));
  });
}

export async function clear() {
  await transact("readwrite", store => requestResult(store.clear()));
}
