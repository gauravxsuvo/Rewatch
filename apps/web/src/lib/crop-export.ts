import { encodeAttempts, sourceRect, type CropView, type Size } from './crop';

type Format = 'image/webp' | 'image/jpeg';

const toBlob = (canvas: HTMLCanvasElement, format: Format, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, quality));

/**
 * Cuts the chosen part out of the photo and saves it at the size the profile uses, as small as
 * it needs to be to fit `target.maxBytes`: first by compressing harder, then by shrinking.
 * WebP when the browser can write it, JPEG when it cannot (Safari answers a WebP request with a
 * PNG, which is far bigger).
 */
export async function exportCrop(
  image: HTMLImageElement,
  view: CropView,
  window: Size,
  target: Size & { maxBytes: number },
): Promise<Blob> {
  const natural = { width: image.naturalWidth, height: image.naturalHeight };
  const from = sourceRect(view, natural, window);
  const canvas = document.createElement('canvas');
  let format: Format = 'image/webp';

  const draw = (scale: number) => {
    canvas.width = Math.round(target.width * scale);
    canvas.height = Math.round(target.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas_unavailable');
    context.imageSmoothingQuality = 'high';
    if (format === 'image/jpeg') {
      // A JPEG has no see-through: give a transparent PNG a white ground.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(
      image,
      from.x,
      from.y,
      from.width,
      from.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  };

  for (const { scale, quality } of encodeAttempts()) {
    draw(scale);
    let blob = await toBlob(canvas, format, quality);
    if (blob && format === 'image/webp' && blob.type !== 'image/webp') {
      format = 'image/jpeg';
      draw(scale);
      blob = await toBlob(canvas, format, quality);
    }
    if (blob && blob.size <= target.maxBytes) return blob;
  }
  throw new Error('too_big');
}
