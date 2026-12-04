import { apiErrorBody, apiErrorStatus } from '../../api/api-error';

/** Mirrors `MAX_IMAGES_PER_EVENT` and the upload checks of backend/events/gallery.py. */
export const GALLERY_MAX_IMAGES = 6;
export const GALLERY_MAX_MB = 8;
export const GALLERY_MAX_BYTES = GALLERY_MAX_MB * 1024 * 1024;
export const GALLERY_ALLOWED_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
export const GALLERY_ALT_MAX = 200;

/** The browser-side verdict on one picked file; `null` when it may be uploaded. */
export type FileProblem = 'type' | 'size' | 'empty';

export function fileProblem(file: File): FileProblem | null {
  if (!GALLERY_ALLOWED_TYPES.includes(file.type)) return 'type';
  if (file.size === 0) return 'empty';
  if (file.size > GALLERY_MAX_BYTES) return 'size';
  return null;
}

/** Translation key per `code` the gallery API answers a 400 with. */
const CODE_KEYS: Readonly<Record<string, string>> = {
  image_missing: 'eventForm.photosErrImageMissing',
  image_too_large: 'eventForm.photosErrImageTooLarge',
  image_invalid: 'eventForm.photosErrImageInvalid',
  image_type_not_allowed: 'eventForm.photosErrImageType',
  image_too_many_pixels: 'eventForm.photosErrImagePixels',
  gallery_full: 'eventForm.photosErrGalleryFull',
  gallery_order_mismatch: 'eventForm.photosErrOrder',
  gallery_invalid_metadata: 'eventForm.photosErrMetadata',
};

/**
 * The localized reason a gallery request failed: by the API's `code`, by the
 * field error DRF sends for an over-long description (no code), by network
 * failure or nginx's 413, else a generic text.
 */
export function galleryErrorMessage(
  err: unknown,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  const params = { max: GALLERY_MAX_IMAGES, mb: GALLERY_MAX_MB };
  const body = apiErrorBody(err);
  const code = body?.['code'];
  if (typeof code === 'string' && code in CODE_KEYS) return t(CODE_KEYS[code], params);
  if (body && 'alt_text' in body) return t('eventForm.photosErrAltLong', params);
  const status = apiErrorStatus(err);
  if (status === 0) return t('eventForm.photosErrNetwork', params);
  if (status === 413) return t('eventForm.photosErrImageTooLarge', params);
  return t('eventForm.photosErrGeneric', params);
}
