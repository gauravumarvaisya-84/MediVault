import { neon } from '@neondatabase/serverless';

export function getDatabaseUrl(
  env: Record<string, string | undefined> = process.env
): string | null {
  const url = env.POSTGRES_URL?.trim() || env.DATABASE_URL?.trim() || '';
  if (!url) return null;
  if (!/^postgres(?:ql)?:\/\//i.test(url)) {
    return null;
  }
  return url;
}

export function getSqlClient(
  env: Record<string, string | undefined> = process.env
) {
  const url = getDatabaseUrl(env);
  if (!url) return null;
  return neon(url);
}

let schemaInitialized = false;

export async function ensureMedixSchema(
  sql: NonNullable<ReturnType<typeof getSqlClient>>
): Promise<void> {
  if (schemaInitialized) return;

  await sql`
    CREATE TABLE IF NOT EXISTS medix_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      mobile TEXT,
      role TEXT NOT NULL CHECK (role IN ('user', 'doctor')),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      disabled BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS medix_chat_messages (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK (sender_role IN ('patient', 'provider')),
      sender_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_medix_chat_scope
    ON medix_chat_messages (owner_user_id, profile_id, provider_id, created_at)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS medix_doctors (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      clinic_name TEXT NOT NULL,
      clinic_address TEXT NOT NULL,
      city TEXT NOT NULL,
      lat DOUBLE PRECISION,
      lon DOUBLE PRECISION,
      clinic_contact TEXT,
      email TEXT,
      verification_status TEXT NOT NULL DEFAULT 'registered',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS medix_reports (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT 'general',
      report_date TEXT NOT NULL,
      provider_name TEXT,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      data_url TEXT,
      shared_doctor_id TEXT,
      shared_doctor_name TEXT,
      allowed_folders TEXT,
      visibility TEXT NOT NULL DEFAULT 'private',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    ALTER TABLE medix_reports
    ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private'
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_medix_reports_owner
    ON medix_reports (owner_user_id, profile_id, folder)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_medix_reports_doctor_share
    ON medix_reports (shared_doctor_id, folder)
  `;

  schemaInitialized = true;
}
