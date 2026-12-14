import { generateId } from '../../core/security/passwordCrypto';
import { readJson, writeJson } from '../../core/storage/localStore';
import {
  REGISTERED_PROVIDERS_KEY,
  RegisteredProviderProfile,
} from '../appointments/appointmentService';
import type { AuthSession } from '../auth/authService';
import { isValidIsoDate } from '../cabinet/medicineService';
import { getLocalIsoDate } from '../reminders/reminderService';
import { getActiveShares, MedicalReportRecord } from '../reports/reportService';

export const DOCTORS_DB_KEY = 'medivault.doctorsDb.v1';

export type DoctorVerificationStatus =
  | 'registered'
  | 'claimed'
  | 'submitted'
  | 'pending'
  | 'reviewed'
  | 'credential_verified'
  | 'rejected';

export function normalizeDoctorStatus(
  status: string | undefined
): DoctorVerificationStatus {
  if (!status || status === 'pending_review') return 'pending';
  if (status === 'verified') return 'credential_verified';
  if (
    status === 'registered' ||
    status === 'claimed' ||
    status === 'submitted' ||
    status === 'pending' ||
    status === 'reviewed' ||
    status === 'credential_verified' ||
    status === 'rejected'
  ) {
    return status;
  }
  return 'pending';
}

export function isDoctorCredentialVerified(status: string | undefined): boolean {
  return normalizeDoctorStatus(status) === 'credential_verified';
}

export interface DoctorQualificationEntry {
  degree: string;
  institution: string;
  year: string;
}

export interface DoctorCertificateDocument {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  isPublic: boolean; // Always false by default (Section 5)
  reviewStatus: 'pending' | 'reviewed' | 'approved' | 'rejected';
  uploadedAt: string;
}

export interface DoctorReviewRecord {
  id: string;
  authorUserId: string;
  authorName: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  source: 'Medix Patient Visit';
  createdAt: string;
}

export interface DoctorAccountRecord {
  id: string;
  ownerUserId: string;
  fullName: string;
  email?: string;
  mobile?: string;
  photoDataUrl?: string;
  specialty: string;
  yearsExperience?: string;
  languages: string[];
  clinicName: string;
  clinicAddress?: string;
  clinicContact?: string;
  websiteUrl?: string;
  mapUrl?: string;
  city: string;
  state?: string;
  country?: string;
  lat?: number;
  lon?: number;
  qualifications: DoctorQualificationEntry[];
  additionalQualifications?: string;
  qualification: string;
  registrationNumber: string;
  registrationCouncil?: string;
  registrationState?: string;
  registrationIssueDate?: string;
  registrationExpiryDate?: string;
  consultationType?: 'in_person' | 'tele' | 'both';
  consultationFee?: string;
  workingDays: string[];
  bookingMethod?: 'medivault' | 'phone' | 'external_url';
  bookingUrl?: string;
  documents: DoctorCertificateDocument[];
  reviews: DoctorReviewRecord[];
  isClaimed?: boolean;
  dataSource: 'Medix Registered Provider';
  credentialNotes?: string;
  verificationStatus: DoctorVerificationStatus;
  reviewedByAdminId?: string;
  reviewedAt?: string;
  reviewNote?: string;
  workingHours: {
    startTime: string;
    endTime: string;
    slotMinutes: number;
  };
  leaveDates: string[];
  manualSlots?: DoctorManualCalendarSlot[];
  createdAt: string;
  updatedAt: string;
}

export interface DoctorManualCalendarSlot {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  status: 'available' | 'blocked';
  note?: string;
}

export interface SharedPatientReportSummary {
  reportId: string;
  title: string;
  category: MedicalReportRecord['category'];
  reportDate: string;
  providerName?: string;
  fileName: string;
  sharedToLabel: string;
  expiresAt?: string;
}

export class DoctorWorkspaceError extends Error {
  readonly code:
    | 'DOCTOR_NOT_FOUND'
    | 'INVALID_TIME_WINDOW'
    | 'INVALID_LEAVE_DATE'
    | 'SELF_REVIEW_FORBIDDEN'
    | 'INVALID_REVIEW';

  constructor(
    code:
      | 'DOCTOR_NOT_FOUND'
      | 'INVALID_TIME_WINDOW'
      | 'INVALID_LEAVE_DATE'
      | 'SELF_REVIEW_FORBIDDEN'
      | 'INVALID_REVIEW'
  ) {
    super(code);
    this.code = code;
  }
}

export const ABDM_HPR_SEARCH_URL = 'https://hpr.abdm.gov.in/';
export const ABDM_HFR_SEARCH_URL = 'https://facility.abdm.gov.in/';

export function readAllDoctorRecords(): DoctorAccountRecord[] {
  return readJson<DoctorAccountRecord[]>(DOCTORS_DB_KEY, []).map((doc) => ({
    ...doc,
    languages: Array.isArray(doc.languages) ? doc.languages : [],
    qualifications: Array.isArray(doc.qualifications) ? doc.qualifications : [],
    workingDays: Array.isArray(doc.workingDays) ? doc.workingDays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    documents: Array.isArray(doc.documents) ? doc.documents : [],
    reviews: Array.isArray(doc.reviews) ? doc.reviews : [],
    leaveDates: Array.isArray(doc.leaveDates) ? doc.leaveDates : [],
    manualSlots: Array.isArray(doc.manualSlots) ? doc.manualSlots : [],
    dataSource: 'Medix Registered Provider',
    verificationStatus: normalizeDoctorStatus(doc.verificationStatus),
  }));
}

export function syncDoctorsToProviderDirectory(doctors: DoctorAccountRecord[]): void {
  const existingExternal = readJson<RegisteredProviderProfile[]>(
    REGISTERED_PROVIDERS_KEY,
    []
  ).filter((p) => !doctors.some((d) => d.id === p.id));

  const projected: RegisteredProviderProfile[] = doctors.map((doc) => ({
    id: doc.id,
    ownerUserId: doc.ownerUserId,
    fullName: doc.fullName,
    photoDataUrl: doc.photoDataUrl,
    specialty: doc.specialty || 'General Medicine',
    yearsExperience: doc.yearsExperience,
    languages: doc.languages,
    clinicName: doc.clinicName || 'Clinic',
    clinicAddress: doc.clinicAddress,
    clinicContact: doc.clinicContact || doc.mobile,
    email: doc.email,
    websiteUrl: doc.websiteUrl,
    mapUrl: doc.mapUrl,
    city: doc.city || 'City',
    lat: doc.lat,
    lon: doc.lon,
    qualification: doc.qualification,
    qualifications: doc.qualifications,
    registrationNumber: doc.registrationNumber,
    registrationCouncil: doc.registrationCouncil,
    consultationType: doc.consultationType,
    consultationFee: doc.consultationFee,
    workingDays: doc.workingDays,
    bookingMethod: doc.bookingMethod,
    bookingUrl: doc.bookingUrl,
    publicDocuments: (doc.documents ?? []).filter((d) => d.isPublic),
    reviews: doc.reviews ?? [],
    isClaimed: doc.isClaimed,
    verificationStatus: normalizeDoctorStatus(doc.verificationStatus),
    workingHours: doc.workingHours,
    leaveDates: doc.leaveDates,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }));

  writeJson(REGISTERED_PROVIDERS_KEY, [...existingExternal, ...projected]);

  if (typeof fetch === 'function' && doctors.length > 0) {
    for (const doc of doctors) {
      void fetch('/api/doctors/directory', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: doc.id,
          fullName: doc.fullName,
          specialty: doc.specialty,
          clinicName: doc.clinicName,
          clinicAddress: doc.clinicAddress,
          city: doc.city,
          lat: doc.lat,
          lon: doc.lon,
          clinicContact: doc.clinicContact || doc.mobile,
          email: doc.email,
        }),
      }).catch(() => {
        // Graceful no-op when offline or in local-only mode
      });
    }
  }
}

export function getDoctorByOwnerUserId(ownerUserId: string): DoctorAccountRecord | null {
  return readAllDoctorRecords().find((d) => d.ownerUserId === ownerUserId) ?? null;
}

export function ensureDoctorProfile(
  ownerUserId: string,
  fullName: string,
  email?: string,
  mobile?: string
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const existing = all.find((d) => d.ownerUserId === ownerUserId);
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const record: DoctorAccountRecord = {
    id: generateId(),
    ownerUserId,
    fullName: fullName.trim(),
    email,
    mobile,
    specialty: '',
    languages: [],
    clinicName: '',
    city: '',
    qualifications: [],
    registrationNumber: '',
    qualification: '',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    documents: [],
    reviews: [],
    isClaimed: true,
    dataSource: 'Medix Registered Provider',
    verificationStatus: 'registered', // Never self-verified
    workingHours: {
      startTime: '09:00',
      endTime: '17:00',
      slotMinutes: 30,
    },
    leaveDates: [],
    createdAt: now,
    updatedAt: now,
  };

  all.push(record);
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return record;
}

export interface DoctorProfileUpdateInput {
  fullName?: string;
  mobile?: string;
  photoDataUrl?: string;
  specialty: string;
  yearsExperience?: string;
  languages?: string[];
  clinicName: string;
  clinicAddress?: string;
  clinicContact?: string;
  websiteUrl?: string;
  mapUrl?: string;
  city: string;
  state?: string;
  country?: string;
  qualifications?: DoctorQualificationEntry[];
  additionalQualifications?: string;
  registrationNumber: string;
  registrationCouncil?: string;
  registrationState?: string;
  registrationIssueDate?: string;
  registrationExpiryDate?: string;
  qualification: string;
  consultationType?: 'in_person' | 'tele' | 'both';
  consultationFee?: string;
  workingDays?: string[];
  bookingMethod?: 'medivault' | 'phone' | 'external_url';
  bookingUrl?: string;
  credentialNotes?: string;
  startTime: string;
  endTime: string;
  slotMinutes?: number;
  submitForReview?: boolean;
  documents?: DoctorCertificateDocument[];
}

export function updateDoctorWorkspaceProfile(
  ownerUserId: string,
  updates: DoctorProfileUpdateInput
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const start = updates.startTime.trim();
  const end = updates.endTime.trim();
  if (
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) ||
    start >= end
  ) {
    throw new DoctorWorkspaceError('INVALID_TIME_WINDOW');
  }

  const current = all[index];
  const nextReg = updates.registrationNumber.trim();
  const nextQual = updates.qualification.trim();
  const credentialsChanged =
    nextReg !== current.registrationNumber || nextQual !== current.qualification;

  // Editing verified registration credentials requires fresh Admin re-review;
  // submitting signup wizard sets 'submitted' (pending Admin review), never verified.
  let nextStatus: DoctorVerificationStatus = normalizeDoctorStatus(current.verificationStatus);
  if (credentialsChanged && nextStatus === 'credential_verified') {
    nextStatus = 'pending';
  } else if (
    updates.submitForReview &&
    (nextStatus === 'registered' || nextStatus === 'claimed' || nextStatus === 'rejected')
  ) {
    nextStatus = 'submitted';
  }

  const updated: DoctorAccountRecord = {
    ...current,
    fullName: updates.fullName?.trim() || current.fullName,
    mobile: updates.mobile?.trim() || current.mobile,
    photoDataUrl: updates.photoDataUrl ?? current.photoDataUrl,
    specialty: updates.specialty.trim(),
    yearsExperience: updates.yearsExperience?.trim() || current.yearsExperience,
    languages: updates.languages ?? current.languages,
    clinicName: updates.clinicName.trim(),
    clinicAddress: updates.clinicAddress?.trim() || current.clinicAddress,
    clinicContact: updates.clinicContact?.trim() || current.clinicContact,
    websiteUrl: updates.websiteUrl?.trim() || current.websiteUrl,
    mapUrl: updates.mapUrl?.trim() || current.mapUrl,
    city: updates.city.trim(),
    state: updates.state?.trim() || current.state,
    country: updates.country?.trim() || current.country,
    qualifications: updates.qualifications ?? current.qualifications,
    additionalQualifications:
      updates.additionalQualifications?.trim() || current.additionalQualifications,
    registrationNumber: nextReg,
    registrationCouncil: updates.registrationCouncil?.trim() || current.registrationCouncil,
    registrationState: updates.registrationState?.trim() || current.registrationState,
    registrationIssueDate:
      updates.registrationIssueDate?.trim() || current.registrationIssueDate,
    registrationExpiryDate:
      updates.registrationExpiryDate?.trim() || current.registrationExpiryDate,
    qualification: nextQual,
    consultationType: updates.consultationType ?? current.consultationType,
    consultationFee: updates.consultationFee?.trim() || current.consultationFee,
    workingDays: updates.workingDays ?? current.workingDays,
    bookingMethod: updates.bookingMethod ?? current.bookingMethod,
    bookingUrl: updates.bookingUrl?.trim() || current.bookingUrl,
    documents: updates.documents ?? current.documents,
    credentialNotes: updates.credentialNotes?.trim() || undefined,
    verificationStatus: nextStatus,
    workingHours: {
      startTime: start,
      endTime: end,
      slotMinutes: updates.slotMinutes ?? current.workingHours.slotMinutes,
    },
    updatedAt: new Date().toISOString(),
  };

  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function addDoctorCertificateDocument(
  ownerUserId: string,
  input: {
    title: string;
    fileName: string;
    mimeType: string;
    dataUrl: string;
    isPublic?: boolean;
  }
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const docEntry: DoctorCertificateDocument = {
    id: generateId(),
    title: input.title.trim() || input.fileName,
    fileName: input.fileName,
    mimeType: input.mimeType,
    dataUrl: input.dataUrl,
    isPublic: Boolean(input.isPublic), // Defaults to private (false) unless chosen by doctor
    reviewStatus: 'pending',
    uploadedAt: new Date().toISOString(),
  };

  const nextStatus: DoctorVerificationStatus =
    current.verificationStatus === 'registered' || current.verificationStatus === 'claimed'
      ? 'submitted'
      : current.verificationStatus;

  const updated: DoctorAccountRecord = {
    ...current,
    documents: [...current.documents, docEntry],
    verificationStatus: nextStatus,
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function toggleDoctorDocumentVisibility(
  ownerUserId: string,
  documentId: string,
  isPublic: boolean
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const updated: DoctorAccountRecord = {
    ...current,
    documents: current.documents.map((doc) =>
      doc.id === documentId ? { ...doc, isPublic } : doc
    ),
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

/**
 * Adds a patient review to a doctor profile.
 * Strictly forbids doctors from rating or reviewing themselves.
 */
export function submitDoctorPatientReview(
  reviewerSession: AuthSession,
  doctorId: string,
  rating: 1 | 2 | 3 | 4 | 5,
  comment: string
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.id === doctorId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }
  const target = all[index];
  if (reviewerSession.role !== 'user' || reviewerSession.userId === target.ownerUserId) {
    throw new DoctorWorkspaceError('SELF_REVIEW_FORBIDDEN');
  }
  const trimmedComment = comment.trim();
  if (!trimmedComment || rating < 1 || rating > 5) {
    throw new DoctorWorkspaceError('INVALID_REVIEW');
  }

  const review: DoctorReviewRecord = {
    id: generateId(),
    authorUserId: reviewerSession.userId,
    authorName: reviewerSession.displayName,
    rating,
    comment: trimmedComment,
    source: 'Medix Patient Visit',
    createdAt: new Date().toISOString(),
  };

  const updated: DoctorAccountRecord = {
    ...target,
    reviews: [review, ...target.reviews],
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function addDoctorLeaveDate(ownerUserId: string, leaveDate: string): DoctorAccountRecord {
  const trimmed = leaveDate.trim();
  if (!isValidIsoDate(trimmed)) {
    throw new DoctorWorkspaceError('INVALID_LEAVE_DATE');
  }

  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const nextDates = current.leaveDates.includes(trimmed)
    ? current.leaveDates
    : [...current.leaveDates, trimmed].sort();

  const updated: DoctorAccountRecord = {
    ...current,
    leaveDates: nextDates,
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function removeDoctorLeaveDate(ownerUserId: string, leaveDate: string): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const updated: DoctorAccountRecord = {
    ...current,
    leaveDates: current.leaveDates.filter((d) => d !== leaveDate),
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function updateDoctorPhoto(
  ownerUserId: string,
  photoDataUrl?: string
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const updated: DoctorAccountRecord = {
    ...all[index],
    photoDataUrl,
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function upsertDoctorManualSlot(
  ownerUserId: string,
  input: {
    date: string;
    time: string;
    status: 'available' | 'blocked';
    note?: string;
  }
): DoctorAccountRecord {
  const date = input.date.trim();
  const time = input.time.trim();
  if (!isValidIsoDate(date)) {
    throw new DoctorWorkspaceError('INVALID_LEAVE_DATE');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new DoctorWorkspaceError('INVALID_TIME_WINDOW');
  }

  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const existingSlots = Array.isArray(current.manualSlots) ? [...current.manualSlots] : [];
  const slotIdx = existingSlots.findIndex((s) => s.date === date && s.time === time);
  const slotEntry: DoctorManualCalendarSlot = {
    id: slotIdx >= 0 ? existingSlots[slotIdx].id : generateId(),
    date,
    time,
    status: input.status,
    note: input.note?.trim() || undefined,
  };
  if (slotIdx >= 0) {
    existingSlots[slotIdx] = slotEntry;
  } else {
    existingSlots.push(slotEntry);
  }
  existingSlots.sort((a, b) => `${a.date}-${a.time}`.localeCompare(`${b.date}-${b.time}`));

  const updated: DoctorAccountRecord = {
    ...current,
    manualSlots: existingSlots,
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

export function removeDoctorManualSlot(
  ownerUserId: string,
  slotId: string
): DoctorAccountRecord {
  const all = readAllDoctorRecords();
  const index = all.findIndex((d) => d.ownerUserId === ownerUserId);
  if (index < 0) {
    throw new DoctorWorkspaceError('DOCTOR_NOT_FOUND');
  }

  const current = all[index];
  const updated: DoctorAccountRecord = {
    ...current,
    manualSlots: (current.manualSlots ?? []).filter((s) => s.id !== slotId),
    updatedAt: new Date().toISOString(),
  };
  all[index] = updated;
  writeJson(DOCTORS_DB_KEY, all);
  syncDoctorsToProviderDirectory(all);
  return updated;
}

/**
 * Returns ONLY patient medical reports that have an active, non-revoked,
 * non-expired consent share grant explicitly naming this doctor.
 */
export function listSharedReportsForDoctor(
  doctor: Pick<DoctorAccountRecord, 'id' | 'fullName'>,
  todayIso: string = getLocalIsoDate()
): SharedPatientReportSummary[] {
  const allReports = readJson<MedicalReportRecord[]>('medivault.records.v1.reports', []);
  const doctorNameLower = doctor.fullName.trim().toLowerCase();
  const results: SharedPatientReportSummary[] = [];

  for (const report of allReports) {
    if (report.deletedAt) continue;
    const activeGrants = getActiveShares(report, todayIso);
    const matchingGrant = activeGrants.find((g) => {
      const targetLower = g.recipientLabel.trim().toLowerCase();
      return (
        targetLower === doctorNameLower ||
        targetLower === doctor.id.toLowerCase() ||
        (doctorNameLower.length >= 3 && targetLower.includes(doctorNameLower))
      );
    });

    if (matchingGrant) {
      results.push({
        reportId: report.id,
        title: report.title,
        category: report.category,
        reportDate: report.reportDate,
        providerName: report.providerName,
        fileName: report.fileName,
        sharedToLabel: matchingGrant.recipientLabel,
        expiresAt: matchingGrant.expiresAt,
      });
    }
  }

  return results.sort((a, b) => b.reportDate.localeCompare(a.reportDate));
}
