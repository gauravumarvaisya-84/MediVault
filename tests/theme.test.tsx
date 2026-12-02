import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import themeCssRaw from '../src/core/theme/theme.css?raw';
import { ThemeProvider, useTheme } from '../src/core/theme/ThemeProvider';
import { APPROVED_PALETTE, ThemeMode } from '../src/core/theme/tokens';

function ThemeTestHarness() {
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();
  return (
    <div>
      <span data-testid="theme-mode">{themeMode}</span>
      <span data-testid="resolved-theme">{resolvedTheme}</span>
      {(['light', 'dark', 'system'] as ThemeMode[]).map((mode) => (
        <button key={mode} type="button" onClick={() => setThemeMode(mode)}>
          {mode}
        </button>
      ))}
    </div>
  );
}

describe('Stage 1 Theme System', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('uses the approved MediVault color palette constants', () => {
    expect(APPROVED_PALETTE).toEqual({
      primaryForestGreen: '#1E6F50',
      darkPineGreen: '#164232',
      softMintTint: '#E8F3EE',
      offWhiteCream: '#F7FAF8',
      pureWhite: '#FFFFFF',
      slateGray: '#5C6F68',
      mutedGray: '#8A9993',
    });
  });

  it('uses Noto Sans primary font with script-specific Devanagari and Gujarati stacks', () => {
    expect(themeCssRaw).toContain("'Noto Sans'");
    expect(themeCssRaw).toContain("html[lang='hi']");
    expect(themeCssRaw).toContain("'Noto Sans Devanagari'");
    expect(themeCssRaw).toContain("html[lang='gu']");
    expect(themeCssRaw).toContain("'Noto Sans Gujarati'");
  });

  it('defaults to system mode and respects system dark preference', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    render(
      <ThemeProvider>
        <ThemeTestHarness />
      </ThemeProvider>
    );

    expect(screen.getByTestId('theme-mode')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    window.matchMedia = originalMatchMedia;
  });

  it('switches between Light, Dark, and System modes and persists to localStorage', () => {
    render(
      <ThemeProvider>
        <ThemeTestHarness />
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'dark' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('medivault.themeMode')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: 'light' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem('medivault.themeMode')).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: 'system' }));
    expect(window.localStorage.getItem('medivault.themeMode')).toBe('system');
  });
});
