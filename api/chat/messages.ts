import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyUserSessionFromCookie } from '../auth/_session.js';
import { ensureMedixSchema, getSqlClient } from '../db/_client.js';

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

  const session = verifyUserSessionFromCookie(req.headers.cookie);
  if (!session) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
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

  await ensureMedixSchema(sql);

  if (req.method === 'GET') {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const scope = url.searchParams.get('scope')?.trim() || 'patient';
    const profileId = url.searchParams.get('profileId')?.trim() || '';
    const providerId = url.searchParams.get('providerId')?.trim() || '';

    const rows =
      scope === 'provider' && session.role === 'doctor'
        ? await sql`
            SELECT id, owner_user_id, profile_id, provider_id, provider_name, sender_role, sender_name, body, created_at
            FROM medix_chat_messages
            WHERE (
              (${providerId} <> '' AND (provider_id = ${providerId} OR provider_id = ${`mv:${providerId}`}))
              OR provider_id IN (SELECT id FROM medix_doctors WHERE owner_user_id = ${session.userId})
              OR provider_id IN (SELECT ('mv:' || id) FROM medix_doctors WHERE owner_user_id = ${session.userId})
            )
              AND (${profileId} = '' OR profile_id = ${profileId})
            ORDER BY created_at ASC
          `
        : providerId
          ? await sql`
              SELECT id, owner_user_id, profile_id, provider_id, provider_name, sender_role, sender_name, body, created_at
              FROM medix_chat_messages
              WHERE owner_user_id = ${session.userId}
                AND profile_id = ${profileId}
                AND provider_id = ${providerId}
              ORDER BY created_at ASC
            `
          : await sql`
              SELECT id, owner_user_id, profile_id, provider_id, provider_name, sender_role, sender_name, body, created_at
              FROM medix_chat_messages
              WHERE owner_user_id = ${session.userId}
                AND profile_id = ${profileId}
              ORDER BY created_at ASC
            `;

    res.status(200).json({ messages: rows });
    return;
  }

  if (req.method === 'POST') {
    const body = parseBody(req.body);
    const targetOwnerId =
      session.role === 'doctor' && typeof body.ownerUserId === 'string' && body.ownerUserId.trim()
        ? body.ownerUserId.trim()
        : session.userId;
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
    const providerName = typeof body.providerName === 'string' ? body.providerName.trim() : 'Provider';
    const senderRole = body.senderRole === 'provider' ? 'provider' : 'patient';
    const senderName = typeof body.senderName === 'string' ? body.senderName.trim() : session.displayName;
    const rawText = typeof body.body === 'string' ? body.body : '';
    const cleaned = rawText.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();

    if (!profileId || !providerId || !cleaned || cleaned.length > 1000) {
      res.status(400).json({ error: 'INVALID_MESSAGE' });
      return;
    }

    const clientId = typeof body.id === 'string' ? body.id.trim() : '';
    const id = clientId && clientId.length <= 128 ? clientId : crypto.randomUUID();
    await sql`
      INSERT INTO medix_chat_messages (
        id, owner_user_id, profile_id, provider_id, provider_name, sender_role, sender_name, body
      )
      VALUES (
        ${id}, ${targetOwnerId}, ${profileId}, ${providerId}, ${providerName}, ${senderRole}, ${senderName}, ${cleaned}
      )
      ON CONFLICT (id) DO NOTHING
    `;

    res.status(201).json({ id, saved: true });
    return;
  }

  res.setHeader('Allow', 'GET, POST');
  res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
}
