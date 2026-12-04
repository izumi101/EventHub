import { HttpEventType } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  OnDestroy,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ArrowLeft, ArrowRight, LucideAngularModule, RotateCw, Trash2 } from 'lucide-angular';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../../i18n/language.service';
import type { EventImage } from '../../models/models';
import { EventService } from '../../services/event.service';
import { ToastService } from '../../services/toast.service';
import {
  GALLERY_ALLOWED_TYPES,
  GALLERY_ALT_MAX,
  GALLERY_MAX_IMAGES,
  GALLERY_MAX_MB,
  fileProblem,
  galleryErrorMessage,
} from './gallery-limits';

type PhotoStatus = 'queued' | 'uploading' | 'ready' | 'error';

interface Photo {
  /** Stable identity for `track`, whatever the server id is (or isn't yet). */
  key: number;
  /** Server id; null until the photo is uploaded. */
  id: number | null;
  /** The picked file while it still has to be (or is being) uploaded. */
  file: File | null;
  name: string;
  previewUrl: string;
  /** True when `previewUrl` is a blob URL this component must revoke. */
  blob: boolean;
  altText: string;
  /** The description the server has, to save only real changes. */
  savedAlt: string;
  status: PhotoStatus;
  progress: number;
  error: string;
  /** A delete or description save is in flight. */
  busy: boolean;
}

let nextKey = 1;

function fromServer(image: EventImage): Photo {
  return {
    key: nextKey++,
    id: image.id,
    file: null,
    name: '',
    previewUrl: image.thumbnail_url,
    blob: false,
    altText: image.alt_text,
    savedAlt: image.alt_text,
    status: 'ready',
    progress: 100,
    error: '',
    busy: false,
  };
}

/**
 * The "Photos" section of the event form.
 *
 * - Create mode (`eventId` null): picked files are queued with a local preview;
 *   the form calls `uploadQueued(newEventId)` right after the event exists, and
 *   the photos are sent one by one with progress. A photo that fails stays in
 *   the list with its error and a retry button; the event is never lost.
 * - Edit mode (`eventId` set, `images` = the event's gallery): every action is
 *   saved at once (upload, delete, move, description on blur); failures toast.
 *
 * The first photo is the cover. Limits (6 photos, JPEG/PNG/WebP, 8 MB) are
 * checked here as well as by the API.
 */
@Component({
  selector: 'app-event-gallery-editor',
  standalone: true,
  imports: [LucideAngularModule, TranslocoPipe],
  template: `
    <div class="space-y-3" data-testid="gallery-editor">
      <div class="flex items-baseline justify-between gap-3">
        <h2 id="gallery-editor-title" class="text-sm font-semibold text-foreground">
          {{ 'eventForm.photos' | transloco }}
        </h2>
        <span class="text-xs text-muted-foreground" data-testid="photo-count">{{
          'eventForm.photosCount' | transloco: { count: items().length, max: max }
        }}</span>
      </div>
      <p class="text-xs text-muted-foreground">
        {{ 'eventForm.photosHint' | transloco: { max: max, mb: maxMb } }}
        @if (target() === null) {
          {{ 'eventForm.photosQueued' | transloco }}
        }
      </p>

      <div>
        <label for="gallery-files" class="block text-sm font-medium text-foreground mb-1.5">
          {{ 'eventForm.photosAdd' | transloco }}
        </label>
        <input
          id="gallery-files"
          type="file"
          multiple
          [accept]="accept"
          [disabled]="items().length >= max"
          (change)="onFilesSelected($event)"
          class="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground file:cursor-pointer hover:file:bg-muted/70 disabled:opacity-50 disabled:cursor-not-allowed"
        />
      </div>

      @if (problems().length) {
        <ul
          role="alert"
          class="p-3 rounded-lg bg-[color:var(--destructive-50)] text-sm text-[color:var(--destructive)] space-y-1"
          data-testid="photo-problems"
        >
          @for (problem of problems(); track $index) {
            <li>{{ problem }}</li>
          }
        </ul>
      }

      @if (items().length === 0) {
        <p class="text-sm text-muted-foreground">{{ 'eventForm.photosEmpty' | transloco }}</p>
      } @else {
        <ol
          class="grid grid-cols-2 sm:grid-cols-3 gap-3"
          [attr.aria-label]="'eventForm.photosList' | transloco"
        >
          @for (photo of items(); track photo.key) {
            <li class="space-y-2" data-testid="photo-item">
              <div
                class="relative overflow-hidden rounded-lg border border-border bg-muted"
                style="aspect-ratio: 4 / 3"
              >
                <img [src]="photo.previewUrl" alt="" class="w-full h-full object-cover" />
                @if ($first) {
                  <span
                    class="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground"
                    data-testid="cover-badge"
                    >{{ 'gallery.cover' | transloco }}</span
                  >
                }
                @if (photo.status === 'uploading' || photo.status === 'queued') {
                  <div
                    class="absolute inset-x-0 bottom-0 bg-black/60 px-2 py-1.5 text-xs text-white"
                    data-testid="photo-progress"
                  >
                    @if (photo.status === 'uploading') {
                      <div
                        role="progressbar"
                        aria-valuemin="0"
                        aria-valuemax="100"
                        [attr.aria-valuenow]="photo.progress"
                        [attr.aria-label]="
                          'eventForm.photosUploading' | transloco: { percent: photo.progress }
                        "
                        class="mb-1 h-1 overflow-hidden rounded bg-white/30"
                      >
                        <div class="h-full bg-white" [style.width.%]="photo.progress"></div>
                      </div>
                      {{ 'eventForm.photosUploading' | transloco: { percent: photo.progress } }}
                    } @else if (target() !== null) {
                      {{ 'eventForm.photosWaiting' | transloco }}
                    }
                  </div>
                }
                @if (photo.status === 'ready' && photo.blob) {
                  <span class="sr-only">{{ 'eventForm.photosUploaded' | transloco }}</span>
                }
              </div>

              @if (photo.status === 'error') {
                <p role="alert" class="text-xs text-[color:var(--destructive)]">
                  {{ photo.name }}: {{ photo.error }}
                </p>
              }

              <input
                type="text"
                class="input"
                [maxLength]="altMax"
                [value]="photo.altText"
                [attr.aria-label]="'eventForm.photosAltLabel' | transloco: { n: $index + 1 }"
                [placeholder]="'eventForm.photosAltPlaceholder' | transloco"
                (input)="onAltInput(photo.key, $event)"
                (blur)="saveAlt(photo.key)"
              />

              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="btn btn-sm btn-secondary focus-ring"
                  [disabled]="$first || !canReorder()"
                  [attr.aria-label]="'eventForm.photosMoveLeft' | transloco: { n: $index + 1 }"
                  (click)="move(photo.key, -1)"
                >
                  <lucide-icon [img]="icons.ArrowLeft" class="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-secondary focus-ring"
                  [disabled]="$last || !canReorder()"
                  [attr.aria-label]="'eventForm.photosMoveRight' | transloco: { n: $index + 1 }"
                  (click)="move(photo.key, 1)"
                >
                  <lucide-icon [img]="icons.ArrowRight" class="w-4 h-4" aria-hidden="true" />
                </button>
                @if (photo.status === 'error') {
                  <button
                    type="button"
                    class="btn btn-sm btn-secondary focus-ring"
                    [attr.aria-label]="'eventForm.photosRetry' | transloco: { n: $index + 1 }"
                    (click)="retry(photo.key)"
                  >
                    <lucide-icon [img]="icons.RotateCw" class="w-4 h-4" aria-hidden="true" />
                  </button>
                }
                <button
                  type="button"
                  class="btn btn-sm btn-secondary focus-ring ml-auto"
                  [disabled]="photo.status === 'uploading' || photo.busy"
                  [attr.aria-label]="'eventForm.photosRemove' | transloco: { n: $index + 1 }"
                  (click)="remove(photo.key)"
                >
                  <lucide-icon [img]="icons.Trash2" class="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          }
        </ol>
      }
    </div>
  `,
})
export class EventGalleryEditorComponent implements OnDestroy {
  /** The event being edited; null while it is still being created. */
  readonly eventId = input<number | null>(null);
  /** The event's current gallery (edit mode). */
  readonly images = input<EventImage[]>([]);

  private readonly eventService = inject(EventService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  readonly icons = { ArrowLeft, ArrowRight, RotateCw, Trash2 };
  readonly max = GALLERY_MAX_IMAGES;
  readonly maxMb = GALLERY_MAX_MB;
  readonly altMax = GALLERY_ALT_MAX;
  readonly accept = GALLERY_ALLOWED_TYPES.join(',');

  readonly items = linkedSignal<EventImage[], Photo[]>({
    source: this.images,
    computation: (images) => images.map(fromServer),
  });
  readonly problems = signal<string[]>([]);

  /** Set by `uploadQueued` once the event of the create form exists. */
  private readonly createdId = signal<number | null>(null);
  /** The event photos go to now; null while they can only be queued. */
  readonly target = computed(() => this.eventId() ?? this.createdId());

  private readonly reordering = signal(false);
  private drainPromise: Promise<void> | null = null;

  /** True while something is being sent or saved (the form holds its submit button back). */
  readonly busy = computed(
    () =>
      this.reordering() ||
      this.items().some(
        (p) =>
          p.busy || p.status === 'uploading' || (p.status === 'queued' && this.target() !== null),
      ),
  );

  /** Moving needs every photo to have a server id (the API takes the full list). */
  readonly canReorder = computed(
    () =>
      !this.reordering() && (this.target() === null || this.items().every((p) => p.id !== null)),
  );

  ngOnDestroy(): void {
    for (const photo of this.items()) this.revoke(photo);
  }

  onFilesSelected(evt: Event): void {
    const input = evt.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = ''; // lets the same file be picked again
  }

  addFiles(files: File[]): void {
    const problems: string[] = [];
    const accepted: Photo[] = [];
    let count = this.items().length;
    for (const file of files) {
      if (count >= this.max) {
        problems.push(this.i18n.t('eventForm.photosErrLimit', { max: this.max }));
        break;
      }
      const problem = fileProblem(file);
      if (problem) {
        const key = { type: 'photosErrType', size: 'photosErrSize', empty: 'photosErrEmpty' }[
          problem
        ];
        problems.push(this.i18n.t(`eventForm.${key}`, { name: file.name, mb: this.maxMb }));
        continue;
      }
      accepted.push({
        key: nextKey++,
        id: null,
        file,
        name: file.name,
        previewUrl: URL.createObjectURL(file),
        blob: true,
        altText: '',
        savedAlt: '',
        status: 'queued',
        progress: 0,
        error: '',
        busy: false,
      });
      count++;
    }
    this.problems.set(problems);
    if (accepted.length) {
      this.items.update((list) => [...list, ...accepted]);
      void this.drain();
    }
  }

  /**
   * Uploads every queued photo to the just-created event, one at a time, and
   * resolves with how many failed (they stay in the list for a retry).
   */
  async uploadQueued(eventId: number): Promise<number> {
    this.createdId.set(eventId);
    await this.drain();
    return this.items().filter((p) => p.status === 'error').length;
  }

  retry(key: number): void {
    this.patch(key, { status: 'queued', error: '', progress: 0 });
    void this.drain();
  }

  remove(key: number): void {
    const photo = this.find(key);
    const eventId = this.target();
    if (!photo || photo.status === 'uploading') return;
    if (photo.id === null || eventId === null) {
      this.discard(photo);
      return;
    }
    this.patch(key, { busy: true });
    this.eventService.deleteEventImage(eventId, photo.id).subscribe({
      next: () => {
        this.discard(photo);
        this.problems.set([]);
      },
      error: (err) => {
        this.patch(key, { busy: false });
        this.toast.error(
          this.i18n.t('eventForm.photosDeleteFailed', {
            reason: galleryErrorMessage(err, this.tr),
          }),
        );
      },
    });
  }

  move(key: number, delta: -1 | 1): void {
    if (!this.canReorder()) return;
    const before = this.items();
    const from = before.findIndex((p) => p.key === key);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= before.length) return;
    const after = [...before];
    [after[from], after[to]] = [after[to], after[from]];
    this.items.set(after);

    const eventId = this.target();
    if (eventId === null) return; // queued: the upload order is the order
    this.reordering.set(true);
    const ids = after.flatMap((p) => (p.id === null ? [] : [p.id])); // canReorder(): all have one
    this.eventService.reorderEventImages(eventId, ids).subscribe({
      next: () => this.reordering.set(false),
      error: (err) => {
        this.reordering.set(false);
        this.items.set(before);
        this.toast.error(
          this.i18n.t('eventForm.photosReorderFailed', {
            reason: galleryErrorMessage(err, this.tr),
          }),
        );
      },
    });
  }

  onAltInput(key: number, evt: Event): void {
    this.patch(key, { altText: (evt.target as HTMLInputElement).value });
  }

  /** Saves the description of an uploaded photo when it differs from the server's. */
  saveAlt(key: number): void {
    const photo = this.find(key);
    const eventId = this.target();
    const id = photo?.id ?? null;
    if (!photo || id === null || eventId === null) return;
    if (photo.altText === photo.savedAlt || photo.busy) return;
    const sent = photo.altText;
    this.patch(key, { busy: true });
    this.eventService.updateEventImage(eventId, id, { alt_text: sent }).subscribe({
      next: (saved) => {
        this.patch(key, { busy: false, savedAlt: saved.alt_text });
        // Typed more while the request was in flight.
        if (this.find(key)?.altText !== saved.alt_text) this.saveAlt(key);
      },
      error: (err) => {
        this.patch(key, { busy: false });
        this.toast.error(
          this.i18n.t('eventForm.photosAltFailed', { reason: galleryErrorMessage(err, this.tr) }),
        );
      },
    });
  }

  // ── internals ──

  private readonly tr = (key: string, params?: Record<string, unknown>): string =>
    this.i18n.t(key, params);

  private find(key: number): Photo | undefined {
    return this.items().find((p) => p.key === key);
  }

  private patch(key: number, change: Partial<Photo>): void {
    this.items.update((list) => list.map((p) => (p.key === key ? { ...p, ...change } : p)));
  }

  private revoke(photo: Photo): void {
    if (photo.blob) URL.revokeObjectURL(photo.previewUrl);
  }

  private discard(photo: Photo): void {
    this.revoke(photo);
    this.items.update((list) => list.filter((p) => p.key !== photo.key));
  }

  /** Sends queued photos one at a time (the API appends in arrival order). */
  private drain(): Promise<void> {
    // A running loop picks up photos queued meanwhile; with nothing to send, do nothing.
    if (this.drainPromise) return this.drainPromise;
    if (!this.nextQueued()) return Promise.resolve();
    this.drainPromise = this.runDrain()
      .finally(() => {
        this.drainPromise = null;
      })
      // Something was queued just as the loop ended.
      .then(() => (this.nextQueued() ? this.drain() : undefined));
    return this.drainPromise;
  }

  private nextQueued(): { photo: Photo; file: File; eventId: number } | null {
    const eventId = this.target();
    const photo = this.items().find((p) => p.status === 'queued' && p.file);
    const file = photo?.file;
    return eventId === null || !photo || !file ? null : { photo, file, eventId };
  }

  private async runDrain(): Promise<void> {
    for (let job = this.nextQueued(); job; job = this.nextQueued()) {
      await this.uploadOne(job.eventId, job.photo, job.file);
    }
  }

  private uploadOne(eventId: number, photo: Photo, file: File): Promise<void> {
    const sentAlt = photo.altText;
    this.patch(photo.key, { status: 'uploading', progress: 0, error: '' });
    return new Promise<void>((resolve) => {
      this.eventService
        .uploadEventImage(eventId, file, sentAlt)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (ev) => {
            if (ev.type === HttpEventType.UploadProgress) {
              const percent = ev.total ? Math.round((100 * ev.loaded) / ev.total) : 0;
              this.patch(photo.key, { progress: Math.min(percent, 99) });
            } else if (ev.type === HttpEventType.Response && ev.body) {
              this.patch(photo.key, {
                id: ev.body.id,
                file: null,
                status: 'ready',
                progress: 100,
                savedAlt: ev.body.alt_text,
              });
              // Typed more while the file was on its way.
              if (this.find(photo.key)?.altText !== ev.body.alt_text) this.saveAlt(photo.key);
            }
          },
          error: (err) => {
            const reason = galleryErrorMessage(err, this.tr);
            this.patch(photo.key, { status: 'error', error: reason, progress: 0 });
            // The create form shows the failures inline; an existing event also toasts.
            if (this.eventId() !== null) {
              this.toast.error(
                this.i18n.t('eventForm.photosUploadFailed', { name: photo.name, reason }),
              );
            }
            resolve();
          },
          complete: () => resolve(),
        });
    });
  }
}
