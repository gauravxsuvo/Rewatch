import 'server-only';
import sharp from 'sharp';
import { apiBaseUrl } from '@/lib/api/edge';
import { isFileOnCdn } from '@/lib/media';
import { isTrustedArtwork } from '@/lib/share';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const FETCH_TIMEOUT_MS = 4000;

export interface ImageShape {
  width: number;
  height: number;
  format: 'png' | 'jpeg';
}

/** Sizes the pictures are drawn at, doubled so they stay sharp on a phone. */
export const SHAPES = {
  avatar: { width: 408, height: 408, format: 'png' },
  /** A poster (2:3) on the 9:16 card. */
  poster: { width: 392, height: 588, format: 'jpeg' },
  square: { width: 392, height: 392, format: 'jpeg' },
  /** Bigger covers for the 1200 by 630 previews. */
  posterLarge: { width: 600, height: 900, format: 'jpeg' },
  squareLarge: { width: 720, height: 720, format: 'jpeg' },
  portrait: { width: 520, height: 520, format: 'png' },
  /** An episode still. */
  still: { width: 640, height: 360, format: 'jpeg' },
  /** A banner or backdrop behind a preview. */
  backdrop: { width: 1200, height: 630, format: 'jpeg' },
} as const satisfies Record<string, ImageShape>;

/**
 * A picture as a data address the renderer can draw, or null if it cannot be had in time.
 * The renderer reads only JPEG and PNG, and profile pictures are WebP, so every picture is
 * re-encoded here, cut to the size it is drawn at.
 */
export async function fetchImage(url: string, shape: ImageShape): Promise<string | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: 'force-cache',
    });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !IMAGE_TYPES.has(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
    const image = sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, animated: false })
      .rotate()
      .resize(shape.width, shape.height, { fit: 'cover' });
    const out =
      shape.format === 'png'
        ? await image.png().toBuffer()
        : await image.flatten({ background: '#1b1b1f' }).jpeg({ quality: 86 }).toBuffer();
    return `data:image/${shape.format};base64,${out.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * A profile picture or a banner: a path the API serves (`/v1/files/…`) or, once uploads sit
 * behind a CDN, the full https address of the file.
 */
export const fetchUpload = (path: string | null, shape: ImageShape) =>
  path
    ? fetchImage(isFileOnCdn(path) ? path : `${apiBaseUrl()}${path}`, shape)
    : Promise.resolve(null);

/** Artwork from a catalog provider; only the hosts the site already shows artwork from. */
export const fetchArtwork = (url: string | null, shape: ImageShape) =>
  url && isTrustedArtwork(url) ? fetchImage(url, shape) : Promise.resolve(null);
