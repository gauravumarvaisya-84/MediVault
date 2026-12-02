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
    const [salt, expectedHex] = config.ownerPasswordHash.split(':');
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
