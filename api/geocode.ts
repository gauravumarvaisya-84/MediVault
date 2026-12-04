import type { IncomingMessage, ServerResponse } from 'node:http';

interface NodeApiResponse extends ServerResponse {
  status: (code: number) => NodeApiResponse;
  json: (data: unknown) => void;
}

export interface NormalizedGeocodeMatch {
  displayName: string;
  lat: number;
  lon: number;
  provider: 'geoapify' | 'mapbox';
}

export function normalizeGeoapifyGeocode(payload: unknown): NormalizedGeocodeMatch | null {
  if (!payload || typeof payload !== 'object') return null;
  const features = (payload as { features?: Array<{ properties?: Record<string, unknown>; geometry?: { coordinates?: unknown[] } }> }).features;
  if (!Array.isArray(features) || features.length === 0) return null;
  const first = features[0];
  const props = first?.properties ?? {};
  const coords = Array.isArray(first?.geometry?.coordinates) ? first.geometry.coordinates : [];
  const lon = typeof props.lon === 'number' ? props.lon : typeof coords[0] === 'number' ? coords[0] : NaN;
  const lat = typeof props.lat === 'number' ? props.lat : typeof coords[1] === 'number' ? coords[1] : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const formatted =
    typeof props.formatted === 'string' && props.formatted.trim()
      ? props.formatted.trim()
      : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  return { displayName: formatted, lat, lon, provider: 'geoapify' };
}

export function normalizeMapboxGeocode(payload: unknown): NormalizedGeocodeMatch | null {
  if (!payload || typeof payload !== 'object') return null;
  const features = (payload as { features?: Array<{ place_name?: unknown; center?: unknown[] }> }).features;
  if (!Array.isArray(features) || features.length === 0) return null;
  const first = features[0];
  const center = Array.isArray(first?.center) ? first.center : [];
  const lon = typeof center[0] === 'number' ? center[0] : NaN;
  const lat = typeof center[1] === 'number' ? center[1] : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const placeName =
    typeof first?.place_name === 'string' && first.place_name.trim()
      ? first.place_name.trim()
      : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  return { displayName: placeName, lat, lon, provider: 'mapbox' };
}

function readGeocodeConfig(env: Record<string, string | undefined> = process.env): {
  geoapifyKey?: string;
  mapboxToken?: string;
} {
  const geoapifyKey = (env.GEOAPIFY_API_KEY || env.VITE_GEOAPIFY_API_KEY || '').trim() || undefined;
  const mapboxToken = (env.MAPBOX_ACCESS_TOKEN || env.VITE_MAPBOX_ACCESS_TOKEN || '').trim() || undefined;
  return { geoapifyKey, mapboxToken };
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
  const rawQuery = (parsedUrl.searchParams.get('q') ?? '').trim();
  // Strip control characters and bound query length strictly
  const safeQuery = rawQuery.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (safeQuery.length < 2 || safeQuery.length > 200) {
    apiRes.status(400).json({ error: 'INVALID_QUERY', message: 'Address query must be 2 to 200 characters.' });
    return;
  }

  const { geoapifyKey, mapboxToken } = readGeocodeConfig();
  if (!geoapifyKey && !mapboxToken) {
    apiRes.status(503).json({
      error: 'GEOCODE_NOT_CONFIGURED',
      message: 'Geoapify or Mapbox server geocoding key is not configured.',
    });
    return;
  }

  try {
    if (geoapifyKey) {
      const upstream = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(safeQuery)}&limit=1&apiKey=${encodeURIComponent(geoapifyKey)}`;
      const upstreamRes = await fetch(upstream, { signal: AbortSignal.timeout(8000) });
      if (upstreamRes.ok) {
        const match = normalizeGeoapifyGeocode(await upstreamRes.json());
        if (match) {
          apiRes.status(200).json(match);
          return;
        }
        apiRes.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
    }

    if (mapboxToken) {
      const upstream = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(safeQuery)}.json?limit=1&access_token=${encodeURIComponent(mapboxToken)}`;
      const upstreamRes = await fetch(upstream, { signal: AbortSignal.timeout(8000) });
      if (upstreamRes.ok) {
        const match = normalizeMapboxGeocode(await upstreamRes.json());
        if (match) {
          apiRes.status(200).json(match);
          return;
        }
        apiRes.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
    }

    apiRes.status(502).json({ error: 'UPSTREAM_GEOCODE_FAILED' });
  } catch {
    apiRes.status(504).json({ error: 'UPSTREAM_TIMEOUT' });
  }
}
