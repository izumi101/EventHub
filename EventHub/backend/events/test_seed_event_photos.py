"""`manage.py seed_event_photos` (docs/EVENT_GALLERY.md, "Demo photos")."""

import json
import shutil
import tempfile
from io import BytesIO, StringIO
from pathlib import Path
from unittest import mock

import requests
from django.contrib.auth.models import User
from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image

from events.management.commands import seed_event_photos
from events.management.commands.seed_event_photos import DownloadError, download_file
from events.models import Event, EventImage


def png(size=(120, 80), color='green'):
    buffer = BytesIO()
    Image.new('RGB', size, color).save(buffer, format='PNG')
    return buffer.getvalue()


def photo(name, **extra):
    return {
        'file': name,
        'download_url': f'https://photos.example.com/{name}',
        'source_url': f'https://commons.example.org/wiki/{name}',
        'creator': 'Jane Doe',
        'license': 'CC BY 4.0',
        'license_url': 'https://creativecommons.org/licenses/by/4.0/',
        'title': f'Photo {name}',
        **extra,
    }


class FakeResponse:
    def __init__(self, body=b'', status=200, content_type='image/png', headers=None):
        self.status_code = status
        self.headers = {'Content-Type': content_type, **(headers or {})}
        self._body = body

    def iter_content(self, chunk_size=1):
        for start in range(0, len(self._body), chunk_size):
            yield self._body[start : start + chunk_size]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class SeedPhotosBase(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp()
        self.work = Path(tempfile.mkdtemp())
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        self.addCleanup(shutil.rmtree, self.work, ignore_errors=True)
        self.photos = self.work / 'photos'
        self.photos.mkdir()
        owner = User.objects.create_user('seeder', 's@example.com', 'pw-12345-x')
        self.events = {
            title: Event.objects.create(
                title=title, description='d', organizer=owner, date=timezone.now(), location='Almaty'
            )
            for title in ('Alpha', 'Beta')
        }

    def write_manifest(self, events):
        path = self.work / 'manifest.json'
        path.write_text(json.dumps({'version': 1, 'events': events}), encoding='utf-8')
        return path

    def put_files(self, *names):
        for name in names:
            (self.photos / name).write_bytes(png())

    def run_command(self, manifest, *args):
        out = StringIO()
        call_command(
            'seed_event_photos', '--manifest', str(manifest), '--photos-dir', str(self.photos), *args, stdout=out
        )
        return out.getvalue()

    def media_files(self):
        return [p for p in Path(self.media).rglob('*') if p.is_file()]


class SeedCommandTests(SeedPhotosBase):
    def setUp(self):
        super().setUp()
        self.put_files('a1.png', 'a2.png', 'a3.png', 'b1.png')
        self.manifest = self.write_manifest(
            {
                'Alpha': [photo('a1.png'), photo('a2.png', alt_text='Stage'), photo('a3.png')],
                'Beta': [photo('b1.png')],
                'No such event': [photo('x.png')],
            }
        )

    def test_seeds_matching_events_with_credits(self):
        output = self.run_command(self.manifest)
        alpha = list(self.events['Alpha'].images.all())
        self.assertEqual([i.position for i in alpha], [0, 1, 2])
        self.assertEqual((alpha[0].credit, alpha[0].license), ('Jane Doe', 'CC BY 4.0'))
        self.assertEqual(alpha[0].source_url, 'https://commons.example.org/wiki/a1.png')
        self.assertEqual((alpha[0].alt_text, alpha[1].alt_text), ('', 'Stage'))
        self.assertEqual(self.events['Beta'].images.count(), 1)
        self.assertEqual(len(self.media_files()), 8)
        self.assertIn('events matched: 2', output)
        self.assertIn('photos added: 4', output)
        self.assertIn('manifest titles without an event: 1', output)

    def test_second_run_is_idempotent(self):
        self.run_command(self.manifest)
        ids = set(EventImage.objects.values_list('id', flat=True))
        files = set(self.media_files())
        output = self.run_command(self.manifest)
        self.assertEqual(set(EventImage.objects.values_list('id', flat=True)), ids)
        self.assertEqual(set(self.media_files()), files)
        self.assertIn('photos added: 0', output)
        self.assertIn('skipped (already have a gallery): 2', output)

    def test_replace_swaps_the_gallery_and_removes_old_files(self):
        self.run_command(self.manifest)
        old_ids = set(self.events['Alpha'].images.values_list('id', flat=True))
        self.run_command(self.manifest, '--replace')
        new_ids = set(self.events['Alpha'].images.values_list('id', flat=True))
        self.assertEqual(len(new_ids), 3)
        self.assertFalse(old_ids & new_ids)
        self.assertEqual(self.events['Alpha'].images.count(), 3)
        # TestCase never commits, so the old files are still on disk here;
        # the on-commit removal is covered in test_gallery.
        self.assertEqual(EventImage.objects.count(), 4)

    def test_dry_run_writes_nothing(self):
        output = self.run_command(self.manifest, '--dry-run')
        self.assertEqual(EventImage.objects.count(), 0)
        self.assertEqual(self.media_files(), [])
        self.assertIn('[dry run]', output)
        self.assertIn('photos added: 4', output)

    def test_missing_file_is_reported_and_the_event_left_alone(self):
        (self.photos / 'a2.png').unlink()
        output = self.run_command(self.manifest)
        self.assertEqual(self.events['Alpha'].images.count(), 0)
        self.assertEqual(self.events['Beta'].images.count(), 1)
        self.assertIn('Missing file a2.png', output)
        self.assertIn('missing files: 1', output)

    def test_unreadable_image_leaves_the_event_unchanged_and_no_files(self):
        (self.photos / 'a3.png').write_bytes(b'not an image')
        output = self.run_command(self.manifest)
        self.assertEqual(self.events['Alpha'].images.count(), 0)
        self.assertIn('image_invalid', output)
        self.assertIn('failed: 1', output)
        self.assertEqual(len(self.media_files()), 2)  # only Beta's pair

    def test_events_are_matched_by_exact_title(self):
        Event.objects.create(
            title='alpha', description='d', organizer=self.events['Alpha'].organizer, date=timezone.now(), location='x'
        )
        self.run_command(self.manifest)
        self.assertEqual(Event.objects.get(title='alpha').images.count(), 0)

    def test_file_outside_photos_dir_is_refused(self):
        manifest = self.write_manifest({'Alpha': [photo('../manifest.json')]})
        with self.assertRaises(CommandError):
            self.run_command(manifest)

    def test_invalid_manifest(self):
        for content in ('not json', '{"version": 2, "events": {}}', json.dumps({'version': 1, 'events': {'A': []}})):
            path = self.work / 'bad.json'
            path.write_text(content)
            with self.assertRaises(CommandError):
                self.run_command(path)
        bad = self.write_manifest({'Alpha': [{'file': 'a1.png'}]})
        with self.assertRaisesMessage(CommandError, 'missing'):
            self.run_command(bad)

    def test_bundled_manifest_is_valid_and_empty(self):
        out = StringIO()
        call_command('seed_event_photos', '--photos-dir', str(self.photos), stdout=out)
        self.assertIn('events matched: 0', out.getvalue())

    def test_photos_dir_is_required_without_write_credits(self):
        with self.assertRaises(CommandError):
            call_command('seed_event_photos', '--manifest', str(self.manifest), stdout=StringIO())


class DownloadTests(SeedPhotosBase):
    def setUp(self):
        super().setUp()
        self.manifest = self.write_manifest({'Alpha': [photo('d1.png'), photo('d2.png')]})

    def test_download_fetches_missing_files_then_seeds(self):
        with mock.patch.object(seed_event_photos.requests, 'get', return_value=FakeResponse(png())) as get:
            output = self.run_command(self.manifest, '--download')
        self.assertEqual(get.call_count, 2)
        self.assertEqual(get.call_args.kwargs['timeout'], seed_event_photos.DOWNLOAD_TIMEOUT)
        self.assertEqual(self.events['Alpha'].images.count(), 2)
        self.assertTrue((self.photos / 'd1.png').is_file())
        self.assertIn('Downloaded d1.png', output)
        self.assertEqual([p for p in self.photos.iterdir() if p.name.startswith('.')], [])

    def test_existing_files_are_not_downloaded(self):
        self.put_files('d1.png', 'd2.png')
        with mock.patch.object(seed_event_photos.requests, 'get') as get:
            self.run_command(self.manifest, '--download')
        get.assert_not_called()

    def test_failed_download_reports_missing(self):
        with mock.patch.object(seed_event_photos.requests, 'get', return_value=FakeResponse(status=404)):
            output = self.run_command(self.manifest, '--download')
        self.assertEqual(self.events['Alpha'].images.count(), 0)
        self.assertIn('Download of d1.png failed: HTTP 404', output)
        self.assertIn('missing files: 2', output)

    def test_dry_run_does_not_download(self):
        with mock.patch.object(seed_event_photos.requests, 'get') as get:
            output = self.run_command(self.manifest, '--download', '--dry-run')
        get.assert_not_called()
        self.assertIn('would download d1.png', output)
        self.assertEqual(list(self.photos.iterdir()), [])

    def test_without_download_flag_nothing_is_fetched(self):
        with mock.patch.object(seed_event_photos.requests, 'get') as get:
            self.run_command(self.manifest)
        get.assert_not_called()

    def test_download_file_rejects_non_images(self):
        target = self.photos / 'x.png'
        with (
            mock.patch.object(
                seed_event_photos.requests, 'get', return_value=FakeResponse(b'<html>', content_type='text/html')
            ),
            self.assertRaisesMessage(DownloadError, 'not an image'),
        ):
            download_file('https://photos.example.com/x', target)
        self.assertFalse(target.exists())

    def fetch(self, target, **get_kwargs):
        """Run download_file with `requests.get` mocked and `time.sleep` silenced."""
        with (
            mock.patch.object(seed_event_photos.requests, 'get', **get_kwargs) as get,
            mock.patch.object(seed_event_photos.time, 'sleep'),
        ):
            download_file('https://photos.example.com/x', target)
        return get

    def test_download_file_caps_the_size(self):
        target = self.photos / 'x.png'
        with mock.patch.object(seed_event_photos, 'MAX_DOWNLOAD_BYTES', 100):
            declared = FakeResponse(b'x', headers={'Content-Length': '101'})
            with self.assertRaisesMessage(DownloadError, '15 MB'):
                self.fetch(target, return_value=declared)
            streamed = FakeResponse(b'x' * 500)  # no Content-Length: counted while streaming
            with self.assertRaisesMessage(DownloadError, '15 MB'):
                self.fetch(target, return_value=streamed)
        self.assertEqual(list(self.photos.iterdir()), [])  # no partial file or temp file left

    def test_download_file_rejects_other_schemes(self):
        with self.assertRaises(DownloadError):
            download_file('file:///etc/passwd', self.photos / 'x.png')

    def test_download_file_retries_transient_errors(self):
        target = self.photos / 'x.png'
        responses = [requests.ConnectionError('boom'), FakeResponse(status=503), FakeResponse(png())]
        self.fetch(target, side_effect=responses)
        self.assertTrue(target.is_file())

    def test_download_file_gives_up_after_the_attempts(self):
        calls = []

        def fake_get(*args, **kwargs):
            calls.append(1)
            raise requests.Timeout('slow')

        with self.assertRaises(DownloadError):
            self.fetch(self.photos / 'x.png', side_effect=fake_get)
        self.assertEqual(len(calls), seed_event_photos.DOWNLOAD_ATTEMPTS)


class CreditsTests(SeedPhotosBase):
    def test_write_credits_table(self):
        manifest = self.write_manifest(
            {'Alpha': [photo('a1.png', title='Ice | rink', creator='Jane  Doe')], 'Beta': [photo('b1.png')]}
        )
        target = self.work / 'docs' / 'PHOTO_CREDITS.md'
        out = StringIO()
        call_command('seed_event_photos', '--manifest', str(manifest), '--write-credits', str(target), stdout=out)
        text = target.read_text(encoding='utf-8')
        lines = text.splitlines()
        self.assertEqual(lines[0], '# Event photo credits')
        self.assertIn('| Event | Photo | Creator | Licence | Source |', lines)
        self.assertIn(
            '| Alpha | Ice \\| rink | Jane Doe | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) '
            '| [source](https://commons.example.org/wiki/a1.png) |',
            lines,
        )
        self.assertEqual(sum(line.startswith('| Beta') for line in lines), 1)
        self.assertEqual(EventImage.objects.count(), 0)  # credits alone seed nothing
        self.assertEqual(list(target.parent.iterdir()), [target])

    def test_credits_with_dry_run_writes_nothing(self):
        manifest = self.write_manifest({'Alpha': [photo('a1.png')]})
        target = self.work / 'credits.md'
        call_command(
            'seed_event_photos',
            '--manifest',
            str(manifest),
            '--write-credits',
            str(target),
            '--dry-run',
            '--photos-dir',
            str(self.photos),
            stdout=StringIO(),
        )
        self.assertFalse(target.exists())
