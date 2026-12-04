import type { IncomingMessage, ServerResponse } from 'node:http';

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

export interface AbdmDirectoryRecord {
  id: string;
  name: string;
  category: 'doctor' | 'clinic' | 'hospital' | 'pharmacy';
  specialty?: string;
  address?: string;
  city?: string;
  phone?: string;
  email?: string;
  website?: string;
  registrationNumber?: string;
  lat?: number;
  lon?: number;
  source: 'ABDM HPR' | 'ABDM HFR';
}

export function normalizeAbdmHprProfessional(raw: unknown): AbdmDirectoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.hprId ?? r.registrationNumber ?? r.id ?? '').trim();
  const name = String(r.fullName ?? r.name ?? '').trim();
  if (!id || !name) return null;

  const lat = typeof r.latitude === 'number' ? r.latitude : typeof r.lat === 'number' ? r.lat : undefined;
  const lon = typeof r.longitude === 'number' ? r.longitude : typeof r.lon === 'number' ? r.lon : undefined;

  return {
    id: `abdm-hpr:${id}`,
    name,
    category: 'doctor',
    specialty: typeof r.specialization === 'string' ? r.specialization.trim() || undefined : undefined,
    address: typeof r.address === 'string' ? r.address.trim() || undefined : undefined,
    city: typeof r.city === 'string' ? r.city.trim() || undefined : undefined,
    phone: typeof r.mobile === 'string' ? r.mobile.trim() || undefined : undefined,
    email: typeof r.email === 'string' ? r.email.trim() || undefined : undefined,
    registrationNumber: typeof r.hprIdNumber === 'string' ? r.hprIdNumber.trim() || undefined : id,
    lat: lat !== undefined && Number.isFinite(lat) ? lat : undefined,
    lon: lon !== undefined && Number.isFinite(lon) ? lon : undefined,
    source: 'ABDM HPR',
  };
}

export function normalizeAbdmHfrFacility(raw: unknown): AbdmDirectoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.facilityId ?? r.id ?? '').trim();
  const name = String(r.facilityName ?? r.name ?? '').trim();
  if (!id || !name) return null;

  const rawType = String(r.facilityType ?? '').toLowerCase();
  const category: AbdmDirectoryRecord['category'] = rawType.includes('pharm')
    ? 'pharmacy'
    : rawType.includes('clinic')
      ? 'clinic'
      : 'hospital';

  const lat = typeof r.latitude === 'number' ? r.latitude : typeof r.lat === 'number' ? r.lat : undefined;
  const lon = typeof r.longitude === 'number' ? r.longitude : typeof r.lon === 'number' ? r.lon : undefined;

  const addressParts = [
    typeof r.addressLine1 === 'string' ? r.addressLine1.trim() : '',
    typeof r.city === 'string' ? r.city.trim() : '',
    typeof r.state === 'string' ? r.state.trim() : '',
  ].filter(Boolean);

  return {
    id: `abdm-hfr:${id}`,
    name,
    category,
    specialty: typeof r.systemOfMedicine === 'string' ? r.systemOfMedicine.trim() || undefined : undefined,
    address:
      typeof r.address === 'string'
        ? r.address.trim() || undefined
        : addressParts.length > 0
          ? addressParts.join(', ')
          : undefined,
    city: typeof r.city === 'string' ? r.city.trim() || undefined : undefined,
    phone: typeof r.contactNumber === 'string' ? r.contactNumber.trim() || undefined : undefined,
    email: typeof r.emailId === 'string' ? r.emailId.trim() || undefined : undefined,
    website: typeof r.website === 'string' ? r.website.trim() || undefined : undefined,
    registrationNumber: id,
    lat: lat !== undefined && Number.isFinite(lat) ? lat : undefined,
    lon: lon !== undefined && Number.isFinite(lon) ? lon : undefined,
    source: 'ABDM HFR',
  };
}

function readAbdmConfig(env: Record<string, string | undefined> = process.env): {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
} | null {
  const clientId = env.ABDM_CLIENT_ID?.trim();
  const clientSecret = env.ABDM_CLIENT_SECRET?.trim();
  const rawBase = (env.ABDM_SANDBOX_BASE_URL || 'https://dev.abdm.gov.in').trim();
  if (!clientId || !clientSecret) return null;
  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { clientId, clientSecret, baseUrl: rawBase.replace(/\/+$/, '') };
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const apiRes = res as NodeApiResponse;
  apiRes.setHeader('Cache-Control', 'no-store, private');

  if (req.method !== 'GET') {
    apiRes.setHeader('Allow', 'GET');
    apiRes.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const parsedUrl = new URL(req.url || '/', 'http://localhost');
  const query = (parsedUrl.searchParams.get('q') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const typeParam = (parsedUrl.searchParams.get('type') ?? 'all').trim().toLowerCase();
  const rawLimit = Number(parsedUrl.searchParams.get('limit') ?? 15);
  const limit = Number.isFinite(rawLimit) ? Math.min(25, Math.max(1, Math.floor(rawLimit))) : 15;

  if (query.length < 2 || query.length > 80) {
    apiRes.status(400).json({ error: 'INVALID_QUERY', message: 'Directory search query must be 2 to 80 characters.' });
    return;
  }
  if (!['all', 'doctor', 'facility'].includes(typeParam)) {
    apiRes.status(400).json({ error: 'INVALID_TYPE', message: 'Invalid directory type parameter.' });
    return;
  }

  const config = readAbdmConfig();
  if (!config) {
    apiRes.status(503).json({
      error: 'ABDM_NOT_CONFIGURED',
      message: 'ABDM Sandbox gateway credentials are not configured on the server.',
    });
    return;
  }

  try {
    const tokenRes = await fetch(`${config.baseUrl}/gateway/v0.5/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!tokenRes.ok) {
      apiRes.status(502).json({ error: 'ABDM_AUTH_FAILED' });
      return;
    }

    const tokenJson = (await tokenRes.json()) as { accessToken?: string };
    const accessToken = tokenJson.accessToken;
    if (!accessToken) {
      apiRes.status(502).json({ error: 'ABDM_AUTH_FAILED' });
      return;
    }

    const records: AbdmDirectoryRecord[] = [];
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    };

    if (typeParam === 'all' || typeParam === 'doctor') {
      const hprRes = await fetch(`${config.baseUrl}/hpr/v1/search/practitioners`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: query, limit }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (hprRes?.ok) {
        const hprJson = (await hprRes.json()) as { data?: unknown[]; professionals?: unknown[] };
        const list = Array.isArray(hprJson.data)
          ? hprJson.data
          : Array.isArray(hprJson.professionals)
            ? hprJson.professionals
            : [];
        for (const item of list.slice(0, limit)) {
          const normalized = normalizeAbdmHprProfessional(item);
          if (normalized) records.push(normalized);
        }
      }
    }

    if (typeParam === 'all' || typeParam === 'facility') {
      const hfrRes = await fetch(`${config.baseUrl}/hfr/v1/search/facilities`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ facilityName: query, city: query, limit }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (hfrRes?.ok) {
        const hfrJson = (await hfrRes.json()) as { facilities?: unknown[]; data?: unknown[] };
        const list = Array.isArray(hfrJson.facilities)
          ? hfrJson.facilities
          : Array.isArray(hfrJson.data)
            ? hfrJson.data
            : [];
        for (const item of list.slice(0, limit)) {
          const normalized = normalizeAbdmHfrFacility(item);
          if (normalized) records.push(normalized);
        }
      }
    }

    apiRes.status(200).json({ records: records.slice(0, limit), source: 'ABDM Sandbox' });
  } catch {
    apiRes.status(504).json({ error: 'ABDM_TIMEOUT' });
  }
}
