import { generateId } from '../../core/security/passwordCrypto';
import {
  createProfileScopedStore,
  ProfileScopedEntity,
} from '../../core/storage/localStore';
import { isValidIsoDate } from '../cabinet/medicineService';
import {
  buildPrivateBlobKey,
  deletePrivateBlobsForProfile,
  deletePrivateReportBlob,
  getPrivateReportBlob,
  savePrivateReportBlob,
} from './reportStorage';

export const ALLOWED_REPORT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
]);

export const MAX_REPORT_BYTES = 10 * 1024 * 1024; // 10 MB

export type ReportCategory =
  | 'blood_tests'
  | 'imaging'
  | 'prescriptions'
  | 'discharge_summaries'
  | 'checkups'
  | 'other';

export type ReportSortBy = 'date_desc' | 'date_asc' | 'title_asc';

export interface ReportShareGrant {
  id: string;
  recipientLabel: string;
  accessScope: 'view_only';
  grantedAt: string;
  expiresAt?: string; // YYYY-MM-DD
  revokedAt?: string;
}

export const REPORT_UNDO_WINDOW_MS = 5_000;

export interface MedicalReportRecord extends ProfileScopedEntity {
  title: string;
  category: ReportCategory;
  reportDate: string; // YYYY-MM-DD
  providerName?: string;
  tags: string[];
  notes?: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  blobKey: string;
  shares: ReportShareGrant[];
  deletedAt?: string;
  purgeAfterMs?: number;
}

export interface CreateReportInput {
  title: string;
  category: ReportCategory;
  reportDate: string;
  providerName?: string;
  tags?: string[];
  notes?: string;
  file: File;
}

export interface UpdateReportMetadataInput {
  id: string;
  title: string;
  category: ReportCategory;
  reportDate: string;
  providerName?: string;
  tags?: string[];
  notes?: string;
}

export type ReportErrorCode =
  | 'TITLE_REQUIRED'
  | 'DATE_INVALID'
  | 'FILE_REQUIRED'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'REPORT_NOT_FOUND'
  | 'SHARE_RECIPIENT_REQUIRED'
  | 'SHARE_EXPIRY_INVALID';

export class ReportValidationError extends Error {
  readonly code: ReportErrorCode;

  constructor(code: ReportErrorCode) {
    super(code);
    this.code = code;
  }
}

const reportStore = createProfileScopedStore<MedicalReportRecord>('reports');

function hasValidExtension(fileName: string, mimeType: string): boolean {
  const lower = fileName.toLowerCase();
  if (mimeType === 'application/pdf') return lower.endsWith('.pdf');
  if (mimeType === 'image/png') return lower.endsWith('.png');
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return lower.endsWith('.jpg') || lower.endsWith('.jpeg');
  }
  return false;
}

export function validateReportFile(file: File | null | undefined): void {
  if (!file) {
    throw new ReportValidationError('FILE_REQUIRED');
  }
  const mime = file.type.toLowerCase();
  if (!ALLOWED_REPORT_MIME_TYPES.has(mime) || !hasValidExtension(file.name, mime)) {
    throw new ReportValidationError('UNSUPPORTED_FILE_TYPE');
  }
  if (file.size <= 0 || file.size > MAX_REPORT_BYTES) {
    throw new ReportValidationError('FILE_TOO_LARGE');
  }
}

export function parseTagsInput(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    ),
  ];
}

export function purgeExpiredSoftDeletedReports(
  ownerUserId: string,
  profileId: string,
  nowMs: number = Date.now()
): number {
  const all = reportStore.listForProfile(ownerUserId, profileId);
  let purged = 0;
  for (const item of all) {
    if (item.deletedAt && typeof item.purgeAfterMs === 'number' && nowMs >= item.purgeAfterMs) {
      if (reportStore.deleteForProfile(ownerUserId, profileId, item.id)) {
        void deletePrivateReportBlob(ownerUserId, profileId, item.id);
        purged += 1;
      }
    }
  }
  return purged;
}

export function listReportsForProfile(
  ownerUserId: string,
  profileId: string,
  nowMs: number = Date.now()
): MedicalReportRecord[] {
  purgeExpiredSoftDeletedReports(ownerUserId, profileId, nowMs);
  return reportStore
    .listForProfile(ownerUserId, profileId)
    .filter((item) => !item.deletedAt);
}

export function listSoftDeletedReports(
  ownerUserId: string,
  profileId: string,
  nowMs: number = Date.now()
): MedicalReportRecord[] {
  purgeExpiredSoftDeletedReports(ownerUserId, profileId, nowMs);
  return reportStore
    .listForProfile(ownerUserId, profileId)
    .filter((item) => Boolean(item.deletedAt));
}

export async function createReportForProfile(
  ownerUserId: string,
  profileId: string,
  input: CreateReportInput
): Promise<MedicalReportRecord> {
  const title = input.title.trim();
  if (!title) {
    throw new ReportValidationError('TITLE_REQUIRED');
  }
  const reportDate = input.reportDate.trim();
  if (!isValidIsoDate(reportDate)) {
    throw new ReportValidationError('DATE_INVALID');
  }
  validateReportFile(input.file);

  const reportId = generateId();
  const blobKey = buildPrivateBlobKey(ownerUserId, profileId, reportId);
  const now = new Date().toISOString();

  await savePrivateReportBlob({
    id: blobKey,
    ownerUserId,
    profileId,
    reportId,
    mimeType: input.file.type.toLowerCase(),
    fileName: input.file.name,
    blob: input.file,
    updatedAt: now,
  });

  const record: MedicalReportRecord = {
    id: reportId,
    ownerUserId,
    profileId,
    title,
    category: input.category,
    reportDate,
    providerName: input.providerName?.trim() || undefined,
    tags: input.tags ?? [],
    notes: input.notes?.trim() || undefined,
    fileName: input.file.name,
    mimeType: input.file.type.toLowerCase(),
    byteSize: input.file.size,
    blobKey,
    shares: [],
    createdAt: now,
    updatedAt: now,
  };

  return reportStore.saveForProfile(ownerUserId, profileId, record);
}

export function updateReportMetadataForProfile(
  ownerUserId: string,
  profileId: string,
  input: UpdateReportMetadataInput
): MedicalReportRecord {
  const existing = reportStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === input.id);
  if (!existing) {
    throw new ReportValidationError('REPORT_NOT_FOUND');
  }

  const title = input.title.trim();
  if (!title) {
    throw new ReportValidationError('TITLE_REQUIRED');
  }
  const reportDate = input.reportDate.trim();
  if (!isValidIsoDate(reportDate)) {
    throw new ReportValidationError('DATE_INVALID');
  }

  return reportStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    title,
    category: input.category,
    reportDate,
    providerName: input.providerName?.trim() || undefined,
    tags: input.tags ?? [],
    notes: input.notes?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  });
}

export function softDeleteReportForProfile(
  ownerUserId: string,
  profileId: string,
  reportId: string,
  nowMs: number = Date.now()
): MedicalReportRecord | null {
  const existing = reportStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === reportId && !r.deletedAt);
  if (!existing) return null;

  // Keeps the IndexedDB binary intact during the 5-second undo window.
  return reportStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    deletedAt: new Date(nowMs).toISOString(),
    purgeAfterMs: nowMs + REPORT_UNDO_WINDOW_MS,
    updatedAt: new Date(nowMs).toISOString(),
  });
}

export function restoreSoftDeletedReportForProfile(
  ownerUserId: string,
  profileId: string,
  reportId: string
): MedicalReportRecord | null {
  const existing = reportStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === reportId && Boolean(r.deletedAt));
  if (!existing) return null;

  return reportStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    deletedAt: undefined,
    purgeAfterMs: undefined,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteReportForProfile(
  ownerUserId: string,
  profileId: string,
  reportId: string
): Promise<boolean> {
  const deleted = reportStore.deleteForProfile(ownerUserId, profileId, reportId);
  if (deleted) {
    await deletePrivateReportBlob(ownerUserId, profileId, reportId);
  }
  return deleted;
}

export async function deleteAllReportsForProfile(
  ownerUserId: string,
  profileId: string
): Promise<number> {
  const count = reportStore.deleteAllForProfile(ownerUserId, profileId);
  await deletePrivateBlobsForProfile(ownerUserId, profileId);
  return count;
}

export async function getPrivateReportFile(
  ownerUserId: string,
  profileId: string,
  reportId: string
): Promise<Blob | null> {
  const metadata = reportStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === reportId);
  if (!metadata) {
    return null;
  }
  const stored = await getPrivateReportBlob(ownerUserId, profileId, reportId);
  return stored ? stored.blob : null;
}

export function grantReportShareConsent(
  ownerUserId: string,
  profileId: string,
  reportId: string,
  input: { recipientLabel: string; expiresAt?: string }
): MedicalReportRecord {
  const existing = reportStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === reportId);
  if (!existing) {
    throw new ReportValidationError('REPORT_NOT_FOUND');
  }

  const recipientLabel = input.recipientLabel.trim();
  if (!recipientLabel) {
    throw new ReportValidationError('SHARE_RECIPIENT_REQUIRED');
  }

  const expiresAt = input.expiresAt?.trim() || undefined;
  if (expiresAt && !isValidIsoDate(expiresAt)) {
    throw new ReportValidationError('SHARE_EXPIRY_INVALID');
  }

  const grant: ReportShareGrant = {
    id: generateId(),
    recipientLabel,
    accessScope: 'view_only',
    grantedAt: new Date().toISOString(),
    expiresAt,
  };

  return reportStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    shares: [...existing.shares, grant],
    updatedAt: new Date().toISOString(),
  });
}

export function revokeReportShareConsent(
  ownerUserId: string,
  profileId: string,
  reportId: string,
  shareId: string
): MedicalReportRecord {
  const existing = reportStore
    .listForProfile(ownerUserId, profileId)
    .find((r) => r.id === reportId);
  if (!existing) {
    throw new ReportValidationError('REPORT_NOT_FOUND');
  }

  const now = new Date().toISOString();
  return reportStore.saveForProfile(ownerUserId, profileId, {
    ...existing,
    shares: existing.shares.map((s) =>
      s.id === shareId && !s.revokedAt ? { ...s, revokedAt: now } : s
    ),
    updatedAt: now,
  });
}

export function getActiveShares(
  report: MedicalReportRecord,
  todayIso: string
): ReportShareGrant[] {
  return report.shares.filter(
    (s) => !s.revokedAt && (!s.expiresAt || s.expiresAt >= todayIso)
  );
}

export function queryReports(
  items: MedicalReportRecord[],
  options: {
    search?: string;
    category?: 'all' | ReportCategory;
    sortBy?: ReportSortBy;
  }
): MedicalReportRecord[] {
  const searchLower = options.search?.trim().toLowerCase() ?? '';
  const category = options.category ?? 'all';
  const sortBy = options.sortBy ?? 'date_desc';

  const filtered = items.filter((item) => {
    if (category !== 'all' && item.category !== category) {
      return false;
    }
    if (!searchLower) return true;
    const haystack = [
      item.title,
      item.providerName ?? '',
      item.notes ?? '',
      item.fileName,
      ...item.tags,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(searchLower);
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'title_asc') {
      return a.title.localeCompare(b.title);
    }
    if (sortBy === 'date_asc') {
      return a.reportDate.localeCompare(b.reportDate);
    }
    return b.reportDate.localeCompare(a.reportDate);
  });
}
