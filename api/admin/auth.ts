import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  checkAdminAuthRateLimit,
  clearAdminAuthRateLimit,
  extractClientIp,
  readOwnerEnvConfig,
  recordAdminAuthFailure,
  signOwnerSessionToken,
  verifyOwnerCredentials,
} from './_shared.js';

interface NodeApiRequest extends IncomingMessage {
  body?: unknown;
}

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

function parseCredentialsBody(body: unknown): { email: string; password: string } {
  let parsed: Record<string, unknown> | null = null;
  if (typeof body === 'string') {
    try {
      const json = JSON.parse(body);
      if (json && typeof json === 'object') parsed = json as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  } else if (body && typeof body === 'object') {
    parsed = body as Record<string, unknown>;
  }
  return {
    email: typeof parsed?.email === 'string' ? parsed.email.trim().toLowerCase() : '',
    password: typeof parsed?.password === 'string' ? parsed.password : '',
  };
}

export default async function handler(req: NodeApiRequest, res: NodeApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const config = readOwnerEnvConfig();
  if (!config) {
    res.status(503).json({
      error: 'ADMIN_NOT_CONFIGURED',
      message:
        'Server-side owner allowlist is not configured. Set MEDIVAULT_OWNER_EMAIL, MEDIVAULT_OWNER_PASSWORD (or MEDIVAULT_OWNER_PASSWORD_HASH), and MEDIVAULT_ADMIN_SECRET in Vercel Project Environment Variables.',
    });
    return;
  }

  const clientIp = extractClientIp(
    req.headers as Record<string, string | string[] | undefined>,
    req.socket?.remoteAddress
  );
  const rateCheck = checkAdminAuthRateLimit(clientIp);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
    res.status(429).json({
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many failed owner sign-in attempts. Please wait and try again.',
    });
    return;
  }

  const { email, password } = parseCredentialsBody(req.body);

  // Unified 401 response prevents email enumeration of the allowlisted owner account
  if (!verifyOwnerCredentials(email, password, config)) {
    recordAdminAuthFailure(clientIp);
    res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid owner credentials.',
    });
    return;
  }

  clearAdminAuthRateLimit(clientIp);
  const token = signOwnerSessionToken(email, config.adminSecret);
  res.setHeader(
    'Set-Cookie',
    `medivault_owner_session=${encodeURIComponent(
      token
    )}; HttpOnly; Path=/; SameSite=Strict; Secure; Max-Age=28800`
  );
  res.status(200).json({
    authorized: true,
    email,
    role: 'admin',
    displayName: 'MediVault Owner',
  });
}
