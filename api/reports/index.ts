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

    if (scope === 'doctor' && session.role === 'doctor') {
      const doctorId = url.searchParams.get('doctorId')?.trim() || `doc-${session.userId}`;
      const rows = await sql`
        SELECT id, owner_user_id, profile_id, title, category, folder, report_date, provider_name, file_name, mime_type, byte_size, data_url, shared_doctor_id, shared_doctor_name, allowed_folders, visibility, created_at
        FROM medix_reports
        WHERE visibility = 'public'
           OR (
             shared_doctor_id = ${doctorId}
             AND allowed_folders IS NOT NULL
             AND (
               allowed_folders = '*'
               OR POSITION(folder IN allowed_folders) > 0
             )
           )
        ORDER BY created_at DESC
        LIMIT 100
      `;
      res.status(200).json({ reports: rows });
      return;
    }

    const profileId = url.searchParams.get('profileId')?.trim() || '';
    const rows = profileId
      ? await sql`
          SELECT id, owner_user_id, profile_id, title, category, folder, report_date, provider_name, file_name, mime_type, byte_size, data_url, shared_doctor_id, shared_doctor_name, allowed_folders, visibility, created_at
          FROM medix_reports
          WHERE owner_user_id = ${session.userId}
            AND profile_id = ${profileId}
          ORDER BY created_at DESC
          LIMIT 100
        `
      : await sql`
          SELECT id, owner_user_id, profile_id, title, category, folder, report_date, provider_name, file_name, mime_type, byte_size, data_url, shared_doctor_id, shared_doctor_name, allowed_folders, visibility, created_at
          FROM medix_reports
          WHERE owner_user_id = ${session.userId}
          ORDER BY created_at DESC
          LIMIT 100
        `;
    res.status(200).json({ reports: rows });
    return;
  }

  if (req.method === 'POST') {
    const body = parseBody(req.body);
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : crypto.randomUUID();
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const category = typeof body.category === 'string' ? body.category.trim() : 'other';
    const folder = typeof body.folder === 'string' && body.folder.trim() ? body.folder.trim() : 'general';
    const reportDate = typeof body.reportDate === 'string' ? body.reportDate.trim() : '';
    const providerName = typeof body.providerName === 'string' ? body.providerName.trim() || null : null;
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : 'report';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'application/pdf';
    const byteSize = typeof body.byteSize === 'number' && Number.isFinite(body.byteSize) ? body.byteSize : 0;
    const dataUrl =
      typeof body.dataUrl === 'string' && body.dataUrl.length <= 3_500_000 ? body.dataUrl : null;
    const sharedDoctorId = typeof body.sharedDoctorId === 'string' ? body.sharedDoctorId.trim() || null : null;
    const sharedDoctorName = typeof body.sharedDoctorName === 'string' ? body.sharedDoctorName.trim() || null : null;
    const allowedFolders = typeof body.allowedFolders === 'string' ? body.allowedFolders.trim() || null : null;
    const visibility = body.visibility === 'public' ? 'public' : 'private';

    if (!profileId || !title || !reportDate) {
      res.status(400).json({ error: 'INVALID_REPORT' });
      return;
    }

    await sql`
      INSERT INTO medix_reports (
        id, owner_user_id, profile_id, title, category, folder, report_date, provider_name, file_name, mime_type, byte_size, data_url, shared_doctor_id, shared_doctor_name, allowed_folders, visibility
      )
      VALUES (
        ${id}, ${session.userId}, ${profileId}, ${title}, ${category}, ${folder}, ${reportDate}, ${providerName}, ${fileName}, ${mimeType}, ${byteSize}, ${dataUrl}, ${sharedDoctorId}, ${sharedDoctorName}, ${allowedFolders}, ${visibility}
      )
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        category = EXCLUDED.category,
        folder = EXCLUDED.folder,
        report_date = EXCLUDED.report_date,
        provider_name = EXCLUDED.provider_name,
        shared_doctor_id = EXCLUDED.shared_doctor_id,
        shared_doctor_name = EXCLUDED.shared_doctor_name,
        allowed_folders = EXCLUDED.allowed_folders,
        visibility = EXCLUDED.visibility
    `;

    res.status(201).json({ id, saved: true });
    return;
  }

  if (req.method === 'PATCH') {
    const body = parseBody(req.body);
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const sharedDoctorId = typeof body.sharedDoctorId === 'string' ? body.sharedDoctorId.trim() || null : null;
    const sharedDoctorName = typeof body.sharedDoctorName === 'string' ? body.sharedDoctorName.trim() || null : null;
    const allowedFolders = typeof body.allowedFolders === 'string' ? body.allowedFolders.trim() || null : null;
    const hasVisibility = body.visibility === 'public' || body.visibility === 'private';

    if (!id) {
      res.status(400).json({ error: 'REPORT_ID_REQUIRED' });
      return;
    }

    if (hasVisibility) {
      const visibility = body.visibility === 'public' ? 'public' : 'private';
      await sql`
        UPDATE medix_reports
        SET visibility = ${visibility}
        WHERE id = ${id} AND owner_user_id = ${session.userId}
      `;
    } else {
      await sql`
        UPDATE medix_reports
        SET shared_doctor_id = ${sharedDoctorId},
            shared_doctor_name = ${sharedDoctorName},
            allowed_folders = ${allowedFolders}
        WHERE id = ${id} AND owner_user_id = ${session.userId}
      `;
    }

    res.status(200).json({ id, updated: true });
    return;
  }

  res.setHeader('Allow', 'GET, POST, PATCH');
  res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
}
