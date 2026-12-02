/**
 * Approved MediVault brand and UI color palette.
 * Supporting semantic colors are restricted to status badges and alerts.
 */
export const APPROVED_PALETTE = {
  primaryForestGreen: '#1E6F50',
  darkPineGreen: '#164232',
  softMintTint: '#E8F3EE',
  offWhiteCream: '#F7FAF8',
  pureWhite: '#FFFFFF',
  slateGray: '#5C6F68',
  mutedGray: '#8A9993',
} as const;

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
