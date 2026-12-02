/**
 * Private on-device binary storage for Medical Reports (IndexedDB).
 * Never creates public unauthenticated URLs; falls back cleanly to an isolated
 * in-memory Map when IndexedDB is unavailable (e.g., restricted test runners).
 */

const DB_NAME = 'medivault_private_files_v1';
const STORE_NAME = 'report_files';

export interface StoredPrivateBlob {
  id: string; // `${ownerUserId}:${profileId}:${reportId}`
  ownerUserId: string;
  profileId: string;
  reportId: string;
  mimeType: string;
  fileName: string;
  blob: Blob;
  updatedAt: string;
}

const memoryFallbackStore = new Map<string, StoredPrivateBlob>();

export function buildPrivateBlobKey(
  ownerUserId: string,
  profileId: string,
  reportId: string
): string {
  return `${ownerUserId}:${profileId}:${reportId}`;
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('byProfile', ['ownerUserId', 'profileId'], { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

export async function savePrivateReportBlob(record: StoredPrivateBlob): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallbackStore.set(record.id, record);
    return;
  }

  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store private report file'));
    });
  } finally {
    db.close();
  }
}

export async function getPrivateReportBlob(
  ownerUserId: string,
  profileId: string,
  reportId: string
): Promise<StoredPrivateBlob | null> {
  const key = buildPrivateBlobKey(ownerUserId, profileId, reportId);

  if (!hasIndexedDb()) {
    const item = memoryFallbackStore.get(key) ?? null;
    if (!item || item.ownerUserId !== ownerUserId || item.profileId !== profileId) {
      return null;
    }
    return item;
  }

  const db = await openDatabase();
  try {
    const result = await new Promise<StoredPrivateBlob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as StoredPrivateBlob | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read private report file'));
    });
    if (!result || result.ownerUserId !== ownerUserId || result.profileId !== profileId) {
      return null;
    }
    return result;
  } finally {
    db.close();
  }
}

export async function deletePrivateReportBlob(
  ownerUserId: string,
  profileId: string,
  reportId: string
): Promise<void> {
  const key = buildPrivateBlobKey(ownerUserId, profileId, reportId);

  if (!hasIndexedDb()) {
    memoryFallbackStore.delete(key);
    return;
  }

  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete private report file'));
    });
  } finally {
    db.close();
  }
}

export async function deletePrivateBlobsForProfile(
  ownerUserId: string,
  profileId: string
): Promise<void> {
  if (!hasIndexedDb()) {
    for (const [key, item] of memoryFallbackStore.entries()) {
      if (item.ownerUserId === ownerUserId && item.profileId === profileId) {
        memoryFallbackStore.delete(key);
      }
    }
    return;
  }

  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('byProfile');
      const req = index.openCursor(IDBKeyRange.only([ownerUserId, profileId]));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to wipe profile report files'));
    });
  } finally {
    db.close();
  }
}

export async function clearAllPrivateReportBlobs(): Promise<void> {
  memoryFallbackStore.clear();
  if (!hasIndexedDb()) {
    return;
  }

  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear private report storage'));
    });
  } finally {
    db.close();
  }
}
