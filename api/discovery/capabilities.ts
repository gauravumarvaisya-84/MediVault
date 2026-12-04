import type { IncomingMessage, ServerResponse } from 'node:http';

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const apiRes = res as NodeApiResponse;
  apiRes.setHeader('Cache-Control', 'no-store, private');

  if (req.method !== 'GET') {
    apiRes.setHeader('Allow', 'GET');
    apiRes.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const geocodeConfigured = Boolean(
    (process.env.GEOAPIFY_API_KEY || process.env.VITE_GEOAPIFY_API_KEY || '').trim() ||
      (process.env.MAPBOX_ACCESS_TOKEN || process.env.VITE_MAPBOX_ACCESS_TOKEN || '').trim()
  );
  const abdmConfigured = Boolean(
    process.env.ABDM_CLIENT_ID?.trim() && process.env.ABDM_CLIENT_SECRET?.trim()
  );

  apiRes.status(200).json({
    geocodeConfigured,
    abdmConfigured,
  });
}
