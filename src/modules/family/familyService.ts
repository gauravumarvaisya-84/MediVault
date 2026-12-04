import { generateId } from '../../core/security/passwordCrypto';
import { readJson, STORAGE_KEYS, writeJson } from '../../core/storage/localStore';
import { deleteAllAppointmentsForProfile } from '../appointments/appointmentService';
import { deleteAllMedicinesForProfile } from '../cabinet/medicineService';
import { deleteAllChatMessagesForProfile } from '../chat/chatService';
import {
  deleteAllDailyMedicationSchedulesForProfile,
  deleteAllRemindersForProfile,
} from '../reminders/reminderService';
import { deleteAllReportsForProfile } from '../reports/reportService';

export type FamilyRelationship = 'self' | 'parent' | 'spouse' | 'child' | 'sibling' | 'other';
export type ProfileAccessRole = 'owner_managed' | 'read_only' | 'co_manager';

export interface FamilyProfile {
  id: string;
  ownerUserId: string;
  fullName: string;
  relationship: FamilyRelationship;
  isPrimary: boolean;
  birthYear?: string;
  accessRole: ProfileAccessRole;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFamilyProfileInput {
  fullName: string;
  relationship: FamilyRelationship;
  birthYear?: string;
  accessRole?: ProfileAccessRole;
}

export type FamilyValidationErrorCode =
  | 'MEMBER_NAME_REQUIRED'
  | 'BIRTH_YEAR_INVALID'
  | 'PROFILE_NOT_FOUND'
  | 'CANNOT_DELETE_PRIMARY';

export class FamilyProfileError extends Error {
  readonly code: FamilyValidationErrorCode;

  constructor(code: FamilyValidationErrorCode) {
    super(code);
    this.code = code;
  }
}

function readAllProfiles(): FamilyProfile[] {
  return readJson<FamilyProfile[]>(STORAGE_KEYS.profiles, []);
}

function writeAllProfiles(profiles: FamilyProfile[]): void {
  writeJson(STORAGE_KEYS.profiles, profiles);
}

export function listProfilesForUser(ownerUserId: string): FamilyProfile[] {
  return readAllProfiles().filter((p) => p.ownerUserId === ownerUserId);
}

export function ensurePrimaryProfile(ownerUserId: string, fullName: string): FamilyProfile {
  const existing = listProfilesForUser(ownerUserId);
  const primary = existing.find((p) => p.isPrimary);
  if (primary) {
    return primary;
  }

  const now = new Date().toISOString();
  const profile: FamilyProfile = {
    id: generateId(),
    ownerUserId,
    fullName: fullName.trim(),
    relationship: 'self',
    isPrimary: true,
    accessRole: 'owner_managed',
    createdAt: now,
    updatedAt: now,
  };

  const all = readAllProfiles();
  all.push(profile);
  writeAllProfiles(all);
  setActiveProfileId(ownerUserId, profile.id);
  return profile;
}

export function createDependentProfile(
  ownerUserId: string,
  input: CreateFamilyProfileInput
): FamilyProfile {
  const trimmedName = input.fullName.trim();
  if (!trimmedName) {
    throw new FamilyProfileError('MEMBER_NAME_REQUIRED');
  }

  const trimmedYear = input.birthYear?.trim();
  if (trimmedYear && !/^(19|20)\d{2}$/.test(trimmedYear)) {
    throw new FamilyProfileError('BIRTH_YEAR_INVALID');
  }

  const now = new Date().toISOString();
  const profile: FamilyProfile = {
    id: generateId(),
    ownerUserId,
    fullName: trimmedName,
    relationship: input.relationship,
    isPrimary: false,
    birthYear: trimmedYear || undefined,
    accessRole: input.accessRole ?? 'owner_managed',
    createdAt: now,
    updatedAt: now,
  };

  const all = readAllProfiles();
  all.push(profile);
  writeAllProfiles(all);
  return profile;
}

export function deleteDependentProfile(ownerUserId: string, profileId: string): void {
  const all = readAllProfiles();
  const target = all.find((p) => p.id === profileId && p.ownerUserId === ownerUserId);
  if (!target) {
    throw new FamilyProfileError('PROFILE_NOT_FOUND');
  }
  if (target.isPrimary) {
    throw new FamilyProfileError('CANNOT_DELETE_PRIMARY');
  }

  const next = all.filter((p) => !(p.id === profileId && p.ownerUserId === ownerUserId));
  writeAllProfiles(next);
  deleteAllMedicinesForProfile(ownerUserId, profileId);
  deleteAllRemindersForProfile(ownerUserId, profileId);
  deleteAllDailyMedicationSchedulesForProfile(ownerUserId, profileId);
  deleteAllChatMessagesForProfile(ownerUserId, profileId);
  deleteAllAppointmentsForProfile(ownerUserId, profileId);
  void deleteAllReportsForProfile(ownerUserId, profileId);

  const activeId = getActiveProfileId(ownerUserId);
  if (activeId === profileId) {
    const fallback = next.find((p) => p.ownerUserId === ownerUserId && p.isPrimary);
    if (fallback) {
      setActiveProfileId(ownerUserId, fallback.id);
    }
  }
}

export function getActiveProfileId(ownerUserId: string): string | null {
  const map = readJson<Record<string, string>>(STORAGE_KEYS.activeProfileByUser, {});
  const candidateId = map[ownerUserId];
  const userProfiles = listProfilesForUser(ownerUserId);

  if (candidateId && userProfiles.some((p) => p.id === candidateId)) {
    return candidateId;
  }

  const primary = userProfiles.find((p) => p.isPrimary) ?? userProfiles[0];
  return primary ? primary.id : null;
}

export function setActiveProfileId(ownerUserId: string, profileId: string): FamilyProfile {
  const userProfiles = listProfilesForUser(ownerUserId);
  const target = userProfiles.find((p) => p.id === profileId);
  if (!target) {
    throw new FamilyProfileError('PROFILE_NOT_FOUND');
  }

  const map = readJson<Record<string, string>>(STORAGE_KEYS.activeProfileByUser, {});
  map[ownerUserId] = target.id;
  writeJson(STORAGE_KEYS.activeProfileByUser, map);
  return target;
}
