import {
  generateId,
  generateSalt,
  hashPassword,
  verifyPassword,
} from '../../core/security/passwordCrypto';
import {
  clearAllAccountAndHealthData,
  readJson,
  removeKey,
  STORAGE_KEYS,
  writeJson,
} from '../../core/storage/localStore';
import { ensureAdminRecord } from '../admin/adminService';
import { ensureDoctorProfile } from '../doctor/doctorService';
import { ensurePrimaryProfile } from '../family/familyService';
import {
  clearAuthSnapshotDb,
  loadAuthSnapshotFromDb,
  saveAuthSnapshotToDb,
} from './authPersistence';

export type AccountRole = 'user' | 'doctor' | 'admin';
export const PUBLIC_SIGNUP_ROLES: readonly ('user' | 'doctor')[] = ['user', 'doctor'];

export interface UserProfileDetails {
  email?: string;
  mobile?: string;
  photoDataUrl?: string;
  dob?: string;
  gender?: 'female' | 'male' | 'other' | 'prefer_not_to_say' | '';
  bloodGroup?: string;
  city?: string;
  state?: string;
  country?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  updatedAt?: string;
}

export interface StoredUserRecord {
  id: string;
  email: string;
  displayName: string;
  mobile?: string;
  role: AccountRole;
  profileDetails?: UserProfileDetails;
  disabled?: boolean;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

export interface AuthSession {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  role: AccountRole;
  issuedAt: string;
}

export type AuthErrorCode =
  | 'NAME_REQUIRED'
  | 'EMAIL_INVALID'
  | 'MOBILE_INVALID'
  | 'PASSWORD_TOO_SHORT'
  | 'EMAIL_ALREADY_EXISTS'
  | 'INVALID_CREDENTIALS'
  | 'ROLE_MISMATCH'
  | 'ADMIN_SIGNUP_FORBIDDEN'
  | 'ACCOUNT_DISABLED';

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode) {
    super(code);
    this.code = code;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_PATTERN = /^\+?[0-9\s-]{7,18}$/;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function listAllUsersSanitized(): Array<
  Pick<StoredUserRecord, 'id' | 'email' | 'displayName' | 'mobile' | 'role' | 'disabled' | 'createdAt'>
> {
  return readAllUsers().map((u) => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    mobile: u.mobile,
    role: u.role,
    disabled: u.disabled,
    createdAt: u.createdAt,
  }));
}

export function setUserDisabledState(userId: string, disabled: boolean): void {
  const users = readAllUsers();
  const idx = users.findIndex((u) => u.id === userId);
  if (idx < 0) return;
  users[idx] = { ...users[idx], disabled };
  persistUsersAndMirror(users, readJson<AuthSession | null>(STORAGE_KEYS.session, null));
}

function readAllUsers(): StoredUserRecord[] {
  return readJson<StoredUserRecord[]>(STORAGE_KEYS.users, []);
}

function persistUsersAndMirror(users: StoredUserRecord[], session: AuthSession | null): void {
  try {
    writeJson(STORAGE_KEYS.users, users);
  } catch {
    const compactUsers = users.map((u) =>
      u.profileDetails?.photoDataUrl
        ? { ...u, profileDetails: { ...u.profileDetails, photoDataUrl: undefined } }
        : u
    );
    writeJson(STORAGE_KEYS.users, compactUsers);
  }
  void saveAuthSnapshotToDb({
    users,
    session,
    onboardingCompleted: hasCompletedOnboarding(),
    updatedAt: new Date().toISOString(),
  });
}

function ensureRoleWorkspace(user: StoredUserRecord): void {
  if (user.role === 'doctor') {
    ensureDoctorProfile(user.id, user.displayName, user.email, user.mobile);
  } else if (user.role === 'admin') {
    ensureAdminRecord(user.id, user.displayName);
  } else {
    ensurePrimaryProfile(user.id, user.displayName);
  }
}

async function issueSessionAndPersist(
  user: StoredUserRecord,
  allUsers: StoredUserRecord[]
): Promise<AuthSession> {
  const session: AuthSession = {
    sessionId: generateId(),
    userId: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role ?? 'user',
    issuedAt: new Date().toISOString(),
  };
  writeJson(STORAGE_KEYS.session, session);
  writeJson(STORAGE_KEYS.onboardingCompleted, true);
  await saveAuthSnapshotToDb({
    users: allUsers,
    session,
    onboardingCompleted: true,
    updatedAt: new Date().toISOString(),
  });
  return session;
}

export async function registerAccount(input: {
  displayName: string;
  email: string;
  mobile?: string;
  password: string;
  role?: AccountRole;
  profileDetails?: UserProfileDetails;
}): Promise<AuthSession> {
  const displayName = input.displayName.trim();
  const email = normalizeEmail(input.email);
  const mobile = input.mobile?.trim() || undefined;
  const password = input.password;
  const role: AccountRole = input.role ?? 'user';

  // Section 4 & 11: Public Admin signup is strictly forbidden.
  if (role === 'admin') {
    throw new AuthError('ADMIN_SIGNUP_FORBIDDEN');
  }
  if (!displayName) {
    throw new AuthError('NAME_REQUIRED');
  }
  if (!EMAIL_PATTERN.test(email)) {
    throw new AuthError('EMAIL_INVALID');
  }
  if (mobile && !MOBILE_PATTERN.test(mobile)) {
    throw new AuthError('MOBILE_INVALID');
  }
  if (password.length < 6) {
    throw new AuthError('PASSWORD_TOO_SHORT');
  }

  let users = readAllUsers();
  if (users.length === 0) {
    const dbSnap = await loadAuthSnapshotFromDb();
    if (dbSnap && Array.isArray(dbSnap.users) && dbSnap.users.length > 0) {
      users = dbSnap.users;
    }
  }
  if (users.some((u) => u.email === email)) {
    throw new AuthError('EMAIL_ALREADY_EXISTS');
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);

  const newUser: StoredUserRecord = {
    id: generateId(),
    email,
    displayName,
    mobile,
    role,
    profileDetails: {
      ...input.profileDetails,
      mobile,
      updatedAt: new Date().toISOString(),
    },
    createdAt: new Date().toISOString(),
    passwordHash,
    salt,
  };

  users.push(newUser);
  persistUsersAndMirror(users, null);

  if (typeof fetch === 'function') {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName,
          email,
          mobile,
          password,
          role,
        }),
      });
      if (res.status === 409) {
        throw new AuthError('EMAIL_ALREADY_EXISTS');
      }
      if (res.status === 403) {
        throw new AuthError('ADMIN_SIGNUP_FORBIDDEN');
      }
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      // Graceful offline/local fallback
    }
  }

  ensureRoleWorkspace(newUser);
  return issueSessionAndPersist(newUser, users);
}

export async function signInAccount(input: {
  email: string;
  password: string;
  expectedRole?: AccountRole;
}): Promise<AuthSession> {
  const email = normalizeEmail(input.email);
  const password = input.password;

  if (!EMAIL_PATTERN.test(email)) {
    throw new AuthError('EMAIL_INVALID');
  }
  if (!password) {
    throw new AuthError('INVALID_CREDENTIALS');
  }

  let users = readAllUsers();

  // Try server-side Vercel Postgres login first so accounts created on another device work anywhere
  if (typeof fetch === 'function') {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        const remote = (await res.json()) as {
          userId?: string;
          email?: string;
          displayName?: string;
          role?: AccountRole;
        };
        if (
          remote &&
          typeof remote.userId === 'string' &&
          typeof remote.email === 'string' &&
          (remote.role === 'user' || remote.role === 'doctor')
        ) {
          const userRole: AccountRole = remote.role;
          if (input.expectedRole && userRole !== input.expectedRole) {
            throw new AuthError('ROLE_MISMATCH');
          }
          let localUser = users.find((u) => u.email === email);
          if (!localUser) {
            const salt = generateSalt();
            const passwordHash = await hashPassword(password, salt);
            localUser = {
              id: remote.userId,
              email: remote.email,
              displayName: remote.displayName || remote.email,
              role: userRole,
              createdAt: new Date().toISOString(),
              passwordHash,
              salt,
            };
            users = [...users, localUser];
            persistUsersAndMirror(users, null);
          }
          ensureRoleWorkspace({ ...localUser, role: userRole });
          return issueSessionAndPersist({ ...localUser, role: userRole }, users);
        }
      }
      if (res.status === 401) {
        throw new AuthError('INVALID_CREDENTIALS');
      }
      if (res.status === 403) {
        throw new AuthError('ACCOUNT_DISABLED');
      }
      // 404 / 503 (DB not configured / offline) -> fall back to local device credentials
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      // Network error -> fall back to local device credentials
    }
  }

  if (!users.some((u) => u.email === email)) {
    const dbSnap = await loadAuthSnapshotFromDb();
    if (dbSnap && Array.isArray(dbSnap.users) && dbSnap.users.length > 0) {
      users = dbSnap.users;
      persistUsersAndMirror(users, readJson<AuthSession | null>(STORAGE_KEYS.session, null));
    }
  }

  const user = users.find((u) => u.email === email);
  if (!user) {
    throw new AuthError('INVALID_CREDENTIALS');
  }
  if (user.disabled) {
    throw new AuthError('ACCOUNT_DISABLED');
  }

  const matches = await verifyPassword(password, user.salt, user.passwordHash);
  if (!matches) {
    throw new AuthError('INVALID_CREDENTIALS');
  }

  const userRole: AccountRole = user.role ?? 'user';
  if (input.expectedRole && userRole !== input.expectedRole) {
    throw new AuthError('ROLE_MISMATCH');
  }

  ensureRoleWorkspace({ ...user, role: userRole });
  return issueSessionAndPersist({ ...user, role: userRole }, users);
}

// Only holds an admin sessionId verified during this JS runtime via /api/admin/auth or /api/admin/session.
// Prevents forging AdminDashboard access via localStorage manipulation across page reloads.
let verifiedAdminSessionIdInMemory: string | null = null;

/**
 * Issues an admin session ONLY after server-side owner allowlist verification succeeds.
 * Never accepts unverified client role upgrades.
 */
export function establishVerifiedAdminSession(input: {
  email: string;
  displayName?: string;
}): AuthSession {
  const email = normalizeEmail(input.email);
  const displayName = input.displayName?.trim() || 'Medix Owner';
  const userId = `owner:${email}`;
  ensureAdminRecord(userId, displayName);
  const session: AuthSession = {
    sessionId: generateId(),
    userId,
    email,
    displayName,
    role: 'admin',
    issuedAt: new Date().toISOString(),
  };
  verifiedAdminSessionIdInMemory = session.sessionId;
  writeJson(STORAGE_KEYS.session, session);
  writeJson(STORAGE_KEYS.onboardingCompleted, true);
  return session;
}

export function hasStoredPendingAdminSession(): boolean {
  const session = readJson<AuthSession | null>(STORAGE_KEYS.session, null);
  return Boolean(session && session.role === 'admin' && session.userId?.startsWith('owner:'));
}

export async function verifyServerAdminSession(): Promise<AuthSession | null> {
  try {
    const res = await fetch('/api/admin/session', {
      method: 'GET',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      verifiedAdminSessionIdInMemory = null;
      if (hasStoredPendingAdminSession()) {
        removeKey(STORAGE_KEYS.session);
      }
      return null;
    }
    const data = (await res.json()) as {
      authorized?: boolean;
      email?: string;
      role?: string;
    };
    if (data.authorized && data.role === 'admin' && data.email) {
      return establishVerifiedAdminSession({ email: data.email });
    }
  } catch {
    // Fail closed if server session cannot be verified
  }
  verifiedAdminSessionIdInMemory = null;
  if (hasStoredPendingAdminSession()) {
    removeKey(STORAGE_KEYS.session);
  }
  return null;
}

export function getUserProfileDetails(userId: string): UserProfileDetails {
  const user = readAllUsers().find((u) => u.id === userId);
  if (!user) return {};
  return {
    mobile: user.mobile,
    ...user.profileDetails,
  };
}

export function updateUserProfileDetails(
  userId: string,
  updates: UserProfileDetails & { displayName?: string }
): UserProfileDetails {
  const users = readAllUsers();
  const idx = users.findIndex((u) => u.id === userId);
  if (idx < 0) return {};

  const mobile = updates.mobile?.trim() || undefined;
  if (mobile && !MOBILE_PATTERN.test(mobile)) {
    throw new AuthError('MOBILE_INVALID');
  }

  const nextDetails: UserProfileDetails = {
    ...users[idx].profileDetails,
    ...updates,
    mobile,
    updatedAt: new Date().toISOString(),
  };
  const nextName = updates.displayName?.trim() || users[idx].displayName;
  users[idx] = {
    ...users[idx],
    displayName: nextName,
    mobile,
    profileDetails: nextDetails,
  };
  persistUsersAndMirror(users, readJson<AuthSession | null>(STORAGE_KEYS.session, null));
  return nextDetails;
}

export async function hydratePersistentAuth(): Promise<AuthSession | null> {
  const snapshot = await loadAuthSnapshotFromDb();
  if (!snapshot) return null;

  if (Array.isArray(snapshot.users) && snapshot.users.length > 0 && readAllUsers().length === 0) {
    try {
      writeJson(STORAGE_KEYS.users, snapshot.users);
    } catch {
      // Already safe inside IndexedDB
    }
  }
  if (snapshot.onboardingCompleted && !hasCompletedOnboarding()) {
    writeJson(STORAGE_KEYS.onboardingCompleted, true);
  }

  const restored = restoreSession();
  if (restored) return restored;

  const snapSession = snapshot.session;
  if (!snapSession || snapSession.role === 'admin' || snapSession.userId.startsWith('owner:')) {
    return null;
  }

  const users = readAllUsers().length > 0 ? readAllUsers() : snapshot.users;
  const owner = users.find((u) => u.id === snapSession.userId);
  if (!owner || owner.disabled) return null;

  const role: AccountRole = owner.role ?? snapSession.role ?? 'user';
  const validSession: AuthSession = { ...snapSession, role };
  writeJson(STORAGE_KEYS.session, validSession);
  writeJson(STORAGE_KEYS.onboardingCompleted, true);
  ensureRoleWorkspace({ ...owner, role });
  return validSession;
}

export function restoreSession(): AuthSession | null {
  const session = readJson<AuthSession | null>(STORAGE_KEYS.session, null);
  if (!session) return null;

  if (session.role === 'admin' || session.userId.startsWith('owner:')) {
    // Reject forged or unverified localStorage admin records across reloads until server cookie re-verifies
    if (
      session.role === 'admin' &&
      session.userId.startsWith('owner:') &&
      verifiedAdminSessionIdInMemory !== null &&
      verifiedAdminSessionIdInMemory === session.sessionId
    ) {
      ensureAdminRecord(session.userId, session.displayName);
      return session;
    }
    return null;
  }

  const users = readAllUsers();
  const owner = users.find((u) => u.id === session.userId);
  if (!owner || owner.disabled) {
    removeKey(STORAGE_KEYS.session);
    return null;
  }

  const role: AccountRole = owner.role ?? session.role ?? 'user';
  ensureRoleWorkspace({ ...owner, role });
  return { ...session, role };
}

export function signOutAccount(): void {
  verifiedAdminSessionIdInMemory = null;
  removeKey(STORAGE_KEYS.session);
  if (typeof fetch === 'function') {
    void fetch('/api/auth/session', {
      method: 'DELETE',
      credentials: 'same-origin',
    }).catch(() => {
      // Graceful offline/local fallback
    });
  }
  void saveAuthSnapshotToDb({
    users: readAllUsers(),
    session: null,
    onboardingCompleted: hasCompletedOnboarding(),
    updatedAt: new Date().toISOString(),
  });
}

export function resetAllLocalDeviceData(): void {
  verifiedAdminSessionIdInMemory = null;
  clearAllAccountAndHealthData();
  void clearAuthSnapshotDb();
}

export function hasCompletedOnboarding(): boolean {
  return readJson<boolean>(STORAGE_KEYS.onboardingCompleted, false);
}
