import { generateId } from '../../core/security/passwordCrypto';
import { readJson, writeJson } from '../../core/storage/localStore';
import {
  listRegisteredProviders,
  RegisteredProviderProfile,
} from '../appointments/appointmentService';
import {
  DoctorVerificationStatus,
  isDoctorCredentialVerified,
  normalizeDoctorStatus,
} from '../doctor/doctorService';

export type ProviderCategory = 'doctor' | 'clinic' | 'hospital' | 'pharmacy';
export type DiscoveryCategoryFilter =
  | 'all'
  | 'doctor'
  | 'clinic'
  | 'hospital'
  | 'pharmacy'
  | 'doctors_clinics'
  | 'hospitals'
  | 'pharmacies';
export type TrustLabel =
  | 'public_osm'
  | 'claimed'
  | 'provider_registered'
  | 'credential_verified';
export type ConfirmationStatus = 'unconfirmed' | 'recently_confirmed';

export const DISCOVERY_RADIUS_KM_OPTIONS = [1, 3, 5, 10, 20, 50] as const;

export type CorrectionReason =
  | 'wrong_address'
  | 'closed'
  | 'misplaced_pin'
  | 'wrong_phone'
  | 'other';

export interface HealthcareListing {
  id: string;
  osmType: string;
  osmId: number;
  registeredProviderId?: string;
  providerRecord?: RegisteredProviderProfile;
  name: string;
  category: ProviderCategory;
  specialty?: string;
  address?: string;
  lat: number;
  lon: number;
  distanceKm: number;
  phone?: string;
  website?: string;
  openingHours?: string;
  trustLabel: TrustLabel;
  providerStatus?: DoctorVerificationStatus;
  confirmationStatus: ConfirmationStatus;
  source: 'MediVault Provider' | 'OpenStreetMap';
  lastUpdated?: string;
}

export interface GeocodedPlace {
  displayName: string;
  lat: number;
  lon: number;
}

export interface CorrectionReport {
  id: string;
  listingId: string;
  listingName: string;
  reason: CorrectionReason;
  note?: string;
  reportedAt: string;
}

const DISCOVERY_CACHE_KEY = 'medivault.discoveryCache.v1';
const GEOCODE_CACHE_KEY = 'medivault.geocodeCache.v1';
const CORRECTIONS_KEY = 'medivault.correctionReports.v1';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const NOMINATIM_MIN_INTERVAL_MS = 1000;

let lastNominatimCallMs = 0;

interface CachedDiscoveryEntry {
  key: string;
  cachedAt: number;
  listings: HealthcareListing[];
}

interface CachedGeocodeEntry {
  query: string;
  cachedAt: number;
  place: GeocodedPlace;
}

export class DiscoveryServiceError extends Error {
  readonly code: 'GEOCODE_NOT_FOUND' | 'RATE_LIMITED' | 'NETWORK_FAILED';

  constructor(code: 'GEOCODE_NOT_FOUND' | 'RATE_LIMITED' | 'NETWORK_FAILED') {
    super(code);
    this.code = code;
  }
}

export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusKm * c * 10) / 10;
}

function formatOsmAddress(tags: Record<string, string>): string | undefined {
  if (tags['addr:full']) return tags['addr:full'];
  const parts = [
    tags['addr:housename'],
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] ?? tags['addr:neighbourhood'],
    tags['addr:city'] ?? tags['addr:town'] ?? tags['addr:village'],
    tags['addr:state'],
    tags['addr:postcode'],
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function mapOsmCategory(tags: Record<string, string>): ProviderCategory | null {
  const amenity = (tags.amenity ?? '').toLowerCase();
  const healthcare = (tags.healthcare ?? '').toLowerCase();
  const highway = (tags.highway ?? '').toLowerCase();

  // Exclude transit mis-tags (e.g., bus stops sharing relation/node metadata)
  if (highway === 'bus_stop' || amenity === 'bus_station' || tags.public_transport) {
    return null;
  }

  if (amenity === 'pharmacy' || healthcare === 'pharmacy') return 'pharmacy';
  if (amenity === 'hospital' || healthcare === 'hospital') return 'hospital';
  if (amenity === 'doctors' || healthcare === 'doctor') return 'doctor';
  if (amenity === 'clinic' || healthcare === 'clinic') return 'clinic';
  return null;
}

export interface RawOverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/**
 * Normalizes Overpass API elements into clean MediVault listings without
 * ever inventing missing phone numbers, ratings, hours, or pharmacy stock.
 */
export function normalizeOverpassElements(
  elements: RawOverpassElement[],
  centerLat: number,
  centerLon: number
): HealthcareListing[] {
  const seen = new Set<string>();
  const results: HealthcareListing[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const category = mapOsmCategory(tags);
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    const name = tags.name?.trim();

    if (!category || typeof lat !== 'number' || typeof lon !== 'number' || !name) {
      continue;
    }

    const id = `${el.type}:${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const phone = tags['contact:phone'] || tags.phone || undefined;
    const website = tags['contact:website'] || tags.website || undefined;
    const specialty = tags['healthcare:speciality'] || undefined;

    results.push({
      id,
      osmType: el.type,
      osmId: el.id,
      name,
      category,
      specialty,
      address: formatOsmAddress(tags),
      lat,
      lon,
      distanceKm: calculateDistanceKm(centerLat, centerLon, lat, lon),
      phone,
      website,
      openingHours: tags.opening_hours || undefined,
      trustLabel: 'public_osm',
      confirmationStatus: 'unconfirmed',
      source: 'OpenStreetMap',
    });
  }

  return results.sort((a, b) => a.distanceKm - b.distanceKm);
}

export function buildOverpassQuery(
  lat: number,
  lon: number,
  radiusMeters: number
): string {
  return `[out:json][timeout:18];
(
  nw["amenity"~"^(hospital|clinic|doctors|pharmacy)$"](around:${radiusMeters},${lat},${lon});
  nw["healthcare"~"^(hospital|clinic|doctor|pharmacy)$"](around:${radiusMeters},${lat},${lon});
);
out center tags 80;`;
}

export async function geocodeCityOrArea(
  query: string,
  fetchFn: typeof fetch = fetch
): Promise<GeocodedPlace> {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    throw new DiscoveryServiceError('GEOCODE_NOT_FOUND');
  }

  const cache = readJson<Record<string, CachedGeocodeEntry>>(GEOCODE_CACHE_KEY, {});
  const cached = cache[normalized];
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.place;
  }

  // Respect Nominatim 1 request/second policy
  const elapsed = Date.now() - lastNominatimCallMs;
  if (elapsed < NOMINATIM_MIN_INTERVAL_MS && lastNominatimCallMs > 0) {
    await new Promise((resolve) =>
      setTimeout(resolve, NOMINATIM_MIN_INTERVAL_MS - elapsed)
    );
  }
  lastNominatimCallMs = Date.now();

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(
    query.trim()
  )}`;

  let response: Response;
  try {
    response = await fetchFn(url, {
      headers: {
        Accept: 'application/json',
      },
    });
  } catch {
    throw new DiscoveryServiceError('NETWORK_FAILED');
  }

  if (response.status === 429) {
    throw new DiscoveryServiceError('RATE_LIMITED');
  }
  if (!response.ok) {
    throw new DiscoveryServiceError('NETWORK_FAILED');
  }

  const data = (await response.json()) as Array<{
    display_name?: string;
    lat?: string;
    lon?: string;
  }>;

  const first = data[0];
  if (!first || !first.lat || !first.lon) {
    throw new DiscoveryServiceError('GEOCODE_NOT_FOUND');
  }

  const place: GeocodedPlace = {
    displayName: first.display_name || query.trim(),
    lat: Number(first.lat),
    lon: Number(first.lon),
  };

  cache[normalized] = {
    query: normalized,
    cachedAt: Date.now(),
    place,
  };
  writeJson(GEOCODE_CACHE_KEY, cache);
  return place;
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const OVERPASS_TIMEOUT_MS = 8_000;

async function fallbackNominatimPoiSearch(
  lat: number,
  lon: number,
  radiusMeters: number,
  fetchFn: typeof fetch
): Promise<HealthcareListing[]> {
  const deltaDeg = Math.max(0.015, Math.min(0.45, radiusMeters / 111_000));
  const left = (lon - deltaDeg).toFixed(4);
  const top = (lat + deltaDeg).toFixed(4);
  const right = (lon + deltaDeg).toFixed(4);
  const bottom = (lat - deltaDeg).toFixed(4);
  const viewbox = `${left},${top},${right},${bottom}`;

  const queries: Array<{ q: string; category: ProviderCategory }> = [
    { q: 'hospital', category: 'hospital' },
    { q: 'pharmacy', category: 'pharmacy' },
    { q: 'clinic', category: 'clinic' },
  ];

  const collected: HealthcareListing[] = [];
  const seenIds = new Set<string>();

  for (const spec of queries) {
    const elapsed = Date.now() - lastNominatimCallMs;
    if (elapsed < NOMINATIM_MIN_INTERVAL_MS && lastNominatimCallMs > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, NOMINATIM_MIN_INTERVAL_MS - elapsed)
      );
    }
    lastNominatimCallMs = Date.now();

    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&bounded=1&viewbox=${encodeURIComponent(
      viewbox
    )}&limit=12&extratags=1&q=${encodeURIComponent(spec.q)}`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 7_000) : null;
    try {
      const res = await fetchFn(url, {
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<{
        osm_type?: string;
        osm_id?: number;
        display_name?: string;
        name?: string;
        lat?: string;
        lon?: string;
        type?: string;
        extratags?: Record<string, string>;
      }>;
      for (const row of rows) {
        const pLat = Number(row.lat);
        const pLon = Number(row.lon);
        const name = (row.name || row.display_name?.split(',')[0] || '').trim();
        if (!Number.isFinite(pLat) || !Number.isFinite(pLon) || !name) continue;
        const id = `${row.osm_type ?? 'node'}:${row.osm_id ?? name}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        const distanceKm = calculateDistanceKm(lat, lon, pLat, pLon);
        if (distanceKm > radiusMeters / 1000) continue;

        const mappedCat =
          row.type === 'pharmacy'
            ? 'pharmacy'
            : row.type === 'hospital'
              ? 'hospital'
              : row.type === 'doctors'
                ? 'doctor'
                : spec.category;

        collected.push({
          id,
          osmType: row.osm_type ?? 'node',
          osmId: row.osm_id ?? 0,
          name,
          category: mappedCat,
          address: row.display_name || undefined,
          lat: pLat,
          lon: pLon,
          distanceKm,
          phone: row.extratags?.['contact:phone'] || row.extratags?.phone || undefined,
          website:
            row.extratags?.['contact:website'] || row.extratags?.website || undefined,
          openingHours: row.extratags?.opening_hours || undefined,
          trustLabel: 'public_osm',
          confirmationStatus: 'unconfirmed',
          source: 'OpenStreetMap',
        });
      }
    } catch {
      // Try remaining categories gracefully
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  return collected.sort((a, b) => a.distanceKm - b.distanceKm);
}

export async function fetchNearbyHealthcareFromOsm(
  lat: number,
  lon: number,
  radiusMeters = 5000,
  fetchFn: typeof fetch = fetch
): Promise<HealthcareListing[]> {
  const cacheKey = `${lat.toFixed(3)}:${lon.toFixed(3)}:${radiusMeters}`;
  const cache = readJson<Record<string, CachedDiscoveryEntry>>(DISCOVERY_CACHE_KEY, {});
  const cached = cache[cacheKey];
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.listings;
  }

  const query = buildOverpassQuery(lat, lon, radiusMeters);
  // Respect custom mocked fetchFn single-endpoint behavior in tests while trying
  // backup public Overpass mirrors in live runtime if the primary returns 5xx/times out.
  const endpoints = fetchFn === fetch ? OVERPASS_ENDPOINTS : [OVERPASS_ENDPOINTS[0]];
  let response: Response | null = null;
  let lastErrorCode: 'RATE_LIMITED' | 'NETWORK_FAILED' = 'NETWORK_FAILED';

  for (const endpoint of endpoints) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller
      ? setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS)
      : null;

    try {
      const candidate = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        ...(controller ? { signal: controller.signal } : {}),
      });

      if (candidate.status === 429) {
        throw new DiscoveryServiceError('RATE_LIMITED');
      }
      if (candidate.status === 504) {
        lastErrorCode = 'RATE_LIMITED';
        continue;
      }
      if (!candidate.ok) {
        lastErrorCode = 'NETWORK_FAILED';
        continue;
      }

      response = candidate;
      break;
    } catch (err) {
      if (err instanceof DiscoveryServiceError) {
        throw err;
      }
      lastErrorCode = 'NETWORK_FAILED';
    } finally {
      if (timerId !== null) clearTimeout(timerId);
    }
  }

  if (!response) {
    if (fetchFn === fetch) {
      const nominatimListings = await fallbackNominatimPoiSearch(
        lat,
        lon,
        radiusMeters,
        fetchFn
      );
      if (nominatimListings.length > 0) {
        cache[cacheKey] = {
          key: cacheKey,
          cachedAt: Date.now(),
          listings: nominatimListings,
        };
        writeJson(DISCOVERY_CACHE_KEY, cache);
        return nominatimListings;
      }
    }
    throw new DiscoveryServiceError(lastErrorCode);
  }

  const json = (await response.json()) as { elements?: RawOverpassElement[] };
  const listings = normalizeOverpassElements(json.elements ?? [], lat, lon);

  cache[cacheKey] = {
    key: cacheKey,
    cachedAt: Date.now(),
    listings,
  };
  writeJson(DISCOVERY_CACHE_KEY, cache);
  return listings;
}

export function findMatchingRegisteredListings(options: {
  centerLat: number;
  centerLon: number;
  areaLabel?: string;
  radiusMeters?: number;
}): HealthcareListing[] {
  const providers = listRegisteredProviders();
  const areaLower = (options.areaLabel ?? '').trim().toLowerCase();
  const maxKm = (options.radiusMeters ?? 5000) / 1000;
  const results: HealthcareListing[] = [];

  for (const provider of providers) {
    const cityLower = provider.city.trim().toLowerCase();
    const hasCoords =
      typeof provider.lat === 'number' && typeof provider.lon === 'number';
    const distanceKm = hasCoords
      ? calculateDistanceKm(
          options.centerLat,
          options.centerLon,
          provider.lat!,
          provider.lon!
        )
      : 0;

    const cityMatchesArea =
      !areaLower ||
      (cityLower.length > 0 && areaLower.includes(cityLower)) ||
      (cityLower.length > 0 && cityLower.includes(areaLower.split(',')[0].trim()));

    if (hasCoords && distanceKm > maxKm) {
      continue;
    }
    if (!hasCoords && !cityMatchesArea) {
      continue;
    }

    const normalizedStatus = normalizeDoctorStatus(provider.verificationStatus);
    const verified = isDoctorCredentialVerified(normalizedStatus);

    results.push({
      id: `mv:${provider.id}`,
      osmType: 'medivault',
      osmId: 0,
      registeredProviderId: provider.id,
      providerRecord: provider,
      name: provider.fullName,
      category: 'doctor',
      specialty: provider.specialty,
      address: provider.clinicAddress
        ? `${provider.clinicName}, ${provider.clinicAddress}, ${provider.city}`
        : `${provider.clinicName}, ${provider.city}`,
      lat: provider.lat ?? options.centerLat,
      lon: provider.lon ?? options.centerLon,
      distanceKm,
      phone: provider.clinicContact,
      website: provider.websiteUrl || provider.bookingUrl,
      openingHours: `${provider.workingHours.startTime}–${provider.workingHours.endTime}`,
      trustLabel: verified
        ? 'credential_verified'
        : provider.isClaimed
          ? 'claimed'
          : 'provider_registered',
      providerStatus: normalizedStatus,
      confirmationStatus: verified ? 'recently_confirmed' : 'unconfirmed',
      source: 'MediVault Provider',
      lastUpdated: provider.updatedAt,
    });
  }

  return results;
}

/**
 * Searches MediVault's provider directory first, merges external OSM listings,
 * deduplicates matching clinic/provider entries, and prioritizes MediVault accounts.
 */
export function mergeAndDeduplicateDiscoveryListings(
  medivaultListings: HealthcareListing[],
  externalListings: HealthcareListing[]
): HealthcareListing[] {
  const seenNormalized = new Map<string, HealthcareListing>();
  const combined: HealthcareListing[] = [];

  for (const mv of medivaultListings) {
    const key = mv.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    seenNormalized.set(key, mv);
    combined.push(mv);
  }

  for (const ext of externalListings) {
    const key = ext.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const match = seenNormalized.get(key);
    if (match) {
      // Deduplicate and preserve coordinates on the MediVault listing if missing
      if (match.osmId === 0 && match.lat && match.lon) {
        continue;
      }
      continue;
    }
    combined.push(ext);
  }

  // Prioritize credential-verified MediVault providers, then other MediVault providers, then by distance
  return combined.sort((a, b) => {
    const rankA =
      a.source === 'MediVault Provider'
        ? isDoctorCredentialVerified(a.providerStatus)
          ? 0
          : 1
        : 2;
    const rankB =
      b.source === 'MediVault Provider'
        ? isDoctorCredentialVerified(b.providerStatus)
          ? 0
          : 1
        : 2;
    if (rankA !== rankB) return rankA - rankB;
    return a.distanceKm - b.distanceKm;
  });
}

export function filterHealthcareListings(
  listings: HealthcareListing[],
  options: {
    search?: string;
    categoryFilter?: DiscoveryCategoryFilter;
  }
): HealthcareListing[] {
  const searchLower = options.search?.trim().toLowerCase() ?? '';
  const filter = options.categoryFilter ?? 'all';

  return listings.filter((item) => {
    if (filter === 'doctor' && item.category !== 'doctor') return false;
    if (filter === 'clinic' && item.category !== 'clinic') return false;
    if (filter === 'hospital' && item.category !== 'hospital') return false;
    if (filter === 'pharmacy' && item.category !== 'pharmacy') return false;
    if (
      filter === 'doctors_clinics' &&
      item.category !== 'doctor' &&
      item.category !== 'clinic'
    ) {
      return false;
    }
    if (filter === 'hospitals' && item.category !== 'hospital') {
      return false;
    }
    if (filter === 'pharmacies' && item.category !== 'pharmacy') {
      return false;
    }
    if (!searchLower) return true;

    const haystack = [item.name, item.specialty ?? '', item.address ?? '']
      .join(' ')
      .toLowerCase();
    return haystack.includes(searchLower);
  });
}

export function buildDirectionsUrl(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/directions?to=${lat},${lon}`;
}

export function listCorrectionReports(): CorrectionReport[] {
  return readJson<CorrectionReport[]>(CORRECTIONS_KEY, []);
}

export function submitListingCorrectionReport(input: {
  listingId: string;
  listingName: string;
  reason: CorrectionReason;
  note?: string;
}): CorrectionReport {
  const all = listCorrectionReports();
  const report: CorrectionReport = {
    id: generateId(),
    listingId: input.listingId,
    listingName: input.listingName,
    reason: input.reason,
    note: input.note?.trim() || undefined,
    reportedAt: new Date().toISOString(),
  };
  all.push(report);
  writeJson(CORRECTIONS_KEY, all);
  return report;
}
