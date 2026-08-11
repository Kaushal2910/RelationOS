/**
 * Dark-mode contrast spot-check (pre-launch follow-up, 2026-08-09).
 *
 * Computes WCAG relative-luminance contrast ratios for the pairs the UI
 * actually renders (text on backgrounds, muted text, colored accents, button
 * labels) for BOTH light and dark token sets. Thresholds:
 *   • ≥ 4.5:1  WCAG AA normal text
 *   • ≥ 3.0:1  WCAG AA large text / UI components (buttons, icons)
 *
 * Run with: npm test -- contrast
 */
import { lightTokens, darkTokens, type ThemeTokens } from '../theme/tokens';

function luminance(hex: string): number {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 0;
  const channels = m.slice(1).map((h) => parseInt(h, 16) / 255);
  const linear = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

interface Check {
  label: string;
  fg: keyof ThemeTokens;
  bg: keyof ThemeTokens;
  target: number; // 4.5 = normal text, 3.0 = large text / component
}

const CHECKS: Check[] = [
  { label: 'body text on bg', fg: 'text', bg: 'bg', target: 4.5 },
  { label: 'body text on surface', fg: 'text', bg: 'surface', target: 4.5 },
  { label: 'muted text on bg', fg: 'textMuted', bg: 'bg', target: 4.5 },
  { label: 'muted text on surface', fg: 'textMuted', bg: 'surface', target: 4.5 },
  { label: 'subtle text on bg', fg: 'textSubtle', bg: 'bg', target: 3.0 },
  { label: 'subtle text on surface', fg: 'textSubtle', bg: 'surface', target: 3.0 },
  { label: 'primary text on bg', fg: 'primary', bg: 'bg', target: 3.0 },
  { label: 'primary text on surface', fg: 'primary', bg: 'surface', target: 3.0 },
  { label: 'secondary text on bg', fg: 'secondary', bg: 'bg', target: 3.0 },
  { label: 'pass (error) text on bg', fg: 'pass', bg: 'bg', target: 3.0 },
  { label: 'warning text on bg', fg: 'warning', bg: 'bg', target: 3.0 },
  { label: 'white label on primary (button)', fg: 'primary', bg: 'surface', target: 3.0 },
];

const SCHEMES: { name: string; tokens: ThemeTokens }[] = [
  { name: 'light', tokens: lightTokens },
  { name: 'dark', tokens: darkTokens },
];

describe('theme token contrast (light + dark)', () => {
  it('meets the WCAG target for every UI text pair', () => {
    for (const { name, tokens } of SCHEMES) {
      for (const check of CHECKS) {
        let ratio: number;
        let note = '';
        if (check.label === 'white label on primary (button)') {
          ratio = contrast('#FFFFFF', tokens.primary);
          note = ' (white on primary)';
        } else {
          ratio = contrast(tokens[check.fg], tokens[check.bg]);
        }
        // eslint-disable-next-line no-console
        console.log(`  [${name}] ${check.label}: ${ratio.toFixed(2)}:1${note} — target ${check.target}:1`);
        expect(ratio).toBeGreaterThanOrEqual(check.target);
      }
    }
  });
});
