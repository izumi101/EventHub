# Event photo gallery

## Agent Entry

- Purpose: contract for event photos: model, image processing, API, UI, demo photos, serving.
- Read when: touching event images, the event page media, cards, the event form or the demo photo seed.
- Canonical: Yes. Code: `backend/events/gallery.py`, `backend/events/models.py` (`EventImage`), `backend/events/views/gallery.py`, `backend/events/management/commands/seed_event_photos.py`, `frontend/src/app/components/event-gallery/`, `frontend/src/app/components/event-form/`.
- Related: `DEMO_DATA.md`, `DEPLOY.md`, `ORGANIZER_DASHBOARD.md` (clone).

## Why

Until 2026-12 an event had one optional `image` and no seeded event had any, so every card showed a category gradient. An event now has an ordered gallery of up to 6 photos; the first photo is the cover. All 76 demo events get 3–4 free-licensed photos (296 in total).

## Model `EventImage` (app `events`, schema `events`)

| Field | Type | Notes |
|---|---|---|
| `event` | FK `Event`, `on_delete=CASCADE`, `related_name='images'` | |
| `position` | `PositiveSmallIntegerField`, default 0 | 0 = cover. Dense `0..n-1` after every write. |
| `image` | `ImageField` | Large WebP, longest side ≤ 1600 px. Path `events/gallery/<event_id>/<uuid4 hex>.webp`. |
| `thumbnail` | `ImageField` | WebP, longest side ≤ 640 px. Path `events/gallery/<event_id>/<same uuid>-thumb.webp`. |
| `width`, `height` | `PositiveIntegerField` | Of the large image. |
| `alt_text` | `CharField(200)`, blank | Shown as `alt`; empty → UI uses the event title. |
| `credit` | `CharField(200)`, blank | Author, e.g. "Jane Doe / Wikimedia Commons". |
| `license` | `CharField(50)`, blank | e.g. "CC BY 4.0", "CC0". |
| `source_url` | `URLField(500)`, blank | Original page of the photo. |
| `uploaded_by` | FK user, `SET_NULL`, null | |
| `created_at` | `DateTimeField(auto_now_add)` | |

`Meta.ordering = ('position', 'id')`, index on `(event, position)`. `MAX_IMAGES_PER_EVENT = 6` (constant in `events/gallery.py`).

File names are random and never reused, so files are immutable: nginx serves `media/events/gallery/` with `Cache-Control: public, max-age=31536000, immutable`.

## Processing (`events/gallery.py`)

Every upload (API, seed) goes through one function. Checks, in order; each failure is a `ValidationError` with a `code`:

1. size ≤ 8 MB (`image_too_large`). nginx and Caddy cap a request at 10 MB, one file per request.
2. Pillow `verify()` succeeds (`image_invalid`); re-open after verify.
3. real format (Pillow `format`, not the client's content type) in JPEG, PNG, WEBP (`image_type_not_allowed`).
4. width × height ≤ 40 000 000 pixels, checked before decoding the pixels (`image_too_many_pixels`); decompression-bomb warnings are errors.
5. `ImageOps.exif_transpose`, then convert to RGB (RGBA/LA/P with transparency → RGBA; WebP keeps alpha).
6. large: `thumbnail((1600, 1600), LANCZOS)`, `WEBP quality=82 method=6`; thumbnail: `(640, 640)`, `quality=78`. No EXIF/ICC/XMP is written, so GPS and camera data are stripped.

Service functions (all in `events/gallery.py`, transactional):

- `add_image(event, uploaded_file, *, user=None, alt_text='', credit='', license='', source_url='') -> EventImage`: locks the event row (`select_for_update`), refuses a 7th image (`gallery_full`), appends at the end. Files written before the row; if the transaction rolls back they are deleted.
- `delete_image(image)`: deletes the row, re-packs positions, deletes both files on commit.
- `reorder(event, ids)`: `ids` must be exactly the event's image ids (`gallery_order_mismatch` otherwise); positions become the list order.
- `copy_gallery(source_event, target_event)`: used by clone; copies the files (new names), so deleting a photo of one event never breaks the other.
- Deleting an event deletes its gallery files (post-delete signal on `EventImage`, on commit).

## API

Public event payload (`EventListSerializer`, so list, detail, favorites, registrations, clone, recommendations):

```json
"image": "https://host/media/events/gallery/17/3f…c1.webp",
"cover_thumbnail": "https://host/media/events/gallery/17/3f…c1-thumb.webp",
"images": [
  {"id": 41, "position": 0, "url": "https://…/3f…c1.webp", "thumbnail_url": "https://…/3f…c1-thumb.webp",
   "width": 1600, "height": 1067, "alt_text": "", "credit": "Jane Doe / Wikimedia Commons",
   "license": "CC BY 4.0", "source_url": "https://commons.wikimedia.org/wiki/File:…"}
]
```

- `image` (read-only, absolute URL or null): the cover's large URL; without a gallery the legacy `Event.image`; else null.
- `cover_thumbnail` (read-only, absolute or null): the cover's thumbnail; without a gallery the legacy `Event.image`; else null.
- `images`: ordered gallery, `[]` when empty. Every queryset that feeds `EventListSerializer` prefetches `images` (`Event.objects…with_gallery()`), so a page of events costs a constant number of queries.

Writing the legacy `image` on `POST/PUT/PATCH events/` keeps working (old clients) and now runs checks 1–4 above; the SPA no longer sends it. Removing the field is a later, separate change.

Management endpoints (authenticated; the event's owner, a co-organizer or a superuser — `can_manage_event`; others get 403, a missing event 404):

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `events/{event_id}/images/` | — | 200 `[EventImage]` |
| POST | `events/{event_id}/images/` | multipart: `image` (file), optional `alt_text` | 201 `EventImage`; 400 `{"error", "code"}` with the codes above |
| PATCH | `events/{event_id}/images/{id}/` | JSON: any of `alt_text`, `credit`, `license`, `source_url` | 200 `EventImage` |
| DELETE | `events/{event_id}/images/{id}/` | — | 204 |
| POST | `events/{event_id}/images/reorder/` | JSON `{"ids": [41, 39, 40]}` | 200 `[EventImage]` |

An `{id}` that belongs to another event is a 404. Gallery changes do not change the event's moderation status.

## UI

- Cards (Discover, home rows, favorites, my registrations, my events): `cover_thumbnail`, `loading="lazy"`, `decoding="async"`, existing category-gradient fallback when null or on load error.
- Discover hero: `image` (large).
- Event page: `event-gallery` component instead of the single image. One photo: plain image. Several: carousel with previous/next buttons, dots, counter "2 / 4", swipe (pointer events), ←/→ when focused, no autoplay, `aria-roledescription="carousel"`, each slide `role="group"` `aria-roledescription="slide"` `aria-label="2 of 4"`; first slide eager with `fetchpriority="high"`, the others lazy; `prefers-reduced-motion` turns the slide animation off. A caption shows the credit and licence, linked to `source_url` (`target="_blank" rel="noopener noreferrer nofollow"`) when set. No photos: the existing category cover.
- Event form: "Photos" section (both create and edit). Up to 6 JPEG/PNG/WebP files ≤ 8 MB (checked in the browser too), previews, alt text per photo, move left/right buttons, remove, "cover" badge on the first. Create: photos are queued and uploaded one by one right after the event is created, with per-file progress and errors; a failed upload does not lose the event. Edit: every action is saved immediately (upload, delete, reorder, alt text on blur) with toasts on failure.
- All texts in en/ru/kk (`gallery.*`, `eventForm.photos*`).

## Demo photos

- Source: [Openverse](https://openverse.org) (Wikimedia Commons, Flickr), licences CC0, Public Domain Mark, CC BY, CC BY-SA only. No recognisable faces of real people in close-up (the Dimash event uses concert-hall photos, not the artist), no watermarks or text overlays, landscape, ≥ 1000 px wide (Flickr serves 1024 px).
- `backend/events/seed_photos/manifest.json` (committed) maps an event title to 3–4 photos: `file`, `download_url`, `source_url`, `creator`, `license`, `license_url`, `title`, optional `alt_text`. The photo files themselves are not committed. Every chosen photo was reviewed by eye against the rules above (no close-up portraits of identifiable people, no likely minors, no third-party franchises, no AI-generated art, no duplicates).
- `manage.py seed_event_photos --photos-dir DIR [--download] [--replace] [--dry-run]`: for every event whose title is in the manifest and has no gallery yet (or all, with `--replace`), adds the photos through `add_image` with credit/licence/source. `--download` fetches missing files into `DIR` first (timeout, 15 MB cap, image content type only). Idempotent.
- Attribution: every demo photo shows its credit and licence on the event page; `docs/PHOTO_CREDITS.md` lists them all (generated from the manifest).

## Serving and limits

- nginx: `location ^~ /media/events/gallery/` (1 year, immutable, same security headers as `/media/`); other `/media/` paths keep 7 days.
- Request size stays 10 MB (nginx `client_max_body_size`, Caddy `CADDY_MAX_BODY`).
- Disk: measured ≈ 40 MB for the 296 demo photos (large + thumbnail WebP).
