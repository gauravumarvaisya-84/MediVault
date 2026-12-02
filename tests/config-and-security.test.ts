import { describe, expect, it } from 'vitest';
import { getAppConfig, parseAppConfig } from '../src/core/config/env';

describe('Stage 1 Security & Config Baseline', () => {
  it('defaults to Local-First mode when Supabase env vars are missing or placeholders', () => {
    const emptyConfig = parseAppConfig({});
    expect(emptyConfig.appName).toBe('MediVault');
    expect(emptyConfig.cloudSyncEnabled).toBe(false);
    expect(emptyConfig.supabaseUrl).toBeNull();
    expect(emptyConfig.supabaseAnonKey).toBeNull();

    const placeholderConfig = parseAppConfig({
      VITE_SUPABASE_URL: 'https://your-project.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'placeholder-key-1234567890',
    });
    expect(placeholderConfig.cloudSyncEnabled).toBe(false);
  });

  it('rejects non-http(s) Supabase URLs and short keys', () => {
    const unsafeConfig = parseAppConfig({
      VITE_SUPABASE_URL: 'javascript:alert(1)',
      VITE_SUPABASE_ANON_KEY: 'short',
    });
    expect(unsafeConfig.cloudSyncEnabled).toBe(false);
    expect(unsafeConfig.supabaseUrl).toBeNull();
    expect(unsafeConfig.supabaseAnonKey).toBeNull();
  });

  it('enables cloud sync only when a valid URL and usable public key are provided', () => {
    const validConfig = parseAppConfig({
      VITE_APP_ENV: 'production',
      VITE_SUPABASE_URL: 'https://abc123.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_anon_key_payload',
    });
    expect(validConfig.env).toBe('production');
    expect(validConfig.cloudSyncEnabled).toBe(true);
    expect(validConfig.supabaseUrl).toBe('https://abc123.supabase.co');
  });

  it('reads runtime config safely with no embedded secrets', () => {
    const runtimeConfig = getAppConfig();
    expect(runtimeConfig.cloudSyncEnabled).toBe(false);
    expect(runtimeConfig.discoveryAppId).toBe('MediVault/0.1.0');
  });
});
