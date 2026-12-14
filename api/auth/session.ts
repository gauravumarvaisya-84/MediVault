import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildUserSessionCookie,
  verifyUserSessionFromCookie,
} from './_session.js';

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: IncomingMessage, res: NodeApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private');

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', buildUserSessionCookie('', 0));
    res.status(200).json({ signedOut: true });
    return;
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, DELETE');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const session = verifyUserSessionFromCookie(req.headers.cookie);
  if (!session) {
    res.status(401).json({ authorized: false });
    return;
  }

  res.status(200).json({
    authorized: true,
    userId: session.userId,
    email: session.email,
    displayName: session.displayName,
    role: session.role,
  });
}
