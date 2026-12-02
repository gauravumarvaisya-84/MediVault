import { generateId } from '../../core/security/passwordCrypto';
import { readJson, STORAGE_KEYS, writeJson } from '../../core/storage/localStore';
import {
  listAllUsersSanitized,
  setUserDisabledState,
  type AuthSession,
} from '../auth/authService';
import { CorrectionReport, listCorrectionReports } from '../discovery/discoveryService';
import {
  DoctorAccountRecord,
  DoctorVerificationStatus,
  DOCTORS_DB_KEY,
  readAllDoctorRecords,
  syncDoctorsToProviderDirectory,
} from '../doctor/doctorService';

export const ADMINS_DB_KEY = 'medivault.adminsDb.v1';
export const ADMIN_AUDIT_LOG_KEY = 'medivault.adminAuditLog.v1';
export const CORRECTION_STATUS_KEY = 'medivault.correctionStatus.v1';
export const ADMIN_COMPLAINTS_KEY = 'medivault.adminComplaints.v1';
export const ADMIN_APP_SETTINGS_KEY = 'medivault.adminAppSettings.v1';

export interface AdminAccountRecord {
  id: string;
  ownerUserId: string;
  fullName: string;
  createdAt: string;
}

export interface AdminAuditEntry {
  id: string;
  adminUserId: string;
  adminName: string;
  action:
    | 'approve_doctor'
    | 'mark_doctor_reviewed'
    | 'reject_doctor'
    | 'update_doctor_status'
    | 'review_document'
    | 'resolve_correction'
    | 'dismiss_correction'
    | 'merge_duplicate_listing'
    | 'resolve_complaint'
    | 'disable_user'
    | 'enable_user'
    | 'update_app_settings'
    | 'sensitive_view';
  targetId: string;
  targetLabel: string;
  note?: string;
  timestamp: string;
}

export type CorrectionResolutionStatus = 'pending' | 'resolved' | 'dismissed';

export interface AdminComplaintRecord {
  id: string;
  reporterEmail?: string;
  subject: string;
  details: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
}

export interface AdminAppSettings {
  discoveryOsmEnabled: boolean;
  medicineOcrEnabled: boolean;
  maintenanceBanner: string;
  updatedAt?: string;
}

export interface SystemHealthSummary {
  totalUsers: number;
  totalDoctors: number;
  pendingDoctors: number;
  verifiedDoctors: number;
  pendingCorrections: number;
  openComplaints: number;
  totalMedicinesCount: number; // Aggregate count only — no patient content accessed
  totalReportsCount: number;   // Aggregate count only — no private medical report contents accessed
}

export class AdminActionError extends Error {
  readonly code:
    | 'ADMIN_ROLE_REQUIRED'
    | 'DOCTOR_NOT_FOUND'
    | 'SELF_VERIFICATION_FORBIDDEN'
    | 'CORRECTION_NOT_FOUND'
    | 'COMPLAINT_NOT_FOUND';

  constructor(
    code:
      | 'ADMIN_ROLE_REQUIRED'
      | 'DOCTOR_NOT_FOUND'
      | 'SELF_VERIFICATION_FORBIDDEN'
      | 'CORRECTION_NOT_FOUND'
      | 'COMPLAINT_NOT_FOUND'
  ) {
    super(code);
    this.code = code;
  }
}

export function ensureAdminRecord(ownerUserId: string, fullName: string): AdminAccountRecord {
  const all = readJson<AdminAccountRecord[]>(ADMINS_DB_KEY, []);
  const existing = all.find((a) => a.ownerUserId === ownerUserId);
  if (existing) return existing;

  const created: AdminAccountRecord = {
    id: generateId(),
    ownerUserId,
    fullName: fullName.trim(),
    createdAt: new Date().toISOString(),
  };
  all.push(created);
  writeJson(ADMINS_DB_KEY, all);
  return created;
}

export function listAdminAuditLog(): AdminAuditEntry[] {
  return readJson<AdminAuditEntry[]>(ADMIN_AUDIT_LOG_KEY, []);
}

function appendAuditLog(entry: Omit<AdminAuditEntry, 'id' | 'timestamp'>): void {
  const log = listAdminAuditLog();
  log.unshift({
    ...entry,
    id: generateId(),
    timestamp: new Date().toISOString(),
  });
  writeJson(ADMIN_AUDIT_LOG_KEY, log);
}

export function recordSensitiveAdminAccess(
  adminSession: AuthSession,
  targetId: string,
  targetLabel: string,
  note?: string
): void {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action: 'sensitive_view',
    targetId,
    targetLabel,
    note,
  });
}

export function listDoctorsForAdminReview(): DoctorAccountRecord[] {
  return readAllDoctorRecords();
}

export function listManagedUsers(adminSession: AuthSession) {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  return listAllUsersSanitized();
}

export function toggleManagedUserDisabled(
  adminSession: AuthSession,
  userId: string,
  userEmail: string,
  disabled: boolean
): void {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  setUserDisabledState(userId, disabled);
  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action: disabled ? 'disable_user' : 'enable_user',
    targetId: userId,
    targetLabel: userEmail,
  });
}

/**
 * Transitions doctor status (supports reviewed, credential_verified, rejected, etc.).
 * Backward-compatible with 'verified' -> 'credential_verified'.
 * Strictly blocks self-verification and non-admin callers.
 */
export function reviewDoctorVerification(
  adminSession: AuthSession,
  doctorId: string,
  decision: 'verified' | 'credential_verified' | 'reviewed' | 'rejected' | 'pending',
  reviewNote?: string
): DoctorAccountRecord {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }

  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.id === doctorId);
  if (index < 0) {
    throw new AdminActionError('DOCTOR_NOT_FOUND');
  }

  const target = all[index];
  if (target.ownerUserId === adminSession.userId) {
    throw new AdminActionError('SELF_VERIFICATION_FORBIDDEN');
  }

  const normalizedDecision: DoctorVerificationStatus =
    decision === 'verified' ? 'credential_verified' : decision;

  const updated: DoctorAccountRecord = {
    ...target,
    verificationStatus: normalizedDecision,
    reviewedByAdminId: adminSession.userId,
    reviewedAt: new Date().toISOString(),
    reviewNote: reviewNote?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  };

  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);

  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action:
      normalizedDecision === 'credential_verified'
        ? 'approve_doctor'
        : normalizedDecision === 'reviewed'
          ? 'mark_doctor_reviewed'
          : normalizedDecision === 'rejected'
            ? 'reject_doctor'
            : 'update_doctor_status',
    targetId: updated.id,
    targetLabel: updated.fullName,
    note: updated.reviewNote,
  });

  return updated;
}

export function reviewDoctorDocument(
  adminSession: AuthSession,
  doctorId: string,
  documentId: string,
  reviewStatus: 'reviewed' | 'approved' | 'rejected'
): DoctorAccountRecord {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.id === doctorId);
  if (index < 0) {
    throw new AdminActionError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const updated: DoctorAccountRecord = {
    ...current,
    documents: current.documents.map((doc) =>
      doc.id === documentId ? { ...doc, reviewStatus } : doc
    ),
    updatedAt: new Date().toISOString(),
  };

  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);

  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action: 'review_document',
    targetId: documentId,
    targetLabel: current.fullName,
    note: reviewStatus,
  });

  return updated;
}

export interface AdminCorrectionQueueItem extends CorrectionReport {
  resolutionStatus: CorrectionResolutionStatus;
}

export function listCorrectionQueue(): AdminCorrectionQueueItem[] {
  const reports = listCorrectionReports();
  const statusMap = readJson<Record<string, CorrectionResolutionStatus>>(
    CORRECTION_STATUS_KEY,
    {}
  );

  return reports.map((r) => ({
    ...r,
    resolutionStatus: statusMap[r.id] ?? 'pending',
  }));
}

export function resolveCorrectionReport(
  adminSession: AuthSession,
  reportId: string,
  resolution: 'resolved' | 'dismissed'
): void {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }

  const target = listCorrectionReports().find((r) => r.id === reportId);
  if (!target) {
    throw new AdminActionError('CORRECTION_NOT_FOUND');
  }

  const statusMap = readJson<Record<string, CorrectionResolutionStatus>>(
    CORRECTION_STATUS_KEY,
    {}
  );
  statusMap[reportId] = resolution;
  writeJson(CORRECTION_STATUS_KEY, statusMap);

  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action: resolution === 'resolved' ? 'resolve_correction' : 'dismiss_correction',
    targetId: target.id,
    targetLabel: target.listingName,
    note: target.reason,
  });
}

export function submitUserComplaint(input: {
  reporterEmail?: string;
  subject: string;
  details: string;
}): AdminComplaintRecord {
  const all = readJson<AdminComplaintRecord[]>(ADMIN_COMPLAINTS_KEY, []);
  const item: AdminComplaintRecord = {
    id: generateId(),
    reporterEmail: input.reporterEmail?.trim() || undefined,
    subject: input.subject.trim(),
    details: input.details.trim(),
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  all.unshift(item);
  writeJson(ADMIN_COMPLAINTS_KEY, all);
  return item;
}

export function listComplaints(adminSession: AuthSession): AdminComplaintRecord[] {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  return readJson<AdminComplaintRecord[]>(ADMIN_COMPLAINTS_KEY, []);
}

export function resolveComplaint(
  adminSession: AuthSession,
  complaintId: string,
  status: 'resolved' | 'dismissed'
): void {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  const all = readJson<AdminComplaintRecord[]>(ADMIN_COMPLAINTS_KEY, []);
  const idx = all.findIndex((c) => c.id === complaintId);
  if (idx < 0) {
    throw new AdminActionError('COMPLAINT_NOT_FOUND');
  }
  all[idx] = {
    ...all[idx],
    status,
    resolvedAt: new Date().toISOString(),
  };
  writeJson(ADMIN_COMPLAINTS_KEY, all);

  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action: 'resolve_complaint',
    targetId: complaintId,
    targetLabel: all[idx].subject,
    note: status,
  });
}

export function getAdminAppSettings(): AdminAppSettings {
  return readJson<AdminAppSettings>(ADMIN_APP_SETTINGS_KEY, {
    discoveryOsmEnabled: true,
    medicineOcrEnabled: true,
    maintenanceBanner: '',
  });
}

export function updateAdminAppSettings(
  adminSession: AuthSession,
  settings: AdminAppSettings
): AdminAppSettings {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }
  const next: AdminAppSettings = {
    ...settings,
    maintenanceBanner: settings.maintenanceBanner.trim(),
    updatedAt: new Date().toISOString(),
  };
  writeJson(ADMIN_APP_SETTINGS_KEY, next);
  appendAuditLog({
    adminUserId: adminSession.userId,
    adminName: adminSession.displayName,
    action: 'update_app_settings',
    targetId: 'app-settings',
    targetLabel: 'Global Integration Settings',
  });
  return next;
}

export function getSystemHealthSummary(adminSession: AuthSession): SystemHealthSummary {
  if (adminSession.role !== 'admin') {
    throw new AdminActionError('ADMIN_ROLE_REQUIRED');
  }

  const users = listAllUsersSanitized();
  const doctors = readAllDoctorRecords();
  const corrections = listCorrectionQueue();
  const complaints = listComplaints(adminSession);
  const medicinesRaw = readJson<Array<{ deletedAt?: string }>>(
    `${STORAGE_KEYS.scopedRecordsPrefix}medicines`,
    []
  );
  const reportsRaw = readJson<Array<{ deletedAt?: string }>>(
    `${STORAGE_KEYS.scopedRecordsPrefix}reports`,
    []
  );

  return {
    totalUsers: users.length,
    totalDoctors: doctors.length,
    pendingDoctors: doctors.filter(
      (d) =>
        d.verificationStatus === 'submitted' ||
        d.verificationStatus === 'pending' ||
        d.verificationStatus === 'reviewed' ||
        d.verificationStatus === 'registered' ||
        d.verificationStatus === 'claimed'
    ).length,
    verifiedDoctors: doctors.filter(
      (d) => d.verificationStatus === 'credential_verified'
    ).length,
    pendingCorrections: corrections.filter((c) => c.resolutionStatus === 'pending').length,
    openComplaints: complaints.filter((c) => c.status === 'open').length,
    totalMedicinesCount: medicinesRaw.filter((m) => !m.deletedAt).length,
    totalReportsCount: reportsRaw.filter((r) => !r.deletedAt).length,
  };
}
