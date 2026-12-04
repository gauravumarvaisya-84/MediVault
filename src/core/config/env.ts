/**
 * Safe runtime configuration reader for MediVault.
 * Never embeds secrets; validates optional URLs and falls back to Local-First mode.
 */

export type AppEnvironment = 'development' | 'production' | 'test';

export interface AppConfig {
  appName: string;
  env: AppEnvironment;
  cloudSyncEnabled: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  geoapifyApiKey: string | null;
  mapboxAccessToken: string | null;
  discoveryAppId: string;
}

const PLACEHOLDER_TOKENS = ['your-project', 'example', 'changeme', 'placeholder'];

function isValidHttpsUrl(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (PLACEHOLDER_TOKENS.some((token) => trimmed.toLowerCase().includes(token))) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isUsablePublicKey(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < 20) return false;
  return !PLACEHOLDER_TOKENS.some((token) => trimmed.toLowerCase().includes(token));
}

export function parseAppConfig(rawEnv: Record<string, string | undefined>): AppConfig {
  const envValue = rawEnv.VITE_APP_ENV?.trim();
  const env: AppEnvironment =
    envValue === 'production' || envValue === 'test' ? envValue : 'development';

  const supabaseUrl = isValidHttpsUrl(rawEnv.VITE_SUPABASE_URL)
    ? rawEnv.VITE_SUPABASE_URL.trim()
    : null;
  const supabaseAnonKey = isUsablePublicKey(rawEnv.VITE_SUPABASE_ANON_KEY)
    ? rawEnv.VITE_SUPABASE_ANON_KEY.trim()
    : null;

  const geoapifyApiKey = isUsablePublicKey(rawEnv.VITE_GEOAPIFY_API_KEY)
    ? rawEnv.VITE_GEOAPIFY_API_KEY.trim()
    : null;
  const mapboxAccessToken = isUsablePublicKey(rawEnv.VITE_MAPBOX_ACCESS_TOKEN)
    ? rawEnv.VITE_MAPBOX_ACCESS_TOKEN.trim()
    : null;

  const discoveryAppId = rawEnv.VITE_DISCOVERY_APP_ID?.trim() || 'MediVault/0.1.0';

  return {
    appName: 'MediVault',
    env,
    cloudSyncEnabled: Boolean(supabaseUrl && supabaseAnonKey),
    supabaseUrl,
    supabaseAnonKey,
    geoapifyApiKey,
    mapboxAccessToken,
    discoveryAppId,
  };
}

export function getAppConfig(): AppConfig {
  return parseAppConfig(import.meta.env as Record<string, string | undefined>);
}
