/**
 * Persistent IndexedDB auth mirror for Medix so hashed credentials
 * (passwordHash + salt only, never plaintext) and remembered sessions survive
 * localStorage eviction/quota limits cleanly.
 */

import type { AuthSession, StoredUserRecord } from './authService';

const AUTH_DB_NAME = 'medix_auth_db_v1';
const AUTH_DB_VERSION = 1;
const AUTH_STORE = 'auth_state';
const SNAPSHOT_KEY = 'snapshot';

export interface PersistentAuthSnapshot {
  users: StoredUserRecord[];
  session: AuthSession | null;
  onboardingCompleted: boolean;
  updatedAt: string;
}

function openAuthDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('INDEXEDDB_UNAVAILABLE'));
      return;
    }
    const req = indexedDB.open(AUTH_DB_NAME, AUTH_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AUTH_STORE)) {
        db.createObjectStore(AUTH_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('AUTH_DB_OPEN_FAILED'));
  });
}

export async function saveAuthSnapshotToDb(snapshot: PersistentAuthSnapshot): Promise<void> {
  try {
    const safeSession =
      snapshot.session && snapshot.session.role !== 'admin' ? snapshot.session : null;
    const sanitizedUsers = snapshot.users.map((u) => ({
      ...u,
      passwordHash: u.passwordHash,
      salt: u.salt,
    }));
    const db = await openAuthDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE, 'readwrite');
      tx.objectStore(AUTH_STORE).put(
        {
          users: sanitizedUsers,
          session: safeSession,
          onboardingCompleted: snapshot.onboardingCompleted,
          updatedAt: snapshot.updatedAt,
        } satisfies PersistentAuthSnapshot,
        SNAPSHOT_KEY
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('AUTH_DB_WRITE_FAILED'));
    });
    db.close();
  } catch {
    // Graceful no-op in environments without IndexedDB (e.g. default jsdom)
  }
}

export async function loadAuthSnapshotFromDb(): Promise<PersistentAuthSnapshot | null> {
  try {
    const db = await openAuthDb();
    const record = await new Promise<PersistentAuthSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE, 'readonly');
      const req = tx.objectStore(AUTH_STORE).get(SNAPSHOT_KEY);
      req.onsuccess = () => resolve((req.result as PersistentAuthSnapshot | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('AUTH_DB_READ_FAILED'));
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function clearAuthSnapshotDb(): Promise<void> {
  try {
    const db = await openAuthDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUTH_STORE, 'readwrite');
      tx.objectStore(AUTH_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('AUTH_DB_CLEAR_FAILED'));
    });
    db.close();
  } catch {
    // No-op when IndexedDB is unavailable
  }
}
