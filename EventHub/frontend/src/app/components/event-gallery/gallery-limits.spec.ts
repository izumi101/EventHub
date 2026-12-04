import { galleryErrorMessage, fileProblem, GALLERY_MAX_BYTES } from './gallery-limits';

const msg = (key: string) => `${key} {"max":6,"mb":8}`;
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

function file(type: string, size: number): File {
  const f = new File(['x'], 'a', { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

describe('fileProblem', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s up to 8 MB', (type) => {
    expect(fileProblem(file(type, 1))).toBeNull();
    expect(fileProblem(file(type, GALLERY_MAX_BYTES))).toBeNull();
  });

  it.each(['image/gif', 'image/svg+xml', 'image/heic', 'application/pdf', ''])(
    'rejects the type "%s"',
    (type) => {
      expect(fileProblem(file(type, 100))).toBe('type');
    },
  );

  it('rejects a file over 8 MB and an empty one', () => {
    expect(fileProblem(file('image/jpeg', GALLERY_MAX_BYTES + 1))).toBe('size');
    expect(fileProblem(file('image/jpeg', 0))).toBe('empty');
  });
});

describe('galleryErrorMessage', () => {
  const bad = (error: unknown, status = 400) => ({ status, error });

  it.each([
    ['image_missing', 'eventForm.photosErrImageMissing'],
    ['image_too_large', 'eventForm.photosErrImageTooLarge'],
    ['image_invalid', 'eventForm.photosErrImageInvalid'],
    ['image_type_not_allowed', 'eventForm.photosErrImageType'],
    ['image_too_many_pixels', 'eventForm.photosErrImagePixels'],
    ['gallery_full', 'eventForm.photosErrGalleryFull'],
    ['gallery_order_mismatch', 'eventForm.photosErrOrder'],
    ['gallery_invalid_metadata', 'eventForm.photosErrMetadata'],
  ])('maps the API code %s', (code, key) => {
    expect(galleryErrorMessage(bad({ error: 'x', code }), t)).toBe(msg(key));
  });

  it('passes the limits for the messages that mention them', () => {
    expect(galleryErrorMessage(bad({ code: 'gallery_full' }), t)).toContain('"max":6');
    expect(galleryErrorMessage(bad({ code: 'image_too_large' }), t)).toContain('"mb":8');
  });

  it('maps the field error of a too long description (no code)', () => {
    expect(galleryErrorMessage(bad({ alt_text: ['Ensure this field has no more…'] }), t)).toBe(
      msg('eventForm.photosErrAltLong'),
    );
  });

  it("maps a network failure and nginx's 413", () => {
    expect(galleryErrorMessage({ status: 0, error: new ProgressEvent('error') }, t)).toBe(
      msg('eventForm.photosErrNetwork'),
    );
    expect(galleryErrorMessage(bad('<html>413</html>', 413), t)).toBe(
      msg('eventForm.photosErrImageTooLarge'),
    );
  });

  it('falls back to the generic text for an unknown code, a 500 or garbage', () => {
    for (const err of [
      bad({ code: 'brand_new' }),
      bad(null, 500),
      bad({ detail: 'x' }, 403),
      'x',
    ]) {
      expect(galleryErrorMessage(err, t)).toBe(msg('eventForm.photosErrGeneric'));
    }
  });
});
