import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  parseCookieValue,
  readOwnerEnvConfig,
  verifyOwnerSessionToken,
} from './_shared.js';

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: IncomingMessage, res: NodeApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private');
  if (req.method === 'DELETE') {
    res.setHeader(
      'Set-Cookie',
      'medivault_owner_session=; HttpOnly; Path=/; SameSite=Strict; Secure; Max-Age=0'
    );
    res.status(200).json({ signedOut: true });
    return;
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, DELETE');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const config = readOwnerEnvConfig();
  if (!config) {
    res.status(503).json({ authorized: false, error: 'ADMIN_NOT_CONFIGURED' });
    return;
  }

  const token = parseCookieValue(req.headers.cookie, 'medivault_owner_session');
  const verified = verifyOwnerSessionToken(token, config);
  if (!verified) {
    res.status(401).json({ authorized: false, error: 'UNAUTHORIZED' });
    return;
  }

  res.status(200).json({
    authorized: true,
    email: verified.email,
    role: 'admin',
  });
}
