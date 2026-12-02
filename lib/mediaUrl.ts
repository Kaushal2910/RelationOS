import { ENV } from './env';

/**
 * Media URL resolver (PR 1.2).
 *
 * Venue media is stored in the data_feeding release as *relative* paths
 * (e.g. `venues/pune/kaas.jpg`) with a public CDN base in
 * `EXPO_PUBLIC_CDN_URL`. Older seed rows may still carry absolute
 * `https://` URLs (Cloudinary / Supabase objects) — those pass through
 * unchanged. Null/empty stays null so the caller keeps its placeholder UI.
 */
export function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  const base = ENV.EXPO_PUBLIC_CDN_URL;
  if (!base) return null;
  return `${base.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`;
}
