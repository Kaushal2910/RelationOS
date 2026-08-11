import { Image } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';

/**
 * Downscale picked photos before upload (cost hardening, 2026-08-09).
 * A 12MP camera photo is ~3-6MB; resizing to <=1600px + JPEG 0.8 makes it
 * ~200-400KB — a 10-15x cut in storage AND egress. `quality: 0.8` is kept to
 * match the existing picker settings.
 *
 * Best-effort by design: if the size can't be read (web, exotic URI) or the
 * manipulator fails, the ORIGINAL uri is returned so the user flow never
 * blocks on resizing. Small images are never upscaled.
 */
const DEFAULT_MAX_DIM = 1600;

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
}

export async function resizeIfNeeded(
  uri: string,
  opts: { maxDim?: number; quality?: number } = {}
): Promise<string> {
  const maxDim = opts.maxDim ?? DEFAULT_MAX_DIM;
  try {
    const { width, height } = await getImageSize(uri);
    if (width <= maxDim && height <= maxDim) return uri;

    // Preserve aspect ratio; scale down the longer edge only.
    const resize = width >= height ? { width: maxDim } : { height: maxDim };
    const result = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize }],
      { compress: opts.quality ?? 0.8, format: ImageManipulator.SaveFormat.JPEG }
    );
    return result.uri;
  } catch {
    return uri; // resizing is a bonus, never a blocker
  }
}
