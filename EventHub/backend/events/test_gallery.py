"""Event photo gallery (docs/EVENT_GALLERY.md): processing, service functions,
API, payload fields, clone, legacy image validation and query counts."""

import shutil
import struct
import tempfile
import zlib
from datetime import timedelta
from io import BytesIO
from pathlib import Path
from unittest import mock

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from common.choices import EventStatusChoices
from events import gallery
from events.gallery import GalleryError, add_image, copy_gallery, delete_image, process_upload, reorder
from events.models import Event, EventImage, EventStaff
from events.services import clone_event


def image_bytes(size=(200, 100), fmt='PNG', mode='RGB', color=(200, 30, 30), **save_kwargs):
    buffer = BytesIO()
    Image.new(mode, size, color).save(buffer, format=fmt, **save_kwargs)
    return buffer.getvalue()


def upload(data=None, name='photo.png', content_type='image/png'):
    return SimpleUploadedFile(name, data if data is not None else image_bytes(), content_type=content_type)


def png_header(width, height):
    """A PNG that declares huge dimensions but carries no pixel data."""

    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))

    ihdr = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(b'\x00')) + chunk(b'IEND', b'')


class GalleryTestCase(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp()
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        self.owner = User.objects.create_user('owner', 'owner@example.com', 'pw-12345-x')
        self.event = self.make_event(self.owner)

    def make_event(self, organizer, title='Gallery event', **kwargs):
        return Event.objects.create(
            title=title,
            description='d',
            organizer=organizer,
            date=timezone.now() + timedelta(days=10),
            location='Almaty',
            status=EventStatusChoices.PUBLISHED,
            **kwargs,
        )

    def files(self):
        return sorted(p for p in Path(self.media).rglob('*') if p.is_file())


class ProcessingTests(GalleryTestCase):
    def code_of(self, data, **kwargs):
        with self.assertRaises(GalleryError) as ctx:
            process_upload(upload(data, **kwargs))
        return ctx.exception.code

    def test_too_large(self):
        with mock.patch.object(gallery, 'MAX_UPLOAD_BYTES', 100):
            self.assertEqual(self.code_of(image_bytes()), 'image_too_large')

    def test_invalid_bytes(self):
        self.assertEqual(self.code_of(b'<html>not an image</html>'), 'image_invalid')

    def test_truncated_image(self):
        data = image_bytes((300, 300), 'PNG')
        self.assertEqual(self.code_of(data[: len(data) // 2]), 'image_invalid')

    def test_gif_and_bmp_refused(self):
        self.assertEqual(self.code_of(image_bytes(fmt='GIF')), 'image_type_not_allowed')
        self.assertEqual(self.code_of(image_bytes(fmt='BMP')), 'image_type_not_allowed')

    def test_declared_content_type_is_not_trusted(self):
        # A GIF sent as image/jpeg is still refused; a JPEG sent as text/plain passes.
        self.assertEqual(self.code_of(image_bytes(fmt='GIF'), content_type='image/jpeg'), 'image_type_not_allowed')
        processed = process_upload(upload(image_bytes(fmt='JPEG'), content_type='text/plain'))
        self.assertGreater(len(processed.large), 0)

    def test_pixel_bomb_header_is_refused_without_decoding(self):
        self.assertEqual(self.code_of(png_header(100_000, 100_000)), 'image_too_many_pixels')

    def test_pixels_over_the_limit(self):
        with mock.patch.object(gallery, 'MAX_PIXELS', 1000):
            self.assertEqual(self.code_of(image_bytes((100, 100))), 'image_too_many_pixels')

    def test_output_sizes_and_format(self):
        processed = process_upload(upload(image_bytes((4000, 2000), 'JPEG')))
        large, thumb = Image.open(BytesIO(processed.large)), Image.open(BytesIO(processed.thumbnail))
        self.assertEqual((large.format, thumb.format), ('WEBP', 'WEBP'))
        self.assertEqual(large.size, (1600, 800))
        self.assertEqual(thumb.size, (640, 320))
        self.assertEqual((processed.width, processed.height), (1600, 800))

    def test_small_image_is_not_upscaled(self):
        processed = process_upload(upload(image_bytes((300, 200))))
        self.assertEqual(Image.open(BytesIO(processed.large)).size, (300, 200))
        self.assertEqual(Image.open(BytesIO(processed.thumbnail)).size, (300, 200))

    def test_exif_orientation_applied(self):
        image = Image.new('RGB', (200, 100), (10, 20, 30))
        exif = Image.Exif()
        exif[0x0112] = 6  # rotate 90 degrees clockwise to display
        buffer = BytesIO()
        image.save(buffer, format='JPEG', exif=exif)
        processed = process_upload(upload(buffer.getvalue(), 'p.jpg', 'image/jpeg'))
        self.assertEqual((processed.width, processed.height), (100, 200))

    def test_exif_gps_and_metadata_stripped(self):
        exif = Image.Exif()
        exif[0x010F] = 'CameraMaker'
        exif.get_ifd(0x8825)[2] = (43.0, 15.0, 0.0)  # GPSLatitude
        exif.get_ifd(0x8825)[1] = 'N'
        buffer = BytesIO()
        Image.new('RGB', (64, 64), 'blue').save(buffer, format='JPEG', exif=exif)
        self.assertTrue(Image.open(BytesIO(buffer.getvalue())).getexif().get_ifd(0x8825))
        processed = process_upload(upload(buffer.getvalue(), 'p.jpg', 'image/jpeg'))
        for blob in (processed.large, processed.thumbnail):
            out = Image.open(BytesIO(blob))
            self.assertFalse(out.getexif())
            self.assertNotIn(b'CameraMaker', blob)
            self.assertNotIn('icc_profile', out.info)

    def test_alpha_is_kept(self):
        data = image_bytes((50, 50), 'PNG', mode='RGBA', color=(255, 0, 0, 100))
        out = Image.open(BytesIO(process_upload(upload(data)).large))
        self.assertEqual(out.mode, 'RGBA')
        self.assertLess(out.getpixel((10, 10))[3], 255)

    def test_opaque_image_is_rgb(self):
        out = Image.open(BytesIO(process_upload(upload()).large))
        self.assertEqual(out.mode, 'RGB')

    def test_palette_png_with_transparency_keeps_alpha(self):
        image = Image.new('P', (20, 20), 0)
        image.putpalette([255, 0, 0] * 256)
        buffer = BytesIO()
        image.save(buffer, format='PNG', transparency=0)
        out = Image.open(BytesIO(process_upload(upload(buffer.getvalue())).large))
        self.assertEqual(out.mode, 'RGBA')


class ServiceTests(GalleryTestCase):
    def add(self, event=None, **kwargs):
        return add_image(event or self.event, upload(), user=self.owner, **kwargs)

    def test_add_stores_files_and_row(self):
        row = self.add(alt_text='Alt', credit='Jane', license='CC0', source_url='https://example.com/p')
        self.assertEqual(row.position, 0)
        self.assertRegex(row.image.name, rf'^events/gallery/{self.event.id}/[0-9a-f]{{32}}\.webp$')
        self.assertEqual(row.thumbnail.name, row.image.name.replace('.webp', '-thumb.webp'))
        self.assertEqual(len(self.files()), 2)
        self.assertEqual((row.width, row.height), (200, 100))
        self.assertEqual(row.uploaded_by, self.owner)
        self.assertEqual(row.credit, 'Jane')

    def test_positions_are_appended(self):
        self.assertEqual([self.add().position for _ in range(3)], [0, 1, 2])

    def test_gallery_full_at_seventh(self):
        for _ in range(gallery.MAX_IMAGES_PER_EVENT):
            self.add()
        with self.assertRaises(GalleryError) as ctx:
            self.add()
        self.assertEqual(ctx.exception.code, 'gallery_full')
        self.assertEqual(EventImage.objects.filter(event=self.event).count(), 6)
        self.assertEqual(len(self.files()), 12)  # the refused upload wrote nothing

    def test_invalid_metadata_is_refused_before_writing(self):
        with self.assertRaises(GalleryError) as ctx:
            self.add(credit='x' * 201)
        self.assertEqual(ctx.exception.code, 'gallery_invalid_metadata')
        self.assertEqual(self.files(), [])

    def test_files_are_removed_when_the_row_cannot_be_saved(self):
        with (
            mock.patch.object(EventImage, 'save', side_effect=RuntimeError('db down')),
            self.assertRaises(RuntimeError),
        ):
            self.add()
        self.assertEqual(self.files(), [])

    def test_delete_repacks_positions_and_removes_files_on_commit(self):
        rows = [self.add() for _ in range(3)]
        self.assertEqual(len(self.files()), 6)
        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            delete_image(rows[0])
        self.assertEqual(len(self.files()), 6)  # nothing removed before the commit
        self.assertEqual(list(EventImage.objects.values_list('id', 'position')), [(rows[1].id, 0), (rows[2].id, 1)])
        for callback in callbacks:
            callback()
        self.assertEqual(len(self.files()), 4)
        self.assertFalse(Path(self.media, rows[0].image.name).exists())

    def test_delete_with_execute_true(self):
        rows = [self.add() for _ in range(2)]
        with self.captureOnCommitCallbacks(execute=True):
            delete_image(rows[1])
        self.assertEqual(len(self.files()), 2)

    def test_reorder(self):
        a, b, c = (self.add() for _ in range(3))
        result = reorder(self.event, [c.id, a.id, b.id])
        self.assertEqual([r.id for r in result], [c.id, a.id, b.id])
        self.assertEqual(
            list(EventImage.objects.filter(event=self.event).values_list('id', flat=True)), [c.id, a.id, b.id]
        )

    def test_reorder_mismatch(self):
        a, b = self.add(), self.add()
        other = self.add(self.make_event(self.owner, 'Other'))
        for ids in ([a.id], [a.id, a.id], [a.id, b.id, other.id], [a.id, b.id, 999999], []):
            with self.assertRaises(GalleryError) as ctx:
                reorder(self.event, ids)
            self.assertEqual(ctx.exception.code, 'gallery_order_mismatch')
        self.assertEqual(list(EventImage.objects.filter(event=self.event).values_list('id', flat=True)), [a.id, b.id])

    def test_copy_gallery_makes_new_files(self):
        original = [self.add(credit='Jane', alt_text='x'), self.add()]
        target = self.make_event(self.owner, 'Copy')
        copies = copy_gallery(self.event, target)
        self.assertEqual([c.position for c in copies], [0, 1])
        self.assertEqual(copies[0].credit, 'Jane')
        self.assertFalse({c.image.name for c in copies} & {o.image.name for o in original})
        self.assertEqual(len(self.files()), 8)
        with self.captureOnCommitCallbacks(execute=True):
            delete_image(original[0])
        self.assertTrue(copies[0].image.storage.exists(copies[0].image.name))

    def test_event_delete_removes_files(self):
        self.add()
        self.add()
        self.assertEqual(len(self.files()), 4)
        with self.captureOnCommitCallbacks(execute=True):
            self.event.delete()
        self.assertEqual(self.files(), [])
        self.assertEqual(EventImage.objects.count(), 0)


class ApiTests(GalleryTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.url = f'/api/v1/events/{self.event.id}/images/'
        self.stranger = User.objects.create_user('stranger', 's@example.com', 'pw-12345-x')
        self.co = User.objects.create_user('co', 'co@example.com', 'pw-12345-x')
        EventStaff.objects.create(event=self.event, user=self.co, role=EventStaff.ROLE_CO_ORGANIZER)
        self.admin = User.objects.create_superuser('root', 'root@example.com', 'pw-12345-x')

    def post_image(self, url=None, data=None, **extra):
        return self.client.post(url or self.url, {'image': upload(data), **extra}, format='multipart')

    def test_anonymous_gets_401(self):
        for method, url in (('get', self.url), ('post', self.url), ('post', self.url + 'reorder/')):
            self.assertEqual(getattr(self.client, method)(url).status_code, 401)

    def test_stranger_gets_403_and_missing_event_404(self):
        self.client.force_authenticate(self.stranger)
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.assertEqual(self.post_image().status_code, 403)
        self.assertEqual(self.client.get('/api/v1/events/999999/images/').status_code, 404)

    def test_owner_co_organizer_and_superuser_allowed(self):
        for user in (self.owner, self.co, self.admin):
            self.client.force_authenticate(user)
            self.assertEqual(self.post_image().status_code, 201, user)
        self.assertEqual(EventImage.objects.filter(event=self.event).count(), 3)

    def test_check_in_staff_is_not_enough(self):
        staff = User.objects.create_user('gate', 'g@example.com', 'pw-12345-x')
        EventStaff.objects.create(event=self.event, user=staff, role=EventStaff.ROLE_CHECK_IN)
        self.client.force_authenticate(staff)
        self.assertEqual(self.client.get(self.url).status_code, 403)

    def test_upload_response_shape(self):
        self.client.force_authenticate(self.owner)
        response = self.post_image(alt_text='A hall')
        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(
            set(body),
            {
                'id',
                'position',
                'url',
                'thumbnail_url',
                'width',
                'height',
                'alt_text',
                'credit',
                'license',
                'source_url',
            },
        )
        self.assertTrue(body['url'].startswith('http://testserver/media/events/gallery/'))
        self.assertTrue(body['thumbnail_url'].endswith('-thumb.webp'))
        self.assertEqual((body['position'], body['alt_text']), (0, 'A hall'))
        self.assertEqual(self.client.get(self.url).json(), [body])

    def test_error_shape_and_codes(self):
        self.client.force_authenticate(self.owner)
        cases = [
            (self.client.post(self.url, {}, format='multipart'), 'image_missing'),
            (self.post_image(data=b'junk'), 'image_invalid'),
            (self.post_image(data=image_bytes(fmt='GIF')), 'image_type_not_allowed'),
            (self.post_image(data=png_header(100_000, 100_000)), 'image_too_many_pixels'),
        ]
        for response, code in cases:
            self.assertEqual(response.status_code, 400, code)
            self.assertEqual(response.json()['code'], code)
            self.assertIn('error', response.json())
        with mock.patch.object(gallery, 'MAX_UPLOAD_BYTES', 50):
            response = self.post_image()
        self.assertEqual(response.json()['code'], 'image_too_large')
        self.assertEqual(self.files(), [])

    def test_gallery_full_over_the_api(self):
        self.client.force_authenticate(self.owner)
        for _ in range(6):
            self.assertEqual(self.post_image().status_code, 201)
        response = self.post_image()
        self.assertEqual((response.status_code, response.json()['code']), (400, 'gallery_full'))

    def test_alt_text_too_long(self):
        self.client.force_authenticate(self.owner)
        self.assertEqual(self.post_image(alt_text='x' * 201).status_code, 400)

    def test_patch_fields(self):
        self.client.force_authenticate(self.co)
        image = add_image(self.event, upload())
        url = f'{self.url}{image.id}/'
        response = self.client.patch(
            url,
            {'alt_text': 'Stage', 'credit': 'Jane', 'license': 'CC BY 4.0', 'source_url': 'https://example.com/x'},
            format='json',
        )
        self.assertEqual(response.status_code, 200)
        image.refresh_from_db()
        self.assertEqual(
            (image.alt_text, image.credit, image.license, image.source_url),
            ('Stage', 'Jane', 'CC BY 4.0', 'https://example.com/x'),
        )
        # Read-only fields are ignored, bad data is refused.
        self.client.patch(url, {'position': 5, 'width': 1}, format='json')
        image.refresh_from_db()
        self.assertEqual((image.position, image.width), (0, 200))
        self.assertEqual(self.client.patch(url, {'source_url': 'nope'}, format='json').status_code, 400)

    def test_delete_returns_204_and_repacks(self):
        self.client.force_authenticate(self.owner)
        first, second = add_image(self.event, upload()), add_image(self.event, upload())
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(f'{self.url}{first.id}/').status_code, 204)
        second.refresh_from_db()
        self.assertEqual(second.position, 0)
        self.assertEqual(len(self.files()), 2)

    def test_image_of_another_event_is_404(self):
        other = self.make_event(self.owner, 'Other')
        foreign = add_image(other, upload())
        self.client.force_authenticate(self.owner)
        url = f'{self.url}{foreign.id}/'
        self.assertEqual(self.client.patch(url, {'alt_text': 'x'}, format='json').status_code, 404)
        self.assertEqual(self.client.delete(url).status_code, 404)
        self.assertTrue(EventImage.objects.filter(pk=foreign.pk).exists())

    def test_detail_requires_management(self):
        image = add_image(self.event, upload())
        self.client.force_authenticate(self.stranger)
        url = f'{self.url}{image.id}/'
        self.assertEqual(self.client.patch(url, {'alt_text': 'x'}, format='json').status_code, 403)
        self.assertEqual(self.client.delete(url).status_code, 403)

    def test_reorder_success_and_mismatch(self):
        self.client.force_authenticate(self.owner)
        a, b, c = (add_image(self.event, upload()) for _ in range(3))
        response = self.client.post(self.url + 'reorder/', {'ids': [c.id, a.id, b.id]}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual([i['id'] for i in response.json()], [c.id, a.id, b.id])
        self.assertEqual([i['position'] for i in response.json()], [0, 1, 2])
        bad = self.client.post(self.url + 'reorder/', {'ids': [a.id]}, format='json')
        self.assertEqual((bad.status_code, bad.json()['code']), (400, 'gallery_order_mismatch'))
        self.assertEqual(self.client.post(self.url + 'reorder/', {'ids': 'x'}, format='json').status_code, 400)

    def test_reorder_forbidden_for_stranger(self):
        self.client.force_authenticate(self.stranger)
        self.assertEqual(self.client.post(self.url + 'reorder/', {'ids': []}, format='json').status_code, 403)

    def test_gallery_changes_keep_moderation_status(self):
        self.event.status = EventStatusChoices.PENDING
        self.event.save()
        self.client.force_authenticate(self.owner)
        self.post_image()
        self.event.refresh_from_db()
        self.assertEqual(self.event.status, EventStatusChoices.PENDING)


class PayloadTests(GalleryTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()

    def detail(self, event=None):
        return self.client.get(f'/api/v1/events/{(event or self.event).id}/').json()

    def test_without_photos_fields_are_empty(self):
        body = self.detail()
        self.assertEqual((body['image'], body['cover_thumbnail'], body['images']), (None, None, []))

    def test_legacy_image_is_the_fallback(self):
        self.event.image.save('legacy.png', upload(), save=True)
        body = self.detail()
        self.assertEqual(body['image'], body['cover_thumbnail'])
        self.assertTrue(body['image'].startswith('http://testserver/media/events/legacy'))
        self.assertEqual(body['images'], [])

    def test_gallery_wins_over_legacy_image(self):
        self.event.image.save('legacy.png', upload(), save=True)
        first = add_image(self.event, upload())
        add_image(self.event, upload())
        body = self.detail()
        self.assertEqual(body['image'], 'http://testserver/media/' + first.image.name)
        self.assertEqual(body['cover_thumbnail'], 'http://testserver/media/' + first.thumbnail.name)
        self.assertEqual([i['position'] for i in body['images']], [0, 1])
        self.assertEqual(body['images'][0]['id'], first.id)

    def test_cover_follows_the_order(self):
        a, b = add_image(self.event, upload()), add_image(self.event, upload())
        reorder(self.event, [b.id, a.id])
        self.assertTrue(self.detail()['image'].endswith(b.image.name))

    def test_list_payload_and_nested_serializers(self):
        add_image(self.event, upload())
        user = User.objects.create_user('fan', 'f@example.com', 'pw-12345-x')
        self.client.force_authenticate(user)
        listed = self.client.get('/api/v1/events/').json()
        results = listed['results'] if isinstance(listed, dict) else listed
        self.assertEqual(len(results[0]['images']), 1)
        self.assertTrue(results[0]['cover_thumbnail'].endswith('-thumb.webp'))
        self.client.post(f'/api/v1/favorites/{self.event.id}/')
        favorites = self.client.get('/api/v1/favorites/').json()
        favorites = favorites['results'] if isinstance(favorites, dict) else favorites
        self.assertEqual(len(favorites[0]['event']['images']), 1)

    def test_query_count_does_not_grow_with_events_and_images(self):
        user = User.objects.create_user('viewer', 'v@example.com', 'pw-12345-x')
        self.client.force_authenticate(user)
        self.client.get('/api/v1/events/')  # warm caches (content types, etc.)

        def count_queries():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.client.get('/api/v1/events/').status_code, 200)
            return len(ctx)

        add_image(self.event, upload())
        baseline = count_queries()
        for index in range(4):
            event = self.make_event(self.owner, f'More {index}')
            for _ in range(3):
                add_image(event, upload())
        self.assertEqual(count_queries(), baseline)


class CloneAndLegacyImageTests(GalleryTestCase):
    def test_clone_copies_files_to_new_names(self):
        originals = [add_image(self.event, upload(), credit='Jane'), add_image(self.event, upload())]
        clone = clone_event(event=self.event, actor=self.owner)
        copies = list(clone.images.all())
        self.assertEqual(len(copies), 2)
        self.assertEqual(copies[0].credit, 'Jane')
        self.assertFalse({c.image.name for c in copies} & {o.image.name for o in originals})
        self.assertIn(f'events/gallery/{clone.id}/', copies[0].image.name)
        for copy in copies:
            self.assertTrue(copy.image.storage.exists(copy.image.name))
            self.assertTrue(copy.thumbnail.storage.exists(copy.thumbnail.name))

    def test_clone_endpoint_returns_gallery(self):
        add_image(self.event, upload())
        client = APIClient()
        client.force_authenticate(self.owner)
        response = client.post(f'/api/v1/events/{self.event.id}/clone/', {}, format='json')
        self.assertEqual(response.status_code, 201)
        self.assertEqual(len(response.json()['images']), 1)

    def event_payload(self, **extra):
        return {
            'title': 'T',
            'description': 'D',
            'category_id': self.category.id,
            'date': (timezone.now() + timedelta(days=3)).isoformat(),
            'location': 'L',
            **extra,
        }

    def setUp(self):
        super().setUp()
        from events.models import Category

        self.category = Category.objects.create(name='Music')
        self.client = APIClient()
        self.client.force_authenticate(self.owner)
        self.owner.is_staff = True
        self.owner.save()

    def test_legacy_image_write_accepts_a_real_image(self):
        response = self.client.post('/api/v1/events/', self.event_payload(image=upload()), format='multipart')
        self.assertEqual(response.status_code, 201, response.content)
        self.assertTrue(response.json()['image'])

    def test_legacy_image_write_rejects_a_non_image(self):
        bad = SimpleUploadedFile('x.png', b'<script>alert(1)</script>', content_type='image/png')
        response = self.client.post('/api/v1/events/', self.event_payload(image=bad), format='multipart')
        self.assertEqual(response.status_code, 400)
        self.assertIn('image', response.json())

    def test_legacy_image_write_rejects_too_large(self):
        with mock.patch.object(gallery, 'MAX_UPLOAD_BYTES', 50):
            response = self.client.post('/api/v1/events/', self.event_payload(image=upload()), format='multipart')
        self.assertEqual(response.status_code, 400)
        self.assertIn('image', response.json())

    def test_legacy_image_write_rejects_gif(self):
        gif = SimpleUploadedFile('x.gif', image_bytes(fmt='GIF'), content_type='image/gif')
        response = self.client.post('/api/v1/events/', self.event_payload(image=gif), format='multipart')
        self.assertEqual(response.status_code, 400)

    def test_legacy_image_may_be_cleared(self):
        response = self.client.patch(f'/api/v1/events/{self.event.id}/', {'title': 'Renamed'}, format='json')
        self.assertEqual(response.status_code, 200, response.content)
