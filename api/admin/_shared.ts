import crypto from 'node:crypto';

export interface OwnerEnvConfig {
  ownerEmail: string;
  adminSecret: string;
  ownerPasswordHash?: string; // format: "<salt>:<sha256_hex>" or scrypt
  ownerPasswordPlain?: string;
}

export function readOwnerEnvConfig(
  env: Record<string, string | undefined> = process.env
): OwnerEnvConfig | null {
  const ownerEmail = env.MEDIVAULT_OWNER_EMAIL?.trim().toLowerCase();
  const adminSecret = env.MEDIVAULT_ADMIN_SECRET?.trim();
  const ownerPasswordHash = env.MEDIVAULT_OWNER_PASSWORD_HASH?.trim();
  const ownerPasswordPlain = env.MEDIVAULT_OWNER_PASSWORD?.trim();

  if (!ownerEmail || !adminSecret || (!ownerPasswordHash && !ownerPasswordPlain)) {
    return null;
  }

  return {
    ownerEmail,
    adminSecret,
    ownerPasswordHash,
    ownerPasswordPlain,
  };
}

function timingSafeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyOwnerPassword(password: string, config: OwnerEnvConfig): boolean {
  if (config.ownerPasswordHash && config.ownerPasswordHash.includes(':')) {
    const parts = config.ownerPasswordHash.split(':');
    if (parts.length !== 2) return false;
    const [salt, expectedHex] = parts;
    if (!salt || !expectedHex || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
      return false;
    }
    const derived = crypto
      .pbkdf2Sync(password, salt, 100_000, 32, 'sha256')
      .toString('hex');
    return timingSafeEqualText(derived, expectedHex.toLowerCase());
  }
  if (config.ownerPasswordPlain) {
    return timingSafeEqualText(password, config.ownerPasswordPlain);
  }
  return false;
}

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_FAILURES = 5;
const RATE_LIMIT_MAX_TRACKED_IPS = 1000;

interface FailureTracker {
  failures: number;
  windowStartMs: number;
}

const authFailuresByIp = new Map<string, FailureTracker>();

export function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress?: string
): string {
  const forwarded = headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (raw) {
    const first = raw.split(',')[0]?.trim();
    if (first) return first;
  }
  return remoteAddress?.trim() || 'unknown';
}

export function checkAdminAuthRateLimit(
  clientIp: string,
  nowMs: number = Date.now()
): { allowed: boolean; retryAfterSeconds: number } {
  const tracker = authFailuresByIp.get(clientIp);
  if (!tracker) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  const elapsed = nowMs - tracker.windowStartMs;
  if (elapsed >= RATE_LIMIT_WINDOW_MS) {
    authFailuresByIp.delete(clientIp);
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (tracker.failures >= RATE_LIMIT_MAX_FAILURES) {
    const retryAfterSeconds = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - elapsed) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordAdminAuthFailure(clientIp: string, nowMs: number = Date.now()): void {
  const existing = authFailuresByIp.get(clientIp);
  if (!existing || nowMs - existing.windowStartMs >= RATE_LIMIT_WINDOW_MS) {
    if (authFailuresByIp.size >= RATE_LIMIT_MAX_TRACKED_IPS) {
      const oldestKey = authFailuresByIp.keys().next().value;
      if (oldestKey) authFailuresByIp.delete(oldestKey);
    }
    authFailuresByIp.set(clientIp, { failures: 1, windowStartMs: nowMs });
    return;
  }
  existing.failures += 1;
}

export function clearAdminAuthRateLimit(clientIp: string): void {
  authFailuresByIp.delete(clientIp);
}

export function resetAllAdminAuthRateLimits(): void {
  authFailuresByIp.clear();
}

export function verifyOwnerCredentials(
  email: string,
  password: string,
  config: OwnerEnvConfig
): boolean {
  const normalizedEmail = email.trim().toLowerCase();
  // Always run password verification path before returning to avoid email enumeration timing side-channels
  const passwordValid = password ? verifyOwnerPassword(password, config) : false;
  const emailMatches = Boolean(normalizedEmail) && timingSafeEqualText(normalizedEmail, config.ownerEmail);
  return emailMatches && passwordValid;
}

export function signOwnerSessionToken(
  email: string,
  secret: string,
  ttlSeconds = 8 * 3600
): string {
  const payload = {
    email: email.toLowerCase(),
    role: 'admin',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOwnerSessionToken(
  token: string | undefined,
  config: OwnerEnvConfig
): { email: string; role: 'admin' } | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expectedSig = crypto
    .createHmac('sha256', config.adminSecret)
    .update(encoded)
    .digest('base64url');

  if (!timingSafeEqualText(sig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      email?: string;
      role?: string;
      exp?: number;
    };
    if (
      parsed.role !== 'admin' ||
      !parsed.email ||
      parsed.email.toLowerCase() !== config.ownerEmail ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { email: parsed.email, role: 'admin' };
  } catch {
    return null;
  }
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return undefined;
}
