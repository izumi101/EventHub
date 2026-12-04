"""Event photo gallery: upload processing and the write operations.

Every upload (API, seed command) goes through `process_upload`; every write to
the gallery goes through the service functions below. See
`docs/EVENT_GALLERY.md` for the contract.
"""

import logging
import uuid
import warnings
from dataclasses import dataclass
from io import BytesIO

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.files.base import ContentFile
from django.db import transaction
from PIL import Image, ImageOps

from common.exceptions import DomainError

from .models import Event, EventImage

logger = logging.getLogger(__name__)

MAX_IMAGES_PER_EVENT = 6
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_PIXELS = 40_000_000
LARGE_SIDE = 1600
THUMBNAIL_SIDE = 640
LARGE_QUALITY = 82
THUMBNAIL_QUALITY = 78
ALLOWED_FORMATS = frozenset({'JPEG', 'PNG', 'WEBP'})


class GalleryError(DomainError):
    """A refused gallery operation; `code` is stable, the message is for people."""


@dataclass(frozen=True)
class ProcessedImage:
    large: bytes
    thumbnail: bytes
    width: int
    height: int


def _open_verified(data: bytes) -> Image.Image:
    """Checks 2-4: a real, allowed image of a sane size. Returns it re-opened
    (Pillow's `verify()` leaves the image unusable) and not yet decoded."""
    try:
        with warnings.catch_warnings():
            # A decompression-bomb *warning* is an error for us, not a log line.
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            Image.open(BytesIO(data)).verify()
            image = Image.open(BytesIO(data))
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise GalleryError('The image has too many pixels.', code='image_too_many_pixels') from exc
    except Exception as exc:
        raise GalleryError('The file is not a valid image.', code='image_invalid') from exc

    if image.format not in ALLOWED_FORMATS:
        raise GalleryError('Only JPEG, PNG and WebP images are allowed.', code='image_type_not_allowed')
    width, height = image.size
    if width * height > MAX_PIXELS:
        raise GalleryError('The image has too many pixels.', code='image_too_many_pixels')
    return image


def read_upload(uploaded_file) -> bytes:
    """Check 1 (size) and return the bytes of an uploaded file."""
    size = getattr(uploaded_file, 'size', None)
    if size is not None and size > MAX_UPLOAD_BYTES:
        raise GalleryError('The image is larger than 8 MB.', code='image_too_large')
    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)
    # Read one byte past the limit so a file without a trustworthy size is caught too.
    data = uploaded_file.read(MAX_UPLOAD_BYTES + 1)
    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)
    if len(data) > MAX_UPLOAD_BYTES:
        raise GalleryError('The image is larger than 8 MB.', code='image_too_large')
    return data


def validate_upload(uploaded_file) -> None:
    """Checks 1-4 only (what the legacy `Event.image` field enforces)."""
    _open_verified(read_upload(uploaded_file))


def _encode(image: Image.Image, quality: int) -> bytes:
    buffer = BytesIO()
    # No exif/icc/xmp argument: nothing but pixels is written, so GPS and
    # camera data of the original never reach the stored file.
    image.save(buffer, format='WEBP', quality=quality, method=6)
    return buffer.getvalue()


def process_upload(uploaded_file) -> ProcessedImage:
    """Validate an upload and return the large + thumbnail WebP bytes."""
    image = _open_verified(read_upload(uploaded_file))
    try:
        image.load()
    except Exception as exc:  # truncated or corrupt pixel data
        raise GalleryError('The file is not a valid image.', code='image_invalid') from exc

    image = ImageOps.exif_transpose(image)
    image = image.convert('RGBA' if image.has_transparency_data else 'RGB')

    large = image.copy()
    large.thumbnail((LARGE_SIDE, LARGE_SIDE), Image.Resampling.LANCZOS)
    thumbnail = large.copy()
    thumbnail.thumbnail((THUMBNAIL_SIDE, THUMBNAIL_SIDE), Image.Resampling.LANCZOS)
    return ProcessedImage(
        large=_encode(large, LARGE_QUALITY),
        thumbnail=_encode(thumbnail, THUMBNAIL_QUALITY),
        width=large.width,
        height=large.height,
    )


def _lock_event(event: Event) -> Event:
    return Event.objects.select_for_update().only('id').get(pk=event.pk)


def _discard_files(row: EventImage) -> None:
    for field in (row.image, row.thumbnail):
        if field and field.name:
            try:
                field.storage.delete(field.name)
            except Exception:
                logger.warning('Could not delete gallery file %s', field.name, exc_info=True)


def _store(row: EventImage, large: bytes, thumbnail: bytes) -> None:
    """Write both files under fresh random names and set them on `row`."""
    stem = uuid.uuid4().hex
    row.image.save(f'{stem}.webp', ContentFile(large), save=False)
    try:
        row.thumbnail.save(f'{stem}-thumb.webp', ContentFile(thumbnail), save=False)
    except Exception:
        _discard_files(row)
        raise


def _clean_metadata(row: EventImage) -> None:
    try:
        row.full_clean(exclude=['event', 'image', 'thumbnail', 'uploaded_by', 'position'])
    except DjangoValidationError as exc:
        raise GalleryError(
            '; '.join(f'{field}: {" ".join(errors)}' for field, errors in exc.message_dict.items()),
            code='gallery_invalid_metadata',
        ) from exc


def add_image(
    event: Event, uploaded_file, *, user=None, alt_text='', credit='', license='', source_url=''
) -> EventImage:
    """Process `uploaded_file` and append it to the event's gallery."""
    processed = process_upload(uploaded_file)  # the slow part runs before the row lock
    row = EventImage(
        event=event,
        width=processed.width,
        height=processed.height,
        alt_text=alt_text,
        credit=credit,
        license=license,
        source_url=source_url,
        uploaded_by=user if getattr(user, 'is_authenticated', False) else None,
    )
    _clean_metadata(row)
    with transaction.atomic():
        _lock_event(event)
        count = EventImage.objects.filter(event=event).count()
        if count >= MAX_IMAGES_PER_EVENT:
            raise GalleryError(
                f'An event can have at most {MAX_IMAGES_PER_EVENT} photos.',
                code='gallery_full',
            )
        row.position = count
        _store(row, processed.large, processed.thumbnail)
        try:
            row.save()
        except Exception:
            _discard_files(row)
            raise
    return row


def _repack(event: Event) -> list[EventImage]:
    rows = list(EventImage.objects.filter(event=event).order_by('position', 'id'))
    changed = []
    for position, row in enumerate(rows):
        if row.position != position:
            row.position = position
            changed.append(row)
    if changed:
        EventImage.objects.bulk_update(changed, ['position'])
    return rows


def delete_image(image: EventImage) -> None:
    """Delete a photo, close the gap in the positions, remove its files on commit."""
    with transaction.atomic():
        event = _lock_event(image.event)
        image.delete()  # post_delete (below) schedules the file removal
        _repack(event)


def reorder(event: Event, ids: list[int]) -> list[EventImage]:
    """Set the gallery order to `ids`, which must be exactly the event's photo ids."""
    with transaction.atomic():
        _lock_event(event)
        rows = {row.id: row for row in EventImage.objects.filter(event=event)}
        if len(ids) != len(set(ids)) or set(ids) != set(rows):
            raise GalleryError(
                'The list must contain every photo of the event exactly once.',
                code='gallery_order_mismatch',
            )
        ordered = [rows[pk] for pk in ids]
        for position, row in enumerate(ordered):
            row.position = position
        EventImage.objects.bulk_update(ordered, ['position'])
    return ordered


def copy_gallery(source_event: Event, target_event: Event) -> list[EventImage]:
    """Copy the photos of `source_event` to `target_event` as new files."""
    created: list[EventImage] = []
    try:
        for source in EventImage.objects.filter(event=source_event).order_by('position', 'id'):
            row = EventImage(
                event=target_event,
                position=source.position,
                width=source.width,
                height=source.height,
                alt_text=source.alt_text,
                credit=source.credit,
                license=source.license,
                source_url=source.source_url,
                uploaded_by=source.uploaded_by,
            )
            with source.image.open('rb') as large_file, source.thumbnail.open('rb') as thumbnail_file:
                _store(row, large_file.read(), thumbnail_file.read())
            created.append(row)
            row.save()
    except Exception:
        for row in created:
            _discard_files(row)
        raise
    return created


def remove_files_on_commit(sender, instance: EventImage, **kwargs) -> None:
    """post_delete: the files go away once the deleting transaction commits
    (so a rollback never leaves a row pointing at a missing file)."""
    targets = [(f.storage, f.name) for f in (instance.image, instance.thumbnail) if f and f.name]

    def remove():
        for storage, name in targets:
            try:
                storage.delete(name)
            except Exception:
                logger.warning('Could not delete gallery file %s', name, exc_info=True)

    transaction.on_commit(remove)
