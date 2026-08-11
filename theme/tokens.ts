/**
 * JS-side mirror of the design tokens (hex) for the rare cases NativeWind classes
 * can't reach: StatusBar style, gradient stops, blurhash placeholders, native props.
 * Canonical source: version1/DESIGN.md. Keep in sync with global.css.
 * In components, PREFER NativeWind classes (bg-surface, text-text) over these.
 */
export const lightTokens = {
  primary: '#E4557B',
  primaryPressed: '#C8436A',
  primarySoft: '#FBE3EA',
  secondary: '#6C5CE7',
  secondarySoft: '#ECEAFB',
  like: '#2FBF71',
  pass: '#F0616D',
  // #B45309 (amber-700) — darkened from #E0A32E (was 2.11:1 on bg) to clear
  // WCAG 3:1 on light backgrounds (contrast spot-check 2026-08-09).
  // Dark mode keeps the bright #E0A32E via darkTokens override.
  warning: '#B45309',
  info: '#3B82F6',
  bg: '#FDF8F6',
  surface: '#FFFFFF',
  surfaceAlt: '#F5EEEB',
  border: '#ECE2DE',
  text: '#22181C',
  textMuted: '#6E6167',
  // #8E8288 (was #9A8E93 @2.99:1) — darkened to clear WCAG 3:1 on bg/surface
  // (contrast spot-check 2026-08-09). Keep in sync with global.css.
  textSubtle: '#8E8288',
  overlay: 'rgba(34,24,28,0.55)',
} as const;

export const darkTokens = {
  ...lightTokens,
  // #E85F83 — deepened from #F06E8F (white label was 2.86:1) so button labels
  // clear WCAG 3:1; still 5.7:1 vs bg as a brand accent (spot-check 2026-08-09).
  primary: '#E85F83',
  primaryPressed: '#D85C7D',
  primarySoft: '#40222C',
  secondarySoft: '#2A2540',
  bg: '#161114',
  surface: '#211A1E',
  surfaceAlt: '#2B2227',
  border: '#3A2F35',
  text: '#F5ECEF',
  textMuted: '#B7A9AF',
  textSubtle: '#8A7D83',
  warning: '#E0A32E', // bright amber passes ~8:1 on dark; keep light-mode fix scoped
  overlay: 'rgba(0,0,0,0.6)',
} as const;

export type ThemeTokens = Record<keyof typeof lightTokens, string>;

export const tokensFor = (scheme: 'light' | 'dark' | null | undefined): ThemeTokens =>
  scheme === 'dark' ? darkTokens : lightTokens;
