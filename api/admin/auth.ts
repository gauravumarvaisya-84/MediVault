import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  readOwnerEnvConfig,
  signOwnerSessionToken,
  verifyOwnerPassword,
} from './_shared.js';

interface NodeApiRequest extends IncomingMessage {
  body?: { email?: string; password?: string };
}

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: NodeApiRequest, res: NodeApiResponse) {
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

  const email = String(req.body?.email ?? '')
    .trim()
    .toLowerCase();
  const password = String(req.body?.password ?? '');

  if (!email || email !== config.ownerEmail) {
    res.status(403).json({
      error: 'FORBIDDEN',
      message: 'This account is not in the server-side owner allowlist.',
    });
    return;
  }

  if (!password || !verifyOwnerPassword(password, config)) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    return;
  }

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
