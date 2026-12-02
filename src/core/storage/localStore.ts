import { clearAllPrivateReportBlobs } from '../../modules/reports/reportStorage';

/**
 * Local-First persistence layer for MediVault.
 * All health records are partitioned by (ownerUserId, profileId) so family
 * member data never mixes across profiles or accounts.
 */

export const STORAGE_KEYS = {
  users: 'medivault.users.v1',
  session: 'medivault.session.v1',
  onboardingCompleted: 'medivault.onboardingCompleted.v1',
  profiles: 'medivault.profiles.v1',
  activeProfileByUser: 'medivault.activeProfileByUser.v1',
  scopedRecordsPrefix: 'medivault.records.v1.',
  // Preserved user display preferences (handled by ThemeProvider & I18nProvider)
  themeMode: 'medivault.themeMode',
  language: 'medivault.language',
} as const;

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson<T>(key: string, value: T): void {
  window.localStorage.setItem(key, JSON.stringify(value));
}

export function removeKey(key: string): void {
  window.localStorage.removeItem(key);
}

/**
 * Clears all local account, session, family profile, and health record data.
 * Preserves UI theme and language preferences so the app remains readable.
 */
export function clearAllAccountAndHealthData(): void {
  const keysToRemove: string[] = [
    STORAGE_KEYS.users,
    STORAGE_KEYS.session,
    STORAGE_KEYS.onboardingCompleted,
    STORAGE_KEYS.profiles,
    STORAGE_KEYS.activeProfileByUser,
    'medivault.reminderPrefs.v1',
    'medivault.discoveryCache.v1',
    'medivault.geocodeCache.v1',
    'medivault.correctionReports.v1',
    'medivault.correctionStatus.v1',
    'medivault.registeredProviders.v1',
    'medivault.doctorsDb.v1',
    'medivault.adminsDb.v1',
    'medivault.adminAuditLog.v1',
  ];

  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key && key.startsWith(STORAGE_KEYS.scopedRecordsPrefix)) {
      keysToRemove.push(key);
    }
  }

  for (const key of keysToRemove) {
    window.localStorage.removeItem(key);
  }
  void clearAllPrivateReportBlobs();
}

export interface ProfileScopedEntity {
  id: string;
  ownerUserId: string;
  profileId: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Strict profile-isolated repository factory for Stage 4–6 modules
 * (medicines, reminders, medical reports).
 */
export function createProfileScopedStore<T extends ProfileScopedEntity>(namespace: string) {
  const storageKey = `${STORAGE_KEYS.scopedRecordsPrefix}${namespace}`;

  function readAllUnsafe(): T[] {
    return readJson<T[]>(storageKey, []);
  }

  return {
    listForProfile(ownerUserId: string, profileId: string): T[] {
      return readAllUnsafe().filter(
        (item) => item.ownerUserId === ownerUserId && item.profileId === profileId
      );
    },

    saveForProfile(ownerUserId: string, profileId: string, record: T): T {
      if (record.ownerUserId !== ownerUserId || record.profileId !== profileId) {
        throw new Error('Profile isolation violation: record ownership mismatch');
      }
      const all = readAllUnsafe();
      const index = all.findIndex((item) => item.id === record.id);
      if (index >= 0) {
        if (all[index].ownerUserId !== ownerUserId || all[index].profileId !== profileId) {
          throw new Error('Profile isolation violation: cannot overwrite another profile record');
        }
        all[index] = record;
      } else {
        all.push(record);
      }
      writeJson(storageKey, all);
      return record;
    },

    deleteForProfile(ownerUserId: string, profileId: string, recordId: string): boolean {
      const all = readAllUnsafe();
      const next = all.filter(
        (item) =>
          !(
            item.id === recordId &&
            item.ownerUserId === ownerUserId &&
            item.profileId === profileId
          )
      );
      if (next.length === all.length) return false;
      writeJson(storageKey, next);
      return true;
    },

    deleteAllForProfile(ownerUserId: string, profileId: string): number {
      const all = readAllUnsafe();
      const next = all.filter(
        (item) => !(item.ownerUserId === ownerUserId && item.profileId === profileId)
      );
      const removedCount = all.length - next.length;
      if (removedCount > 0) {
        writeJson(storageKey, next);
      }
      return removedCount;
    },
  };
}
