const DATABASE_NAME = "shortly-offline";
const DATABASE_VERSION = 1;

export const OFFLINE_DATA_CHANGED = "shortly:offline-data-changed";
export const LINKS_UPDATED = "shortly:links-updated";
export const SYNC_REQUESTED = "shortly:sync-requested";

let databasePromise;
const syncLocks = new Map();

function openDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("This browser does not support IndexedDB, so offline saving is unavailable."));
  }

  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("pending")) {
          database.createObjectStore("pending", { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains("linkCache")) {
          database.createObjectStore("linkCache", { keyPath: "scopeKey" });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open offline storage."));
      request.onblocked = () => reject(new Error("Offline storage is busy in another tab. Close older Shortly tabs and try again."));
    }).catch(error => {
      databasePromise = null;
      throw error;
    });
  }

  return databasePromise;
}

async function runTransaction(storeName, mode, action) {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;

    try {
      const request = action(store);
      if (request) {
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => reject(request.error || new Error("Offline storage request failed."));
      }
    } catch (error) {
      reject(error);
      return;
    }

    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error("Offline storage transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Offline storage transaction was aborted."));
  });
}

function notify(eventName = OFFLINE_DATA_CHANGED, detail = undefined) {
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}

export function offlineScopeKey(user) {
  if (user?.id) return `user:${user.id}`;

  let ownerId = localStorage.getItem("shortly-owner-id");
  if (!ownerId) {
    ownerId = crypto.randomUUID();
    localStorage.setItem("shortly-owner-id", ownerId);
  }
  return `browser:${ownerId}`;
}

export function isNetworkError(error) {
  if (error?.status) return false;
  return navigator.onLine === false ||
    error?.code === "ERR_NETWORK" ||
    error?.name === "TypeError" ||
    error?.name === "NetworkError";
}

export async function savePendingRequest(record) {
  const pending = {
    ...record,
    status: "pending",
    lastError: "",
    createdAt: new Date().toISOString()
  };
  await runTransaction("pending", "readwrite", store => store.put(pending));
  notify();
  return pending;
}

export async function listPendingRequests(scopeKey) {
  const records = await runTransaction("pending", "readonly", store => store.getAll());
  return (records || [])
    .filter(record => record.scopeKey === scopeKey)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function updatePendingRequest(id, changes) {
  const database = await openDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction("pending", "readwrite");
    const store = transaction.objectStore("pending");
    const getRequest = store.get(id);

    getRequest.onsuccess = () => {
      if (getRequest.result) store.put({ ...getRequest.result, ...changes });
    };
    getRequest.onerror = () => reject(getRequest.error);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Could not update the pending request."));
    transaction.onabort = () => reject(transaction.error || new Error("Could not update the pending request."));
  });
  notify();
}

export async function deletePendingRequest(id) {
  await runTransaction("pending", "readwrite", store => store.delete(id));
  notify();
}

export async function saveCachedLinks(scopeKey, links) {
  await runTransaction("linkCache", "readwrite", store => store.put({
    scopeKey,
    links,
    savedAt: new Date().toISOString()
  }));
}

export async function getCachedLinks(scopeKey) {
  const record = await runTransaction("linkCache", "readonly", store => store.get(scopeKey));
  return record?.links || [];
}

export async function movePendingScope(fromScopeKey, toScopeKey) {
  if (!fromScopeKey || !toScopeKey || fromScopeKey === toScopeKey) return;
  const records = await listPendingRequests(fromScopeKey);
  if (!records.length) return;

  const database = await openDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction("pending", "readwrite");
    const store = transaction.objectStore("pending");
    for (const record of records) {
      store.put({ ...record, scopeKey: toScopeKey, status: "pending", lastError: "" });
    }
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Could not move pending requests to the account."));
    transaction.onabort = () => reject(transaction.error || new Error("Could not move pending requests to the account."));
  });
  notify();
}

export async function syncPendingRequests(scopeKey, createLink) {
  if (!navigator.onLine) return { synced: 0, pending: 0 };
  if (syncLocks.has(scopeKey)) return syncLocks.get(scopeKey);

  const syncPromise = (async () => {
    let synced = 0;
    const syncedLinks = [];
    const records = await listPendingRequests(scopeKey);

    for (const record of records) {
      if (!navigator.onLine) break;
      if (record.status === "needs-attention") continue;

      await updatePendingRequest(record.id, { status: "syncing", lastError: "" });

      try {
        const link = await createLink({
          longUrl: record.longUrl,
          customAlias: record.customAlias || undefined,
          expiresAt: record.expiresAt || null
        });
        await deletePendingRequest(record.id);
        syncedLinks.push({ pendingId: record.id, ...link });
        synced += 1;
      } catch (error) {
        const needsAttention = [400, 409, 422].includes(error.status);
        await updatePendingRequest(record.id, {
          status: needsAttention ? "needs-attention" : "pending",
          lastError: error.message || "Synchronization failed."
        });

        // A network or rate-limit failure should pause the queue; don't hammer the API.
        if (isNetworkError(error) || [401, 403, 429].includes(error.status) || !error.status || error.status >= 500) break;
      }
    }

    if (synced > 0) notify(LINKS_UPDATED, { links: syncedLinks });
    const remaining = await listPendingRequests(scopeKey);
    return { synced, pending: remaining.length };
  })();

  syncLocks.set(scopeKey, syncPromise);
  try {
    return await syncPromise;
  } finally {
    syncLocks.delete(scopeKey);
  }
}

export function requestPendingSync() {
  notify(SYNC_REQUESTED);
}
