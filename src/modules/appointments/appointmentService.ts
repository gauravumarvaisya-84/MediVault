import { generateId } from '../../core/security/passwordCrypto';
import {
  createProfileScopedStore,
  ProfileScopedEntity,
  readJson,
  writeJson,
} from '../../core/storage/localStore';
import { isValidIsoDate } from '../cabinet/medicineService';

export type AppointmentMode = 'external_log' | 'registered_provider';

export type AppointmentStatus =
  | 'logged'
  | 'requested'
  | 'confirmed'
  | 'rescheduled'
  | 'rejected'
  | 'cancelled'
  | 'completed';

export interface RegisteredProviderProfile {
  id: string;
  ownerUserId: string;
  fullName: string;
  photoDataUrl?: string;
  specialty: string;
  yearsExperience?: string;
  languages?: string[];
  clinicName: string;
  clinicAddress?: string;
  clinicContact?: string;
  email?: string;
  websiteUrl?: string;
  mapUrl?: string;
  city: string;
  lat?: number;
  lon?: number;
  qualification?: string;
  qualifications?: Array<{ degree: string; institution: string; year: string }>;
  registrationNumber?: string;
  registrationCouncil?: string;
  consultationType?: 'in_person' | 'tele' | 'both';
  consultationFee?: string;
  workingDays?: string[];
  bookingMethod?: 'medivault' | 'phone' | 'external_url';
  bookingUrl?: string;
  publicDocuments?: Array<{
    id: string;
    title: string;
    fileName: string;
    mimeType: string;
    dataUrl: string;
    isPublic: boolean;
    reviewStatus: string;
    uploadedAt: string;
  }>;
  reviews?: Array<{
    id: string;
    authorUserId: string;
    authorName: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
    source: string;
    createdAt: string;
  }>;
  isClaimed?: boolean;
  verificationStatus:
    | 'registered'
    | 'claimed'
    | 'submitted'
    | 'pending'
    | 'reviewed'
    | 'credential_verified'
    | 'rejected'
    | 'pending_review'
    | 'verified';
  workingHours: {
    startTime: string; // HH:MM
    endTime: string; // HH:MM
    slotMinutes: number;
  };
  leaveDates: string[]; // YYYY-MM-DD[]
  createdAt: string;
  updatedAt: string;
}

export interface AppointmentRecord extends ProfileScopedEntity {
  mode: AppointmentMode;
  providerId?: string;
  providerName: string;
  clinicOrAddress?: string;
  appointmentDate: string; // YYYY-MM-DD
  appointmentTime: string; // HH:MM
  timezone: string;
  status: AppointmentStatus;
  externalUrl?: string;
  phone?: string;
  notes?: string;
}

export type AppointmentErrorCode =
  | 'PROVIDER_NAME_REQUIRED'
  | 'DATE_INVALID'
  | 'TIME_INVALID'
  | 'PROVIDER_NOT_FOUND'
  | 'PROVIDER_NOT_VERIFIED'
  | 'PROVIDER_ON_LEAVE'
  | 'OUTSIDE_WORKING_HOURS'
  | 'SLOT_CONFLICT'
  | 'APPOINTMENT_NOT_FOUND';

export class AppointmentValidationError extends Error {
  readonly code: AppointmentErrorCode;

  constructor(code: AppointmentErrorCode) {
    super(code);
    this.code = code;
  }
}

export const REGISTERED_PROVIDERS_KEY = 'medivault.registeredProviders.v1';

const appointmentStore = createProfileScopedStore<AppointmentRecord>('appointments');

export function isValidTime24(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function listRegisteredProviders(): RegisteredProviderProfile[] {
  return readJson<RegisteredProviderProfile[]>(REGISTERED_PROVIDERS_KEY, []);
}

export function listVerifiedProviders(): RegisteredProviderProfile[] {
  return listRegisteredProviders().filter(
    (p) => p.verificationStatus === 'verified' || p.verificationStatus === 'credential_verified'
  );
}

export function listAppointmentsForProfile(
  ownerUserId: string,
  profileId: string
): AppointmentRecord[] {
  return appointmentStore
    .listForProfile(ownerUserId, profileId)
    .sort((a, b) =>
      `${a.appointmentDate}T${a.appointmentTime}`.localeCompare(
        `${b.appointmentDate}T${b.appointmentTime}`
      )
    );
}

/**
 * Logs a personal / external appointment (e.g. booked by phone or external link).
 * Strictly labeled as external_log — never implies confirmation by MediVault.
 */
export function createExternalAppointmentLog(
  ownerUserId: string,
  profileId: string,
  input: {
    providerName: string;
    clinicOrAddress?: string;
    appointmentDate: string;
    appointmentTime: string;
    externalUrl?: string;
    phone?: string;
    notes?: string;
  }
): AppointmentRecord {
  const providerName = input.providerName.trim();
  if (!providerName) {
    throw new AppointmentValidationError('PROVIDER_NAME_REQUIRED');
  }
  const appointmentDate = input.appointmentDate.trim();
  if (!isValidIsoDate(appointmentDate)) {
    throw new AppointmentValidationError('DATE_INVALID');
  }
  const appointmentTime = input.appointmentTime.trim();
  if (!isValidTime24(appointmentTime)) {
    throw new AppointmentValidationError('TIME_INVALID');
  }

  const now = new Date().toISOString();
  const record: AppointmentRecord = {
    id: generateId(),
    ownerUserId,
    profileId,
    mode: 'external_log',
    providerName,
    clinicOrAddress: input.clinicOrAddress?.trim() || undefined,
    appointmentDate,
    appointmentTime,
    timezone: getLocalTimezone(),
    status: 'logged',
    externalUrl: input.externalUrl?.trim() || undefined,
    phone: input.phone?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };

  return appointmentStore.saveForProfile(ownerUserId, profileId, record);
}

/**
 * Finds all active/blocking appointments across the local store for conflict checks.
 */
function readAllAppointmentsUnsafe(): AppointmentRecord[] {
  return readJson<AppointmentRecord[]>('medivault.records.v1.appointments', []);
}

function isBlockingStatus(status: AppointmentStatus): boolean {
  return status === 'requested' || status === 'confirmed' || status === 'rescheduled';
}

export function hasProviderSlotConflict(
  providerId: string,
  appointmentDate: string,
  appointmentTime: string,
  excludeAppointmentId?: string
): boolean {
  return readAllAppointmentsUnsafe().some(
    (appt) =>
      appt.id !== excludeAppointmentId &&
      appt.mode === 'registered_provider' &&
      appt.providerId === providerId &&
      appt.appointmentDate === appointmentDate &&
      appt.appointmentTime === appointmentTime &&
      isBlockingStatus(appt.status)
  );
}

/**
 * Requests an appointment slot with a verified MediVault-registered provider,
 * enforcing working hours, leave dates, and strict double-booking prevention.
 */
export function requestRegisteredAppointment(
  ownerUserId: string,
  profileId: string,
  input: {
    providerId: string;
    appointmentDate: string;
    appointmentTime: string;
    notes?: string;
  }
): AppointmentRecord {
  const provider = listRegisteredProviders().find((p) => p.id === input.providerId);
  if (!provider) {
    throw new AppointmentValidationError('PROVIDER_NOT_FOUND');
  }
  if (
    provider.verificationStatus !== 'verified' &&
    provider.verificationStatus !== 'credential_verified'
  ) {
    throw new AppointmentValidationError('PROVIDER_NOT_VERIFIED');
  }

  const appointmentDate = input.appointmentDate.trim();
  if (!isValidIsoDate(appointmentDate)) {
    throw new AppointmentValidationError('DATE_INVALID');
  }
  const appointmentTime = input.appointmentTime.trim();
  if (!isValidTime24(appointmentTime)) {
    throw new AppointmentValidationError('TIME_INVALID');
  }

  if (provider.leaveDates.includes(appointmentDate)) {
    throw new AppointmentValidationError('PROVIDER_ON_LEAVE');
  }
  if (
    appointmentTime < provider.workingHours.startTime ||
    appointmentTime >= provider.workingHours.endTime
  ) {
    throw new AppointmentValidationError('OUTSIDE_WORKING_HOURS');
  }
  if (hasProviderSlotConflict(provider.id, appointmentDate, appointmentTime)) {
    throw new AppointmentValidationError('SLOT_CONFLICT');
  }

  const now = new Date().toISOString();
  const record: AppointmentRecord = {
    id: generateId(),
    ownerUserId,
    profileId,
    mode: 'registered_provider',
    providerId: provider.id,
    providerName: provider.fullName,
    clinicOrAddress: `${provider.clinicName}, ${provider.city}`,
    appointmentDate,
    appointmentTime,
    timezone: getLocalTimezone(),
    status: 'requested',
    notes: input.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };

  return appointmentStore.saveForProfile(ownerUserId, profileId, record);
}

export function updateAppointmentForProfile(
  ownerUserId: string,
  profileId: string,
  appointmentId: string,
  updates: {
    providerName?: string;
    clinicOrAddress?: string;
    appointmentDate: string;
    appointmentTime: string;
    externalUrl?: string;
    phone?: string;
    notes?: string;
  }
): AppointmentRecord {
  const existing = appointmentStore
    .listForProfile(ownerUserId, profileId)
    .find((a) => a.id === appointmentId);
  if (!existing) {
    throw new AppointmentValidationError('APPOINTMENT_NOT_FOUND');
  }

  const appointmentDate = updates.appointmentDate.trim();
  if (!isValidIsoDate(appointmentDate)) {
    throw new AppointmentValidationError('DATE_INVALID');
  }
  const appointmentTime = updates.appointmentTime.trim();
  if (!isValidTime24(appointmentTime)) {
    throw new AppointmentValidationError('TIME_INVALID');
  }

  if (existing.mode === 'registered_provider' && existing.providerId) {
    const provider = listRegisteredProviders().find((p) => p.id === existing.providerId);
    if (provider) {
      if (provider.leaveDates.includes(appointmentDate)) {
        throw new AppointmentValidationError('PROVIDER_ON_LEAVE');
      }
      if (
        appointmentTime < provider.workingHours.startTime ||
        appointmentTime >= provider.workingHours.endTime
      ) {
        throw new AppointmentValidationError('OUTSIDE_WORKING_HOURS');
      }
      if (
        hasProviderSlotConflict(
          provider.id,
          appointmentDate,
          appointmentTime,
          existing.id
        )
      ) {
        throw new AppointmentValidationError('SLOT_CONFLICT');
      }
    }
  } else if (updates.providerName !== undefined && !updates.providerName.trim()) {
    throw new AppointmentValidationError('PROVIDER_NAME_REQUIRED');
  }

  const updated: AppointmentRecord = {
    ...existing,
    providerName:
      existing.mode === 'external_log' && updates.providerName !== undefined
        ? updates.providerName.trim()
        : existing.providerName,
    clinicOrAddress:
      existing.mode === 'external_log'
        ? updates.clinicOrAddress?.trim() || undefined
        : existing.clinicOrAddress,
    appointmentDate,
    appointmentTime,
    externalUrl: updates.externalUrl?.trim() || undefined,
    phone: updates.phone?.trim() || undefined,
    notes: updates.notes?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  };

  return appointmentStore.saveForProfile(ownerUserId, profileId, updated);
}

export function updateAppointmentStatusForProfile(
  ownerUserId: string,
  profileId: string,
  appointmentId: string,
  nextStatus: AppointmentStatus
): AppointmentRecord {
  const existing = appointmentStore
    .listForProfile(ownerUserId, profileId)
    .find((a) => a.id === appointmentId);
  if (!existing) {
    throw new AppointmentValidationError('APPOINTMENT_NOT_FOUND');
  }

  return appointmentStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    status: nextStatus,
    updatedAt: new Date().toISOString(),
  });
}

export function listAppointmentsForProvider(providerId: string): AppointmentRecord[] {
  return readAllAppointmentsUnsafe()
    .filter((a) => a.mode === 'registered_provider' && a.providerId === providerId)
    .sort((a, b) =>
      `${a.appointmentDate}T${a.appointmentTime}`.localeCompare(
        `${b.appointmentDate}T${b.appointmentTime}`
      )
    );
}

export function updateAppointmentByProvider(
  providerId: string,
  appointmentId: string,
  action: 'confirmed' | 'rejected' | 'rescheduled' | 'completed' | 'cancelled',
  newSchedule?: { appointmentDate: string; appointmentTime: string }
): AppointmentRecord {
  const all = readAllAppointmentsUnsafe();
  const index = all.findIndex(
    (a) =>
      a.id === appointmentId &&
      a.mode === 'registered_provider' &&
      a.providerId === providerId
  );
  if (index < 0) {
    throw new AppointmentValidationError('APPOINTMENT_NOT_FOUND');
  }

  const target = all[index];
  let nextDate = target.appointmentDate;
  let nextTime = target.appointmentTime;

  if (action === 'rescheduled' && newSchedule) {
    if (!isValidIsoDate(newSchedule.appointmentDate)) {
      throw new AppointmentValidationError('DATE_INVALID');
    }
    if (!isValidTime24(newSchedule.appointmentTime)) {
      throw new AppointmentValidationError('TIME_INVALID');
    }
    if (
      hasProviderSlotConflict(
        providerId,
        newSchedule.appointmentDate,
        newSchedule.appointmentTime,
        target.id
      )
    ) {
      throw new AppointmentValidationError('SLOT_CONFLICT');
    }
    nextDate = newSchedule.appointmentDate;
    nextTime = newSchedule.appointmentTime;
  }

  const updated: AppointmentRecord = {
    ...target,
    appointmentDate: nextDate,
    appointmentTime: nextTime,
    status: action,
    updatedAt: new Date().toISOString(),
  };

  all[index] = updated;
  writeJson('medivault.records.v1.appointments', all);
  return updated;
}

export function deleteAppointmentForProfile(
  ownerUserId: string,
  profileId: string,
  appointmentId: string
): boolean {
  return appointmentStore.deleteForProfile(ownerUserId, profileId, appointmentId);
}

export function deleteAllAppointmentsForProfile(
  ownerUserId: string,
  profileId: string
): number {
  return appointmentStore.deleteAllForProfile(ownerUserId, profileId);
}

export function buildAppointmentGoogleCalendarUrl(appointment: AppointmentRecord): string {
  const dateCompact = appointment.appointmentDate.replaceAll('-', '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: 'MediVault: Healthcare appointment',
    dates: `${dateCompact}/${dateCompact}`,
    details: 'Open MediVault to review your scheduled appointment details.',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
