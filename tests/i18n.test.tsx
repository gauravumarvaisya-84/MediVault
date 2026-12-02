import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { LOCALE_DICTIONARIES, SUPPORTED_LANGUAGES, translate } from '../src/core/i18n/i18n';

describe('Stage 1 Localization (EN / HI / GU)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('maintains 100% translation key parity across English, Hindi, and Gujarati with no empty values', () => {
    const enKeys = Object.keys(LOCALE_DICTIONARIES.en).sort();

    for (const lang of SUPPORTED_LANGUAGES) {
      const dict = LOCALE_DICTIONARIES[lang];
      expect(Object.keys(dict).sort()).toEqual(enKeys);
      for (const key of enKeys) {
        const value = dict[key as keyof typeof dict];
        expect(typeof value).toBe('string');
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('interpolates parameters cleanly', () => {
    expect(translate('en', 'theme.currentResolved', { mode: 'Light Mode' })).toBe(
      'Active appearance: Light Mode'
    );
  });

  it('switches UI language live on initial onboarding screen and persists selection', () => {
    render(<App skipSplash />);

    expect(screen.getByText('Welcome to MediVault')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी (Hindi)' }));
    expect(document.documentElement.lang).toBe('hi');
    expect(window.localStorage.getItem('medivault.language')).toBe('hi');
    expect(screen.getByText('मेडीवॉल्ट में आपका स्वागत है')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ગુજરાતી (गुजराती)' }));
    expect(document.documentElement.lang).toBe('gu');
    expect(window.localStorage.getItem('medivault.language')).toBe('gu');
    expect(screen.getByText('મેડીવોલ્ટમાં આપનું સ્વાગત છે')).toBeInTheDocument();
  });
});
