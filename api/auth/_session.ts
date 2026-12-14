import crypto from 'node:crypto';
import { parseCookieValue } from '../admin/_shared.js';

export const USER_SESSION_COOKIE = 'medix_user_session';

export interface UserSessionPayload {
  userId: string;
  email: string;
  displayName: string;
  role: 'user' | 'doctor';
  exp: number;
}

function getSessionSecret(
  env: Record<string, string | undefined> = process.env
): string | null {
  const secret =
    env.MEDIVAULT_ADMIN_SECRET?.trim() || env.AUTH_SECRET?.trim() || '';
  return secret.length >= 16 ? secret : null;
}

export function hashUserPassword(password: string, salt?: string): {
  salt: string;
  passwordHash: string;
} {
  const finalSalt = salt || crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto
    .pbkdf2Sync(password, finalSalt, 100_000, 32, 'sha256')
    .toString('hex');
  return { salt: finalSalt, passwordHash };
}

export function verifyUserPassword(
  password: string,
  salt: string,
  expectedHex: string
): boolean {
  if (!password || !salt || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
    return false;
  }
  const derived = crypto
    .pbkdf2Sync(password, salt, 100_000, 32, 'sha256')
    .toString('hex');
  const bufA = Buffer.from(derived, 'utf-8');
  const bufB = Buffer.from(expectedHex.toLowerCase(), 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signUserSessionToken(
  user: Omit<UserSessionPayload, 'exp'>,
  env: Record<string, string | undefined> = process.env,
  ttlSeconds = 7 * 24 * 3600
): string | null {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const payload: UserSessionPayload = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyUserSessionFromCookie(
  cookieHeader: string | undefined,
  env: Record<string, string | undefined> = process.env
): UserSessionPayload | null {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const token = parseCookieValue(cookieHeader, USER_SESSION_COOKIE);
  if (!token || !token.includes('.')) return null;

  const [encoded, sig] = token.split('.');
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  const bufA = Buffer.from(sig, 'utf-8');
  const bufB = Buffer.from(expectedSig, 'utf-8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8')
    ) as Partial<UserSessionPayload>;
    if (
      !parsed.userId ||
      !parsed.email ||
      (parsed.role !== 'user' && parsed.role !== 'doctor') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed as UserSessionPayload;
  } catch {
    return null;
  }
}

export function buildUserSessionCookie(token: string, maxAgeSeconds = 7 * 24 * 3600): string {
  return `${USER_SESSION_COOKIE}=${encodeURIComponent(
    token
  )}; HttpOnly; Path=/; SameSite=Strict; Secure; Max-Age=${maxAgeSeconds}`;
}
