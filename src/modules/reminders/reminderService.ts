import { generateId } from '../../core/security/passwordCrypto';
import {
  createProfileScopedStore,
  ProfileScopedEntity,
  readJson,
  writeJson,
} from '../../core/storage/localStore';
import type { MedicineRecord } from '../cabinet/medicineService';

export const DEFAULT_REMINDER_LEAD_DAYS = [30, 7, 1, 0] as const;
export const AVAILABLE_LEAD_DAY_OPTIONS = [30, 14, 7, 3, 1, 0] as const;

const REMINDER_PREFS_KEY = 'medivault.reminderPrefs.v1';

export type ReminderStatus = 'pending' | 'due' | 'read' | 'cancelled';

export type ExpiryClassification =
  | 'active'
  | 'expiring_soon'
  | 'expired'
  | 'finished'
  | 'disposed';

export interface ReminderRecord extends ProfileScopedEntity {
  sourceType: 'medicine_expiry';
  sourceId: string;
  medicineName: string;
  expiryDate: string; // YYYY-MM-DD
  triggerDate: string; // YYYY-MM-DD
  leadDays: number;
  status: ReminderStatus;
  notifiedAt?: string;
}

export type NotificationMode = 'enabled' | 'disabled' | 'silent';

export interface ReminderPreferences {
  leadDays: number[];
  includeMedicineNameInCalendar: boolean;
  notificationMode: NotificationMode;
  appointmentRemindersEnabled: boolean;
  appointmentLeadMinutes: number;
}

const reminderStore = createProfileScopedStore<ReminderRecord>('reminders');

export function getLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function diffDaysIso(targetIso: string, baseIso: string): number {
  const [ty, tm, td] = targetIso.split('-').map(Number);
  const [by, bm, bd] = baseIso.split('-').map(Number);
  const targetMs = Date.UTC(ty, tm - 1, td);
  const baseMs = Date.UTC(by, bm - 1, bd);
  return Math.round((targetMs - baseMs) / 86_400_000);
}

export function classifyMedicineExpiry(
  medicine: Pick<MedicineRecord, 'status' | 'expiryDate'>,
  todayIso: string = getLocalIsoDate(),
  expiringSoonDays = 30
): ExpiryClassification {
  if (medicine.status === 'finished') return 'finished';
  if (medicine.status === 'disposed') return 'disposed';

  const daysLeft = diffDaysIso(medicine.expiryDate, todayIso);
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= expiringSoonDays) return 'expiring_soon';
  return 'active';
}

export function getReminderPreferences(): ReminderPreferences {
  const saved = readJson<Partial<ReminderPreferences>>(REMINDER_PREFS_KEY, {});
  const validDays = Array.isArray(saved.leadDays)
    ? saved.leadDays.filter((d) => typeof d === 'number' && d >= 0 && d <= 365)
    : [...DEFAULT_REMINDER_LEAD_DAYS];

  const mode: NotificationMode =
    saved.notificationMode === 'disabled' || saved.notificationMode === 'silent'
      ? saved.notificationMode
      : 'enabled';

  return {
    leadDays:
      validDays.length > 0
        ? [...new Set(validDays)].sort((a, b) => b - a)
        : [...DEFAULT_REMINDER_LEAD_DAYS],
    includeMedicineNameInCalendar: Boolean(saved.includeMedicineNameInCalendar),
    notificationMode: mode,
    appointmentRemindersEnabled:
      saved.appointmentRemindersEnabled !== undefined
        ? Boolean(saved.appointmentRemindersEnabled)
        : true,
    appointmentLeadMinutes:
      typeof saved.appointmentLeadMinutes === 'number' &&
      saved.appointmentLeadMinutes >= 0 &&
      saved.appointmentLeadMinutes <= 1440
        ? saved.appointmentLeadMinutes
        : 60,
  };
}

export function saveReminderPreferences(
  prefs: Partial<ReminderPreferences> & Pick<ReminderPreferences, 'leadDays' | 'includeMedicineNameInCalendar'>
): ReminderPreferences {
  const current = getReminderPreferences();
  const mode: NotificationMode =
    prefs.notificationMode === 'disabled' ||
    prefs.notificationMode === 'silent' ||
    prefs.notificationMode === 'enabled'
      ? prefs.notificationMode
      : current.notificationMode;

  const normalized: ReminderPreferences = {
    leadDays: [...new Set(prefs.leadDays.filter((d) => d >= 0 && d <= 365))].sort((a, b) => b - a),
    includeMedicineNameInCalendar: Boolean(prefs.includeMedicineNameInCalendar),
    notificationMode: mode,
    appointmentRemindersEnabled:
      prefs.appointmentRemindersEnabled ?? current.appointmentRemindersEnabled,
    appointmentLeadMinutes:
      prefs.appointmentLeadMinutes ?? current.appointmentLeadMinutes,
  };
  writeJson(REMINDER_PREFS_KEY, normalized);
  return normalized;
}

export function listRemindersForProfile(
  ownerUserId: string,
  profileId: string
): ReminderRecord[] {
  return reminderStore
    .listForProfile(ownerUserId, profileId)
    .sort((a, b) => a.triggerDate.localeCompare(b.triggerDate));
}

/**
 * Reconciles reminders for a single medicine:
 * - Cancels/removes pending reminders when medicine is finished/disposed
 * - Reschedules cleanly when expiry date or lead-day preferences change
 * - Preserves already-read status for unchanged (triggerDate, leadDays) alerts
 */
export function syncRemindersForMedicine(
  medicine: MedicineRecord,
  leadDays: number[] = getReminderPreferences().leadDays,
  todayIso: string = getLocalIsoDate()
): void {
  const existing = reminderStore
    .listForProfile(medicine.ownerUserId, medicine.profileId)
    .filter((r) => r.sourceId === medicine.id);

  if (medicine.status !== 'active') {
    for (const rem of existing) {
      reminderStore.deleteForProfile(medicine.ownerUserId, medicine.profileId, rem.id);
    }
    return;
  }

  const desiredByKey = new Map<string, { triggerDate: string; leadDays: number }>();
  for (const days of leadDays) {
    const triggerDate = addDaysIso(medicine.expiryDate, -days);
    desiredByKey.set(`${days}:${triggerDate}`, { triggerDate, leadDays: days });
  }

  // Delete stale reminders whose leadDays or triggerDate no longer match
  for (const rem of existing) {
    const key = `${rem.leadDays}:${rem.triggerDate}`;
    if (!desiredByKey.has(key)) {
      reminderStore.deleteForProfile(medicine.ownerUserId, medicine.profileId, rem.id);
    }
  }

  const now = new Date().toISOString();
  for (const [key, spec] of desiredByKey.entries()) {
    const match = existing.find((r) => `${r.leadDays}:${r.triggerDate}` === key);
    const isDueNow = spec.triggerDate <= todayIso;

    if (match) {
      const nextStatus: ReminderStatus =
        match.status === 'read'
          ? 'read'
          : isDueNow
            ? 'due'
            : 'pending';
      if (
        match.medicineName !== medicine.name ||
        match.expiryDate !== medicine.expiryDate ||
        match.status !== nextStatus
      ) {
        reminderStore.saveForProfile(medicine.ownerUserId, medicine.profileId, {
          ...match,
          medicineName: medicine.name,
          expiryDate: medicine.expiryDate,
          status: nextStatus,
          updatedAt: now,
        });
      }
    } else {
      reminderStore.saveForProfile(medicine.ownerUserId, medicine.profileId, {
        id: generateId(),
        ownerUserId: medicine.ownerUserId,
        profileId: medicine.profileId,
        sourceType: 'medicine_expiry',
        sourceId: medicine.id,
        medicineName: medicine.name,
        expiryDate: medicine.expiryDate,
        triggerDate: spec.triggerDate,
        leadDays: spec.leadDays,
        status: isDueNow ? 'due' : 'pending',
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}

export function syncAllRemindersForMedicines(
  ownerUserId: string,
  profileId: string,
  medicines: MedicineRecord[],
  leadDays: number[] = getReminderPreferences().leadDays,
  todayIso: string = getLocalIsoDate()
): ReminderRecord[] {
  for (const med of medicines) {
    syncRemindersForMedicine(med, leadDays, todayIso);
  }
  return evaluateDueReminders(ownerUserId, profileId, todayIso);
}

export function removeRemindersForMedicine(
  ownerUserId: string,
  profileId: string,
  medicineId: string
): void {
  const existing = reminderStore
    .listForProfile(ownerUserId, profileId)
    .filter((r) => r.sourceId === medicineId);
  for (const rem of existing) {
    reminderStore.deleteForProfile(ownerUserId, profileId, rem.id);
  }
}

export function deleteAllRemindersForProfile(
  ownerUserId: string,
  profileId: string
): number {
  return reminderStore.deleteAllForProfile(ownerUserId, profileId);
}

/**
 * Transitions pending reminders whose triggerDate <= todayIso to 'due'.
 * Guarantees offline catch-up if the app was closed on the reminder date.
 */
export function evaluateDueReminders(
  ownerUserId: string,
  profileId: string,
  todayIso: string = getLocalIsoDate()
): ReminderRecord[] {
  const reminders = reminderStore.listForProfile(ownerUserId, profileId);
  const now = new Date().toISOString();

  for (const rem of reminders) {
    if (rem.status === 'pending' && rem.triggerDate <= todayIso) {
      reminderStore.saveForProfile(ownerUserId, profileId, {
        ...rem,
        status: 'due',
        updatedAt: now,
      });
    }
  }

  return listRemindersForProfile(ownerUserId, profileId);
}

export function markReminderAsRead(
  ownerUserId: string,
  profileId: string,
  reminderId: string
): void {
  const match = reminderStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === reminderId);
  if (!match) return;

  reminderStore.saveForProfile(ownerUserId, profileId, {
    ...match,
    status: 'read',
    updatedAt: new Date().toISOString(),
  });
}

export function markAllDueRemindersRead(ownerUserId: string, profileId: string): void {
  const all = reminderStore.listForProfile(ownerUserId, profileId);
  const now = new Date().toISOString();
  for (const rem of all) {
    if (rem.status === 'due') {
      reminderStore.saveForProfile(ownerUserId, profileId, {
        ...rem,
        status: 'read',
        updatedAt: now,
      });
    }
  }
}

export function countUnreadAlerts(ownerUserId: string, profileId: string): number {
  return reminderStore
    .listForProfile(ownerUserId, profileId)
    .filter((r) => r.status === 'due').length;
}

export type BrowserNotificationSupport = 'granted' | 'denied' | 'default' | 'unsupported';

export function getBrowserNotificationPermission(): BrowserNotificationSupport {
  if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationSupport> {
  if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    return await window.Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

/**
 * Dispatches OS/browser notifications only when permission is explicitly granted,
 * marking each reminder with notifiedAt so alerts never repeat on reload.
 */
export function dispatchBrowserNotificationsIfPermitted(
  ownerUserId: string,
  profileId: string,
  formatTitle: (rem: ReminderRecord) => string,
  formatBody: (rem: ReminderRecord) => string
): number {
  const prefs = getReminderPreferences();
  if (prefs.notificationMode === 'disabled') {
    return 0;
  }
  if (getBrowserNotificationPermission() !== 'granted') {
    return 0;
  }

  const reminders = reminderStore.listForProfile(ownerUserId, profileId);
  let sentCount = 0;
  const now = new Date().toISOString();

  for (const rem of reminders) {
    if (rem.status === 'due' && !rem.notifiedAt) {
      try {
        new window.Notification(formatTitle(rem), {
          body: formatBody(rem),
          tag: `medivault-rem-${rem.id}`,
          silent: prefs.notificationMode === 'silent',
        });
        reminderStore.saveForProfile(ownerUserId, profileId, {
          ...rem,
          notifiedAt: now,
          updatedAt: now,
        });
        sentCount += 1;
      } catch {
        // Gracefully ignore notification API construction failures (e.g. restricted mobile WebViews)
      }
    }
  }

  return sentCount;
}
