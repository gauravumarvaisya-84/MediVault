import type { IncomingMessage, ServerResponse } from 'node:http';
import { ensureMedixSchema, getSqlClient } from '../db/_client.js';
import {
  buildUserSessionCookie,
  signUserSessionToken,
  verifyUserPassword,
} from './_session.js';

interface NodeApiRequest extends IncomingMessage {
  body?: unknown;
}

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

function parseBody(body: unknown): Record<string, unknown> {
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

export default async function handler(req: NodeApiRequest, res: NodeApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const sql = getSqlClient();
  if (!sql) {
    res.status(503).json({
      error: 'DB_NOT_CONFIGURED',
      message: 'Vercel Postgres (POSTGRES_URL / DATABASE_URL) is not configured.',
    });
    return;
  }

  const body = parseBody(req.body);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    return;
  }

  await ensureMedixSchema(sql);

  const rows = await sql`
    SELECT id, email, display_name, role, password_hash, salt, disabled
    FROM medix_users
    WHERE email = ${email}
    LIMIT 1
  `;

  const user = rows[0] as
    | {
        id: string;
        email: string;
        display_name: string;
        role: 'user' | 'doctor';
        password_hash: string;
        salt: string;
        disabled: boolean;
      }
    | undefined;

  if (!user || !verifyUserPassword(password, user.salt, user.password_hash)) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    return;
  }
  if (user.disabled) {
    res.status(403).json({ error: 'ACCOUNT_DISABLED' });
    return;
  }

  const token = signUserSessionToken({
    userId: user.id,
    email: user.email,
    displayName: user.display_name,
    role: user.role,
  });
  if (token) {
    res.setHeader('Set-Cookie', buildUserSessionCookie(token));
  }

  res.status(200).json({
    userId: user.id,
    email: user.email,
    displayName: user.display_name,
    role: user.role,
  });
}
