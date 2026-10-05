import { IMAGE_MAX_BYTES, type ImagePurpose } from '@rewatch/contracts';

export interface Size {
  width: number;
  height: number;
}

/**
 * Where the photo sits behind the crop window: `zoom` is 1 when it just covers the window, and
 * `x`/`y` are how far the photo's centre is from the window's centre, in screen pixels.
 */
export interface CropView {
  zoom: number;
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MAX_ZOOM = 4;

/** What each kind of picture is cropped to and saved as. */
export const CROP_TARGETS: Record<ImagePurpose, Size & { maxBytes: number }> = {
  avatar: { width: 512, height: 512, maxBytes: IMAGE_MAX_BYTES.avatar },
  banner: { width: 1500, height: 500, maxBytes: IMAGE_MAX_BYTES.banner },
};

/** The biggest file the page will open to crop. It is shrunk before it is uploaded. */
export const PICK_MAX_BYTES = 15 * 1024 * 1024;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The scale at which a photo just covers the window. */
export const coverScale = (image: Size, window: Size) =>
  Math.max(window.width / image.width, window.height / image.height);

/** Keeps the zoom in range and the window inside the photo, so there is never an empty edge. */
export function clampView(view: CropView, image: Size, window: Size): CropView {
  const zoom = clamp(view.zoom, 1, MAX_ZOOM);
  const scale = coverScale(image, window) * zoom;
  const slackX = Math.max(0, (image.width * scale - window.width) / 2);
  const slackY = Math.max(0, (image.height * scale - window.height) / 2);
  // `+ 0` turns a negative zero into a zero.
  return { zoom, x: clamp(view.x, -slackX, slackX) + 0, y: clamp(view.y, -slackY, slackY) + 0 };
}

/** Zooms about the middle of the window, so what is in the middle stays there. */
export function zoomTo(view: CropView, zoom: number, image: Size, window: Size): CropView {
  const next = clamp(zoom, 1, MAX_ZOOM);
  const ratio = next / view.zoom;
  return clampView({ zoom: next, x: view.x * ratio, y: view.y * ratio }, image, window);
}

/** The part of the photo, in its own pixels, that the window shows. */
export function sourceRect(view: CropView, image: Size, window: Size): Rect {
  const scale = coverScale(image, window) * view.zoom;
  const width = window.width / scale;
  const height = window.height / scale;
  return {
    x: image.width / 2 - view.x / scale - width / 2,
    y: image.height / 2 - view.y / scale - height / 2,
    width,
    height,
  };
}

/** How much to shrink the output, then how hard to compress it, until it fits. Best first. */
export function encodeAttempts(): Array<{ scale: number; quality: number }> {
  const attempts: Array<{ scale: number; quality: number }> = [];
  for (const scale of [1, 0.85, 0.7, 0.55]) {
    for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5]) attempts.push({ scale, quality });
  }
  return attempts;
}

/** "1 MB", "2 MB" for the limits shown to people. */
export const megabytes = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
