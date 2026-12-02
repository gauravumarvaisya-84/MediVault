import { describe, expect, it } from 'vitest';
import { sanitizeHttpUrl, sanitizePhoneForTel } from '../src/core/security/urlSafety';
import themeCssRaw from '../src/core/theme/theme.css?raw';
import { LOCALE_DICTIONARIES, SUPPORTED_LANGUAGES } from '../src/core/i18n/i18n';
import manifestRaw from '../public/manifest.webmanifest?raw';
import swCode from '../public/sw.js?raw';
import icon192 from '../public/assets/icon-192.png';
import icon512 from '../public/assets/icon-512.png';

describe('Stage 10 Security, Accessibility & Localization Final Audit', () => {
  it('sanitizes external HTTP/HTTPS URLs and blocks javascript:/data: XSS vectors', () => {
    expect(sanitizeHttpUrl('https://clinic.example.org/book')).toBe(
      'https://clinic.example.org/book'
    );
    expect(sanitizeHttpUrl('http://hospital.example.in')).toBe(
      'http://hospital.example.in/'
    );
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHttpUrl('   ')).toBeNull();
    expect(sanitizeHttpUrl(undefined)).toBeNull();
  });

  it('sanitizes phone numbers for tel: links', () => {
    expect(sanitizePhoneForTel('+91 731-555 0101')).toBe('+91 731-555 0101');
    expect(sanitizePhoneForTel('javascript:123')).toBe('123');
    expect(sanitizePhoneForTel('abc')).toBeNull();
  });

  it('includes reduced-motion accessibility support in theme.css', () => {
    expect(themeCssRaw).toContain('prefers-reduced-motion: reduce');
  });

  it('guarantees 100% EN/HI/GU localization key parity across all 10 stages', () => {
    const enKeys = Object.keys(LOCALE_DICTIONARIES.en).sort();
    expect(enKeys.length).toBeGreaterThan(200);

    for (const lang of SUPPORTED_LANGUAGES) {
      const dict = LOCALE_DICTIONARIES[lang];
      expect(Object.keys(dict).sort()).toEqual(enKeys);
    }
  });

  it('provides valid installable PWA manifest icons and offline service worker', () => {
    expect(icon192).toBeTruthy();
    expect(icon512).toBeTruthy();

    const manifest = JSON.parse(manifestRaw) as {
      display: string;
      icons: Array<{ src: string; sizes: string }>;
    };
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);

    expect(swCode).toContain("addEventListener('install'");
    expect(swCode).toContain("addEventListener('activate'");
    expect(swCode).toContain("addEventListener('fetch'");
  });
});
