import { IMAGE_MAX_BYTES, SocialErrorCode, type ImagePurpose } from '@rewatch/contracts';
import sharp, { type Metadata } from 'sharp';
import { AppError } from './errors';

/** Output size per purpose (cover crop). */
const TARGETS: Record<ImagePurpose, { width: number; height: number }> = {
  avatar: { width: 512, height: 512 },
  banner: { width: 1500, height: 500 },
};

/** Formats we accept, identified from the bytes, never from the Content-Type header. */
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);
/** Decompression-bomb guard: refuse images claiming more pixels than this. */
const MAX_INPUT_PIXELS = 40_000_000;
const MIN_DIMENSION = 64;

export interface ProcessedImage {
  body: Buffer;
  contentType: 'image/webp';
  width: number;
  height: number;
}

const invalidImage = (message: string) => new AppError(400, SocialErrorCode.InvalidImage, message);

/**
 * Validates an uploaded image by its content and re-encodes it: the result is a
 * fresh WebP at a fixed size, with all metadata (EXIF, GPS, ICC comments)
 * dropped. Nothing of the original file is stored.
 */
export async function processImage(input: Buffer, purpose: ImagePurpose): Promise<ProcessedImage> {
  if (input.length === 0) throw invalidImage('The file is empty');
  const limit = IMAGE_MAX_BYTES[purpose];
  if (input.length > limit) {
    throw invalidImage(`A ${purpose} must be ${limit / (1024 * 1024)} MB or smaller`);
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw invalidImage('That file is not an image we can read');
  }
  if (!metadata.format || !ACCEPTED_FORMATS.has(metadata.format)) {
    throw invalidImage('Upload a JPEG, PNG or WebP image');
  }
  if (!metadata.width || !metadata.height) throw invalidImage('That image has no dimensions');
  if (metadata.width * metadata.height > MAX_INPUT_PIXELS)
    throw invalidImage('That image is too large');
  if (metadata.width < MIN_DIMENSION || metadata.height < MIN_DIMENSION) {
    throw invalidImage(`Images must be at least ${MIN_DIMENSION}×${MIN_DIMENSION} pixels`);
  }

  const target = TARGETS[purpose];
  try {
    const { data, info } = await sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      animated: false,
    })
      .rotate() // apply EXIF orientation before the metadata is dropped
      .resize(target.width, target.height, { fit: 'cover', position: 'attention' })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { body: data, contentType: 'image/webp', width: info.width, height: info.height };
  } catch {
    throw invalidImage('That image could not be processed');
  }
}
