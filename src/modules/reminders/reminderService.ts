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

export type DailyIntakeSlot = 'morning' | 'afternoon' | 'night' | 'custom';

export const DEFAULT_SLOT_TIMES: Record<DailyIntakeSlot, string> = {
  morning: '08:00',
  afternoon: '13:00',
  night: '21:00',
  custom: '16:00',
};

export interface DailyMedicationScheduleRecord extends ProfileScopedEntity {
  medicineId?: string;
  medicineName: string;
  dosage?: string;
  customLabel?: string;
  slots: DailyIntakeSlot[];
  slotTimes: Record<DailyIntakeSlot, string>;
  active: boolean;
  lastTriggeredKeyBySlot?: Partial<Record<DailyIntakeSlot, string>>; // YYYY-MM-DD per slot so alarms fire once per day per slot
}

const dailyScheduleStore =
  createProfileScopedStore<DailyMedicationScheduleRecord>('daily_schedules');

export function listDailyMedicationSchedules(
  ownerUserId: string,
  profileId: string
): DailyMedicationScheduleRecord[] {
  return dailyScheduleStore
    .listForProfile(ownerUserId, profileId)
    .sort((a, b) => a.medicineName.localeCompare(b.medicineName));
}

export function saveDailyMedicationSchedule(
  ownerUserId: string,
  profileId: string,
  input: {
    id?: string;
    medicineId?: string;
    medicineName: string;
    dosage?: string;
    customLabel?: string;
    slots: DailyIntakeSlot[];
    slotTimes?: Partial<Record<DailyIntakeSlot, string>>;
    active?: boolean;
  }
): DailyMedicationScheduleRecord {
  const medicineName = input.medicineName.trim();
  if (!medicineName) {
    throw new Error('MEDICINE_NAME_REQUIRED');
  }
  const normalizedSlots: DailyIntakeSlot[] = Array.from(
    new Set(
      (input.slots ?? []).filter(
        (s): s is DailyIntakeSlot =>
          s === 'morning' || s === 'afternoon' || s === 'night' || s === 'custom'
      )
    )
  );
  if (normalizedSlots.length === 0) {
    throw new Error('AT_LEAST_ONE_INTAKE_SLOT_REQUIRED');
  }

  const existing = dailyScheduleStore
    .listForProfile(ownerUserId, profileId)
    .find(
      (rec) =>
        (input.id && rec.id === input.id) ||
        (input.medicineId && rec.medicineId === input.medicineId) ||
        rec.medicineName.trim().toLowerCase() === medicineName.toLowerCase()
    );

  const now = new Date().toISOString();
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  const mergedTimes: Record<DailyIntakeSlot, string> = {
    morning:
      input.slotTimes?.morning && timePattern.test(input.slotTimes.morning)
        ? input.slotTimes.morning
        : existing?.slotTimes.morning ?? DEFAULT_SLOT_TIMES.morning,
    afternoon:
      input.slotTimes?.afternoon && timePattern.test(input.slotTimes.afternoon)
        ? input.slotTimes.afternoon
        : existing?.slotTimes.afternoon ?? DEFAULT_SLOT_TIMES.afternoon,
    night:
      input.slotTimes?.night && timePattern.test(input.slotTimes.night)
        ? input.slotTimes.night
        : existing?.slotTimes.night ?? DEFAULT_SLOT_TIMES.night,
    custom:
      input.slotTimes?.custom && timePattern.test(input.slotTimes.custom)
        ? input.slotTimes.custom
        : existing?.slotTimes.custom ?? DEFAULT_SLOT_TIMES.custom,
  };

  const record: DailyMedicationScheduleRecord = {
    id: existing?.id ?? input.id ?? generateId(),
    ownerUserId,
    profileId,
    medicineId: input.medicineId ?? existing?.medicineId,
    medicineName,
    dosage: input.dosage?.trim() || existing?.dosage,
    customLabel: input.customLabel?.trim() || existing?.customLabel,
    slots: normalizedSlots,
    slotTimes: mergedTimes,
    active: input.active ?? true,
    lastTriggeredKeyBySlot: existing?.lastTriggeredKeyBySlot ?? {},
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  return dailyScheduleStore.saveForProfile(ownerUserId, profileId, record);
}

export function deleteDailyMedicationSchedule(
  ownerUserId: string,
  profileId: string,
  scheduleId: string
): boolean {
  return dailyScheduleStore.deleteForProfile(ownerUserId, profileId, scheduleId);
}

export function deleteAllDailyMedicationSchedulesForProfile(
  ownerUserId: string,
  profileId: string
): number {
  return dailyScheduleStore.deleteAllForProfile(ownerUserId, profileId);
}

export interface TriggeredIntakeAlarm {
  scheduleId: string;
  medicineName: string;
  dosage?: string;
  slot: DailyIntakeSlot;
  scheduledTime: string;
}

/**
 * Evaluates due daily intake alarms (Morning / Afternoon / Night) offline using device clock
 * and dispatches local Notifications (plus Service Worker alarm registration when available).
 */
export function evaluateAndTriggerDailyIntakeAlarms(
  ownerUserId: string,
  profileId: string,
  now: Date = new Date()
): TriggeredIntakeAlarm[] {
  const prefs = getReminderPreferences();
  const todayIso = getLocalIsoDate(now);
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  const schedules = dailyScheduleStore.listForProfile(ownerUserId, profileId);
  const triggered: TriggeredIntakeAlarm[] = [];

  for (const sched of schedules) {
    if (!sched.active) continue;
    const updatedMap = { ...(sched.lastTriggeredKeyBySlot ?? {}) };
    let changed = false;

    for (const slot of sched.slots) {
      const scheduledTime = sched.slotTimes[slot] ?? DEFAULT_SLOT_TIMES[slot];
      if (scheduledTime <= currentHHMM && updatedMap[slot] !== todayIso) {
        triggered.push({
          scheduleId: sched.id,
          medicineName: sched.medicineName,
          dosage: sched.dosage,
          slot,
          scheduledTime,
        });
        updatedMap[slot] = todayIso;
        changed = true;

        if (
          prefs.notificationMode !== 'disabled' &&
          getBrowserNotificationPermission() === 'granted'
        ) {
          const dosagePart = sched.dosage ? ` — Dosage: ${sched.dosage}` : '';
          try {
            new window.Notification(`MediVault Alarm: ${sched.medicineName}`, {
              body: `Scheduled ${slot} (${scheduledTime}) intake${dosagePart}`,
              tag: `medivault-intake-${sched.id}-${slot}-${todayIso}`,
              silent: prefs.notificationMode === 'silent',
              requireInteraction: prefs.notificationMode === 'enabled',
            });
          } catch {
            // Ignore restricted browser WebView errors; UI alarm banner remains visible
          }
        }
      }
    }

    if (changed) {
      dailyScheduleStore.saveForProfile(ownerUserId, profileId, {
        ...sched,
        lastTriggeredKeyBySlot: updatedMap,
        updatedAt: now.toISOString(),
      });
    }
  }

  // Push non-sensitive alarm schedules cleanly to active Service Worker for offline background ticks
  try {
    if (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker.controller &&
      prefs.notificationMode !== 'disabled'
    ) {
      navigator.serviceWorker.controller.postMessage({
        type: 'MEDIVAULT_SYNC_DAILY_ALARMS',
        silent: prefs.notificationMode === 'silent',
        alarms: schedules
          .filter((s) => s.active)
          .flatMap((s) =>
            s.slots.map((slot) => ({
              id: `${s.id}:${slot}`,
              medicineName: s.medicineName,
              dosage: s.dosage || '',
              slot,
              time: s.slotTimes[slot] ?? DEFAULT_SLOT_TIMES[slot],
            }))
          ),
      });
    }
  } catch {
    // Offline fallback without SW controller still triggers via evaluateAndTriggerDailyIntakeAlarms
  }

  return triggered;
}
