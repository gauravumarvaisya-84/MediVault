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
    const q = url.searchParams.get('q')?.trim() || '';
    const pattern = `%${q}%`;

    const rows = q
      ? await sql`
          SELECT id, owner_user_id, full_name, specialty, clinic_name, clinic_address, city, lat, lon, clinic_contact, email, verification_status, updated_at
          FROM medix_doctors
          WHERE full_name ILIKE ${pattern}
             OR specialty ILIKE ${pattern}
             OR clinic_name ILIKE ${pattern}
             OR city ILIKE ${pattern}
          ORDER BY updated_at DESC
          LIMIT 50
        `
      : await sql`
          SELECT id, owner_user_id, full_name, specialty, clinic_name, clinic_address, city, lat, lon, clinic_contact, email, verification_status, updated_at
          FROM medix_doctors
          ORDER BY updated_at DESC
          LIMIT 50
        `;

    res.status(200).json({ doctors: rows });
    return;
  }

  if (req.method === 'POST') {
    const session = verifyUserSessionFromCookie(req.headers.cookie);
    if (!session || session.role !== 'doctor') {
      res.status(401).json({ error: 'DOCTOR_SESSION_REQUIRED' });
      return;
    }

    const body = parseBody(req.body);
    const id = typeof body.id === 'string' ? body.id.trim() : `doc-${session.userId}`;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : session.displayName;
    const specialty = typeof body.specialty === 'string' ? body.specialty.trim() : 'General Physician';
    const clinicName = typeof body.clinicName === 'string' ? body.clinicName.trim() : '';
    const clinicAddress = typeof body.clinicAddress === 'string' ? body.clinicAddress.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    const lon = typeof body.lon === 'number' && Number.isFinite(body.lon) ? body.lon : null;
    const clinicContact = typeof body.clinicContact === 'string' ? body.clinicContact.trim() || null : null;
    const email = typeof body.email === 'string' ? body.email.trim() || session.email : session.email;

    const saved = await sql`
      INSERT INTO medix_doctors (
        id, owner_user_id, full_name, specialty, clinic_name, clinic_address, city, lat, lon, clinic_contact, email
      )
      VALUES (
        ${id}, ${session.userId}, ${fullName}, ${specialty}, ${clinicName}, ${clinicAddress}, ${city}, ${lat}, ${lon}, ${clinicContact}, ${email}
      )
      ON CONFLICT (owner_user_id) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        specialty = EXCLUDED.specialty,
        clinic_name = EXCLUDED.clinic_name,
        clinic_address = EXCLUDED.clinic_address,
        city = EXCLUDED.city,
        lat = EXCLUDED.lat,
        lon = EXCLUDED.lon,
        clinic_contact = EXCLUDED.clinic_contact,
        email = EXCLUDED.email,
        updated_at = NOW()
      RETURNING id
    `;

    res.status(200).json({ saved: true, id: (saved[0]?.id as string | undefined) ?? id });
    return;
  }

  res.setHeader('Allow', 'GET, POST');
  res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
}
