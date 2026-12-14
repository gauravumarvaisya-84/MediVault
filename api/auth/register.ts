import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ensureMedixSchema, getSqlClient } from '../db/_client.js';
import {
  buildUserSessionCookie,
  hashUserPassword,
  signUserSessionToken,
} from './_session.js';

interface NodeApiRequest extends IncomingMessage {
  body?: unknown;
}

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  const body = parseBody(req.body);
  const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : 'user';
  if (role === 'admin') {
    res.status(403).json({ error: 'ADMIN_SIGNUP_FORBIDDEN' });
    return;
  }
  if (role !== 'user' && role !== 'doctor') {
    res.status(400).json({ error: 'INVALID_ROLE' });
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

  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const mobile = typeof body.mobile === 'string' ? body.mobile.trim() || null : null;
  const password = typeof body.password === 'string' ? body.password : '';

  if (!displayName) {
    res.status(400).json({ error: 'NAME_REQUIRED' });
    return;
  }
  if (!EMAIL_PATTERN.test(email)) {
    res.status(400).json({ error: 'EMAIL_INVALID' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'PASSWORD_TOO_SHORT' });
    return;
  }

  await ensureMedixSchema(sql);

  const existing = await sql`SELECT id FROM medix_users WHERE email = ${email} LIMIT 1`;
  if (existing.length > 0) {
    res.status(409).json({ error: 'EMAIL_ALREADY_EXISTS' });
    return;
  }

  const userId = crypto.randomUUID();
  const { salt, passwordHash } = hashUserPassword(password);

  await sql`
    INSERT INTO medix_users (id, email, display_name, mobile, role, password_hash, salt)
    VALUES (${userId}, ${email}, ${displayName}, ${mobile}, ${role}, ${passwordHash}, ${salt})
  `;

  const token = signUserSessionToken({ userId, email, displayName, role });
  if (token) {
    res.setHeader('Set-Cookie', buildUserSessionCookie(token));
  }

  res.status(201).json({
    userId,
    email,
    displayName,
    role,
  });
}
