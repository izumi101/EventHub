"""Give the demo events their photo galleries from a manifest.

    manage.py seed_event_photos --photos-dir DIR [--manifest PATH] [--download]
                                [--replace] [--dry-run] [--write-credits PATH]

The manifest (default `events/seed_photos/manifest.json`) maps an event title
to its photos::

    {"version": 1, "events": {"Event title": [
        {"file": "almaty-1.jpg", "download_url": "https://...", "source_url": "https://...",
         "creator": "Jane Doe", "license": "CC BY 4.0", "license_url": "https://...",
         "title": "Photo title", "alt_text": "optional description"}
    ]}}

Events are matched by exact title. An event that already has a gallery is left
alone (so a second run adds nothing) unless `--replace` is given; an event with
a missing photo file is skipped as a whole and reported. `--download` fetches
missing files into DIR first (timeouts, 15 MB cap, image content types only).
`--dry-run` writes and downloads nothing. `--write-credits PATH` writes a
Markdown table of every manifest photo (event, photo, creator, licence, source);
given alone (no `--photos-dir`) it does only that.
"""

import json
import os
import tempfile
import time
from pathlib import Path

import requests
from django.core.files import File
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from events.gallery import MAX_IMAGES_PER_EVENT, GalleryError, add_image, delete_image
from events.models import Event

DEFAULT_MANIFEST = Path(__file__).resolve().parents[2] / 'seed_photos' / 'manifest.json'
MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024
DOWNLOAD_TIMEOUT = (10, 30)  # connect, read
DOWNLOAD_ATTEMPTS = 3
USER_AGENT = 'EventHubDemoSeeder/1.0'
REQUIRED_KEYS = ('file', 'source_url', 'creator', 'license', 'license_url', 'title')


class DownloadError(Exception):
    pass


def download_file(url: str, destination: Path) -> None:
    """Fetch `url` into `destination` atomically (nothing is left on failure)."""
    if not url.lower().startswith(('http://', 'https://')):
        raise DownloadError(f'unsupported URL {url}')
    last_error = 'unknown error'
    for attempt in range(DOWNLOAD_ATTEMPTS):
        if attempt:
            time.sleep(2**attempt)
        try:
            with requests.get(
                url, stream=True, timeout=DOWNLOAD_TIMEOUT, headers={'User-Agent': USER_AGENT}
            ) as response:
                if response.status_code in (429, 500, 502, 503, 504):
                    last_error = f'HTTP {response.status_code}'
                    continue
                if response.status_code != 200:
                    raise DownloadError(f'HTTP {response.status_code}')
                content_type = response.headers.get('Content-Type', '').split(';')[0].strip().lower()
                if not content_type.startswith('image/'):
                    raise DownloadError(f'not an image (Content-Type {content_type or "missing"})')
                declared = response.headers.get('Content-Length', '')
                if declared.isdigit() and int(declared) > MAX_DOWNLOAD_BYTES:
                    raise DownloadError('file is larger than 15 MB')
                destination.parent.mkdir(parents=True, exist_ok=True)
                handle, temp_name = tempfile.mkstemp(dir=destination.parent, prefix='.download-')
                try:
                    received = 0
                    with os.fdopen(handle, 'wb') as out:
                        for chunk in response.iter_content(chunk_size=64 * 1024):
                            received += len(chunk)
                            if received > MAX_DOWNLOAD_BYTES:
                                raise DownloadError('file is larger than 15 MB')
                            out.write(chunk)
                    os.replace(temp_name, destination)
                except BaseException:
                    Path(temp_name).unlink(missing_ok=True)
                    raise
                return
        except requests.RequestException as exc:
            last_error = str(exc)
    raise DownloadError(last_error)


def load_manifest(path: Path) -> dict[str, list[dict]]:
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise CommandError(f'Cannot read manifest {path}: {exc}') from exc
    if not isinstance(data, dict) or data.get('version') != 1 or not isinstance(data.get('events'), dict):
        raise CommandError('Manifest must be {"version": 1, "events": {title: [photo, ...]}}.')
    for title, photos in data['events'].items():
        if not isinstance(photos, list) or not 1 <= len(photos) <= MAX_IMAGES_PER_EVENT:
            raise CommandError(f'"{title}": expected 1-{MAX_IMAGES_PER_EVENT} photos.')
        for photo in photos:
            missing = [key for key in REQUIRED_KEYS if not isinstance(photo, dict) or not photo.get(key)]
            if missing:
                raise CommandError(f'"{title}": photo is missing {", ".join(missing)}.')
    return data['events']


def _cell(text: str) -> str:
    return ' '.join(str(text).split()).replace('|', '\\|')


def credits_markdown(manifest: dict[str, list[dict]]) -> str:
    lines = [
        '# Event photo credits',
        '',
        'Generated from `backend/events/seed_photos/manifest.json` by '
        '`manage.py seed_event_photos --write-credits`. Do not edit by hand.',
        '',
        '| Event | Photo | Creator | Licence | Source |',
        '|---|---|---|---|---|',
    ]
    for title, photos in manifest.items():
        for photo in photos:
            lines.append(
                f'| {_cell(title)} | {_cell(photo["title"])} | {_cell(photo["creator"])} '
                f'| [{_cell(photo["license"])}]({photo["license_url"]}) | [source]({photo["source_url"]}) |'
            )
    return '\n'.join(lines) + '\n'


def write_atomically(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(dir=path.parent, prefix='.credits-')
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as out:
            out.write(text)
        os.replace(temp_name, path)
    except BaseException:
        Path(temp_name).unlink(missing_ok=True)
        raise


class Command(BaseCommand):
    help = __doc__

    def create_parser(self, *args, **kwargs):
        from argparse import RawDescriptionHelpFormatter

        kwargs['formatter_class'] = RawDescriptionHelpFormatter
        return super().create_parser(*args, **kwargs)

    def add_arguments(self, parser):
        parser.add_argument('--photos-dir', help='Directory holding the photo files named in the manifest.')
        parser.add_argument('--manifest', default=str(DEFAULT_MANIFEST), help='Manifest JSON (default: bundled).')
        parser.add_argument('--download', action='store_true', help='Fetch missing files into --photos-dir first.')
        parser.add_argument('--replace', action='store_true', help='Replace existing galleries of matched events.')
        parser.add_argument('--dry-run', action='store_true', help='Report only: no files, downloads or rows.')
        parser.add_argument('--write-credits', metavar='PATH', help='Write a Markdown credits table to PATH.')

    def handle(self, *args, **options):
        manifest = load_manifest(Path(options['manifest']))
        credits_path = options['write_credits']
        if credits_path:
            if options['dry_run']:
                self.stdout.write(f'[dry run] would write credits to {credits_path}')
            else:
                write_atomically(Path(credits_path), credits_markdown(manifest))
                self.stdout.write(f'Credits written to {credits_path}')
        if not options['photos_dir']:
            if credits_path:
                return
            raise CommandError('--photos-dir is required.')

        photos_dir = Path(options['photos_dir']).resolve()
        stats = {'matched': 0, 'seeded': 0, 'added': 0, 'skipped': 0, 'missing': 0, 'failed': 0, 'unmatched': 0}
        for title, photos in manifest.items():
            events = list(Event.objects.filter(title=title))
            if not events:
                stats['unmatched'] += 1
                self.stdout.write(self.style.WARNING(f'No event titled "{title}".'))
                continue
            paths = self._resolve_files(title, photos, photos_dir, options, stats)
            if paths is None:
                continue
            for event in events:
                stats['matched'] += 1
                self._seed_event(event, photos, paths, options, stats)

        prefix = '[dry run] ' if options['dry_run'] else ''
        self.stdout.write(
            self.style.SUCCESS(
                f'{prefix}events matched: {stats["matched"]}, seeded: {stats["seeded"]}, '
                f'photos added: {stats["added"]}, skipped (already have a gallery): {stats["skipped"]}, '
                f'missing files: {stats["missing"]}, failed: {stats["failed"]}, '
                f'manifest titles without an event: {stats["unmatched"]}'
            )
        )

    def _resolve_files(self, title, photos, photos_dir, options, stats):
        """Paths of the event's photo files, downloading the missing ones; None if any is unavailable."""
        paths = []
        complete = True
        for photo in photos:
            path = (photos_dir / photo['file']).resolve()
            if photos_dir not in path.parents:
                raise CommandError(f'"{photo["file"]}" points outside --photos-dir.')
            if not path.is_file() and options['download'] and not options['dry_run']:
                url = photo.get('download_url')
                try:
                    if not url:
                        raise DownloadError('no download_url in the manifest')
                    download_file(url, path)
                    self.stdout.write(f'Downloaded {photo["file"]}')
                except DownloadError as exc:
                    self.stdout.write(self.style.WARNING(f'Download of {photo["file"]} failed: {exc}'))
            if not path.is_file():
                if options['download'] and options['dry_run']:
                    self.stdout.write(f'[dry run] would download {photo["file"]}')
                else:
                    stats['missing'] += 1
                    complete = False
                    self.stdout.write(self.style.WARNING(f'Missing file {photo["file"]} ("{title}").'))
            paths.append(path)
        return paths if complete else None

    def _seed_event(self, event, photos, paths, options, stats):
        has_gallery = event.images.exists()
        if has_gallery and not options['replace']:
            stats['skipped'] += 1
            return
        if options['dry_run']:
            stats['seeded'] += 1
            stats['added'] += len(photos)
            return
        created = []
        try:
            with transaction.atomic():
                if has_gallery:
                    for old in list(event.images.all()):
                        delete_image(old)
                for photo, path in zip(photos, paths, strict=True):
                    with path.open('rb') as handle:
                        created.append(
                            add_image(
                                event,
                                File(handle, name=path.name),
                                alt_text=photo.get('alt_text', ''),
                                credit=photo['creator'],
                                license=photo['license'],
                                source_url=photo['source_url'],
                            )
                        )
        except GalleryError as exc:
            # The rows rolled back; remove the files already written for them.
            for row in created:
                for field in (row.image, row.thumbnail):
                    field.storage.delete(field.name)
            stats['failed'] += 1
            self.stdout.write(self.style.ERROR(f'"{event.title}": {exc} ({exc.code}); event left unchanged.'))
            return
        stats['seeded'] += 1
        stats['added'] += len(created)
