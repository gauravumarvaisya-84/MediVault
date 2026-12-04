/**
 * URL and tel: URI sanitization helpers to prevent javascript:/data: injection
 * from external OpenStreetMap tags or user-entered website fields.
 */

export function sanitizeHttpUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizePhoneForTel(rawPhone: string | undefined): string | null {
  if (!rawPhone) return null;
  const cleaned = rawPhone.replace(/[^\d+\-\s()]/g, '').trim();
  return cleaned.length >= 3 ? cleaned : null;
}

const SAFE_EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function sanitizeMailtoEmail(rawEmail: string | undefined): string | null {
  if (!rawEmail) return null;
  const trimmed = rawEmail.trim();
  if (!trimmed || trimmed.length > 160) return null;
  if (/[\r\n<>]/.test(trimmed)) return null;
  return SAFE_EMAIL_PATTERN.test(trimmed) ? trimmed : null;
}
