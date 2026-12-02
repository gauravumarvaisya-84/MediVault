import { generateId } from '../../core/security/passwordCrypto';
import {
  createProfileScopedStore,
  ProfileScopedEntity,
} from '../../core/storage/localStore';
import {
  removeRemindersForMedicine,
  syncRemindersForMedicine,
} from '../reminders/reminderService';

export type MedicineStatus = 'active' | 'finished' | 'disposed';

export type MedicineFormType =
  | 'tablet'
  | 'capsule'
  | 'syrup'
  | 'drops'
  | 'ointment'
  | 'injection'
  | 'inhaler'
  | 'other';

export type MedicineCategory =
  | 'pain_relief'
  | 'fever'
  | 'antibiotic'
  | 'diabetes'
  | 'blood_pressure'
  | 'vitamins'
  | 'allergy'
  | 'other';

export type MedicineSortBy = 'expiry_asc' | 'name_asc' | 'recent_desc';

export const MEDICINE_UNDO_WINDOW_MS = 5_000;

export interface MedicineRecord extends ProfileScopedEntity {
  name: string;
  expiryDate: string; // YYYY-MM-DD
  quantity: number;
  status: MedicineStatus;
  brandName?: string;
  strength?: string;
  form?: MedicineFormType;
  unit?: string;
  manufacturingDate?: string; // YYYY-MM-DD
  batchNumber?: string;
  manufacturer?: string;
  category?: MedicineCategory;
  notes?: string;
  photoDataUrl?: string;
  deletedAt?: string;
  purgeAfterMs?: number;
}

export interface SaveMedicineInput {
  id?: string;
  name: string;
  expiryDate: string;
  quantity: number;
  status?: MedicineStatus;
  brandName?: string;
  strength?: string;
  form?: MedicineFormType;
  unit?: string;
  manufacturingDate?: string;
  batchNumber?: string;
  manufacturer?: string;
  category?: MedicineCategory;
  notes?: string;
  photoDataUrl?: string;
}

export type MedicineErrorCode =
  | 'NAME_REQUIRED'
  | 'EXPIRY_DATE_INVALID'
  | 'QUANTITY_INVALID'
  | 'MFG_DATE_INVALID'
  | 'MFG_AFTER_EXPIRY'
  | 'MEDICINE_NOT_FOUND';

export class MedicineValidationError extends Error {
  readonly code: MedicineErrorCode;

  constructor(code: MedicineErrorCode) {
    super(code);
    this.code = code;
  }
}

const medicineStore = createProfileScopedStore<MedicineRecord>('medicines');

export function isValidIsoDate(value: string): boolean {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;

  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

export function purgeExpiredSoftDeletedMedicines(
  ownerUserId: string,
  profileId: string,
  nowMs: number = Date.now()
): number {
  const all = medicineStore.listForProfile(ownerUserId, profileId);
  let purged = 0;
  for (const item of all) {
    if (item.deletedAt && typeof item.purgeAfterMs === 'number' && nowMs >= item.purgeAfterMs) {
      if (medicineStore.deleteForProfile(ownerUserId, profileId, item.id)) {
        removeRemindersForMedicine(ownerUserId, profileId, item.id);
        purged += 1;
      }
    }
  }
  return purged;
}

export function listMedicinesForProfile(
  ownerUserId: string,
  profileId: string,
  nowMs: number = Date.now()
): MedicineRecord[] {
  purgeExpiredSoftDeletedMedicines(ownerUserId, profileId, nowMs);
  return medicineStore
    .listForProfile(ownerUserId, profileId)
    .filter((item) => !item.deletedAt);
}

export function listSoftDeletedMedicines(
  ownerUserId: string,
  profileId: string,
  nowMs: number = Date.now()
): MedicineRecord[] {
  purgeExpiredSoftDeletedMedicines(ownerUserId, profileId, nowMs);
  return medicineStore
    .listForProfile(ownerUserId, profileId)
    .filter((item) => Boolean(item.deletedAt));
}

export function saveMedicineForProfile(
  ownerUserId: string,
  profileId: string,
  input: SaveMedicineInput
): MedicineRecord {
  const name = input.name.trim();
  if (!name) {
    throw new MedicineValidationError('NAME_REQUIRED');
  }

  const expiryDate = input.expiryDate.trim();
  if (!isValidIsoDate(expiryDate)) {
    throw new MedicineValidationError('EXPIRY_DATE_INVALID');
  }

  if (typeof input.quantity !== 'number' || !Number.isFinite(input.quantity) || input.quantity < 0) {
    throw new MedicineValidationError('QUANTITY_INVALID');
  }

  const mfgDate = input.manufacturingDate?.trim() || undefined;
  if (mfgDate && !isValidIsoDate(mfgDate)) {
    throw new MedicineValidationError('MFG_DATE_INVALID');
  }
  if (mfgDate && mfgDate > expiryDate) {
    throw new MedicineValidationError('MFG_AFTER_EXPIRY');
  }

  const existing = input.id
    ? medicineStore
        .listForProfile(ownerUserId, profileId)
        .find((item) => item.id === input.id)
    : undefined;

  if (input.id && !existing) {
    throw new MedicineValidationError('MEDICINE_NOT_FOUND');
  }

  const now = new Date().toISOString();
  const record: MedicineRecord = {
    id: existing?.id ?? generateId(),
    ownerUserId,
    profileId,
    name,
    expiryDate,
    quantity: input.quantity,
    status: input.status ?? existing?.status ?? 'active',
    brandName: input.brandName?.trim() || undefined,
    strength: input.strength?.trim() || undefined,
    form: input.form || undefined,
    unit: input.unit?.trim() || undefined,
    manufacturingDate: mfgDate,
    batchNumber: input.batchNumber?.trim() || undefined,
    manufacturer: input.manufacturer?.trim() || undefined,
    category: input.category || undefined,
    notes: input.notes?.trim() || undefined,
    photoDataUrl: input.photoDataUrl || undefined,
    deletedAt: undefined,
    purgeAfterMs: undefined,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const saved = medicineStore.saveForProfile(ownerUserId, profileId, record);
  syncRemindersForMedicine(saved);
  return saved;
}

export function updateMedicineStatus(
  ownerUserId: string,
  profileId: string,
  medicineId: string,
  status: MedicineStatus
): MedicineRecord {
  const existing = medicineStore
    .listForProfile(ownerUserId, profileId)
    .find((item) => item.id === medicineId);
  if (!existing) {
    throw new MedicineValidationError('MEDICINE_NOT_FOUND');
  }

  const updated = medicineStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    status,
    updatedAt: new Date().toISOString(),
  });
  syncRemindersForMedicine(updated);
  return updated;
}

export function softDeleteMedicineForProfile(
  ownerUserId: string,
  profileId: string,
  medicineId: string,
  nowMs: number = Date.now()
): MedicineRecord | null {
  const existing = medicineStore
    .listForProfile(ownerUserId, profileId)
    .find((item) => item.id === medicineId && !item.deletedAt);
  if (!existing) return null;

  const softDeleted = medicineStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    deletedAt: new Date(nowMs).toISOString(),
    purgeAfterMs: nowMs + MEDICINE_UNDO_WINDOW_MS,
    updatedAt: new Date(nowMs).toISOString(),
  });
  removeRemindersForMedicine(ownerUserId, profileId, medicineId);
  return softDeleted;
}

export function restoreSoftDeletedMedicineForProfile(
  ownerUserId: string,
  profileId: string,
  medicineId: string
): MedicineRecord | null {
  const existing = medicineStore
    .listForProfile(ownerUserId, profileId)
    .find((item) => item.id === medicineId && Boolean(item.deletedAt));
  if (!existing) return null;

  const restored = medicineStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    deletedAt: undefined,
    purgeAfterMs: undefined,
    updatedAt: new Date().toISOString(),
  });
  syncRemindersForMedicine(restored);
  return restored;
}

export function deleteMedicineForProfile(
  ownerUserId: string,
  profileId: string,
  medicineId: string
): boolean {
  const deleted = medicineStore.deleteForProfile(ownerUserId, profileId, medicineId);
  if (deleted) {
    removeRemindersForMedicine(ownerUserId, profileId, medicineId);
  }
  return deleted;
}

export function deleteAllMedicinesForProfile(
  ownerUserId: string,
  profileId: string
): number {
  return medicineStore.deleteAllForProfile(ownerUserId, profileId);
}

export function queryMedicines(
  items: MedicineRecord[],
  options: {
    search?: string;
    status?: 'all' | MedicineStatus;
    category?: 'all' | MedicineCategory;
    sortBy?: MedicineSortBy;
  }
): MedicineRecord[] {
  const searchLower = options.search?.trim().toLowerCase() ?? '';
  const statusFilter = options.status ?? 'all';
  const categoryFilter = options.category ?? 'all';
  const sortBy = options.sortBy ?? 'expiry_asc';

  const filtered = items.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) {
      return false;
    }
    if (categoryFilter !== 'all' && item.category !== categoryFilter) {
      return false;
    }
    if (!searchLower) return true;

    const haystack = [
      item.name,
      item.brandName ?? '',
      item.strength ?? '',
      item.notes ?? '',
      item.batchNumber ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(searchLower);
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'name_asc') {
      return a.name.localeCompare(b.name);
    }
    if (sortBy === 'recent_desc') {
      return b.updatedAt.localeCompare(a.updatedAt);
    }
    return a.expiryDate.localeCompare(b.expiryDate);
  });
}
