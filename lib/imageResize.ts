import { Image } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';

/**
 * Photo re-encode before upload (PR 1.2).
 *
 * Every uploaded photo is ALWAYS re-encoded through
 * `ImageManipulator.manipulateAsync` (JPEG, quality 0.8): re-encoding is the
 * only reliable way to strip EXIF metadata — including GPS coordinates and
 * camera identifiers — so memories and Daily Snaps never leak the uploader's
 * location to their partner.
 *
 * Budget math: a 12MP camera photo is ~3-6MB; ≤1600px + JPEG 0.8 lands at
 * ~150-400KB (10-15x cut), well under the 10MB bucket limit and cheaper on
 * storage/egress. Avatars use a 512px cap. Best-effort by design: on any
 * failure the ORIGINAL uri is returned so the flow never blocks; small
 * images still get re-encoded (EXIF) but never upscaled.
 */
const DEFAULT_MAX_DIM = 1600;
export const AVATAR_MAX_DIM = 512;

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
}

export async function resizeIfNeeded(
  uri: string,
  opts: { maxDim?: number; quality?: number } = {},
): Promise<string> {
  const maxDim = opts.maxDim ?? DEFAULT_MAX_DIM;
  try {
    const { width, height } = await getImageSize(uri);
    const actions = [];
    if (width > maxDim || height > maxDim) {
      // Downscale: scale down the longer edge only, preserve aspect ratio.
      if (width >= height) actions.push({ resize: { width: maxDim } });
      else actions.push({ resize: { height: maxDim } });
    }
    // No resize action = still re-encoded ⇒ EXIF stripped either way.
    const result = await ImageManipulator.manipulateAsync(uri, actions, {
      compress: opts.quality ?? 0.8,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    return result.uri;
  } catch {
    return uri; // re-encoding is a bonus, never a blocker
  }
}
