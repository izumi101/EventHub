import { HttpEvent, HttpEventType, HttpResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { I18nTestingModule } from '../../i18n/testing';
import type { EventImage } from '../../models/models';
import { EventService } from '../../services/event.service';
import { ToastService } from '../../services/toast.service';
import { EventGalleryEditorComponent } from './event-gallery-editor.component';
import { GALLERY_MAX_BYTES } from './gallery-limits';

function image(id: number, overrides: Partial<EventImage> = {}): EventImage {
  return {
    id,
    position: id - 1,
    url: `https://h/media/events/gallery/5/p${id}.webp`,
    thumbnail_url: `https://h/media/events/gallery/5/p${id}-thumb.webp`,
    width: 1600,
    height: 1067,
    alt_text: '',
    credit: '',
    license: '',
    source_url: '',
    ...overrides,
  };
}

function file(name: string, type = 'image/jpeg', size = 1000): File {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

interface Upload {
  eventId: number;
  file: File;
  alt: string;
  events: Subject<HttpEvent<EventImage>>;
}

/** A hand-driven EventService: uploads stay open until the test answers them. */
function makeService() {
  const uploads: Upload[] = [];
  return {
    uploads,
    uploadEventImage: vi.fn((eventId: number, f: File, alt?: string) => {
      const events = new Subject<HttpEvent<EventImage>>();
      uploads.push({ eventId, file: f, alt: alt ?? '', events });
      return events;
    }),
    deleteEventImage: vi.fn((): Observable<null> => of(null)),
    reorderEventImages: vi.fn((): Observable<EventImage[]> => of([])),
    updateEventImage: vi.fn(
      (_event: number, id: number, patch: Partial<EventImage>): Observable<EventImage> =>
        of(image(id, patch)),
    ),
  };
}

const progress = (loaded: number, total = 100) =>
  ({ type: HttpEventType.UploadProgress, loaded, total }) as HttpEvent<EventImage>;

function finish(u: Upload, saved: EventImage): void {
  u.events.next(new HttpResponse({ body: saved, status: 201 }));
  u.events.complete();
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

describe('EventGalleryEditorComponent', () => {
  let service: ReturnType<typeof makeService>;
  let urls: number;
  let revoked: string[];
  // jsdom has no object URLs: the real functions are undefined and only put back.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realCreate = URL.createObjectURL;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realRevoke = URL.revokeObjectURL;

  beforeEach(() => {
    service = makeService();
    urls = 0;
    revoked = [];
    URL.createObjectURL = vi.fn(() => `blob:preview-${++urls}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u);
    });
  });

  afterEach(() => {
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  });

  function setup(inputs: { eventId?: number | null; images?: EventImage[] } = {}) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [I18nTestingModule, EventGalleryEditorComponent],
      providers: [{ provide: EventService, useValue: service }],
    });
    const fixture: ComponentFixture<EventGalleryEditorComponent> = TestBed.createComponent(
      EventGalleryEditorComponent,
    );
    fixture.componentRef.setInput('eventId', inputs.eventId ?? null);
    fixture.componentRef.setInput('images', inputs.images ?? []);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const cmp = fixture.componentInstance;
    const toast = TestBed.inject(ToastService);
    const items = () => Array.from(el.querySelectorAll<HTMLElement>('[data-testid="photo-item"]'));
    const previews = () => items().map((li) => li.querySelector('img')!.getAttribute('src'));
    const problems = () =>
      Array.from(el.querySelectorAll('[data-testid="photo-problems"] li')).map((li) =>
        li.textContent.trim(),
      );
    const btn = (n: number, label: string) =>
      items()[n - 1].querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!;
    const alt = (n: number) =>
      items()[n - 1].querySelector<HTMLInputElement>('input[type="text"]')!;
    const toasts = () => toast.toasts().map((t) => t.message);
    const add = (...files: File[]) => {
      cmp.addFiles(files);
      fixture.detectChanges();
    };
    return { fixture, el, cmp, items, previews, problems, btn, alt, toasts, add };
  }

  describe('layout and accessibility', () => {
    it('has a visible label for the file input, a hint with the limits and an empty state', () => {
      const { el } = setup();
      const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
      const label = el.querySelector<HTMLLabelElement>(`label[for="${input.id}"]`)!;
      expect(label.textContent.trim()).toBe('Add photos');
      expect(input.multiple).toBe(true);
      expect(input.accept).toBe('image/jpeg,image/png,image/webp');
      expect(el.textContent).toContain('Up to 6 photos, JPEG, PNG or WebP, 8 MB each.');
      expect(el.textContent).toContain('No photos yet.');
      expect(el.querySelector('[data-testid="photo-count"]')?.textContent.trim()).toBe(
        'Photos: 0 / 6',
      );
      expect(el.querySelector('ol')).toBeNull();
    });

    it('lists photos in an ordered list with labelled real buttons', () => {
      const { el, items, btn } = setup({ eventId: 5, images: [image(1), image(2)] });
      const list = el.querySelector('ol')!;
      expect(list.getAttribute('aria-label')).toBe('Event photos');
      expect(items()).toHaveLength(2);
      const buttons = Array.from(items()[0].querySelectorAll('button'));
      expect(buttons.every((b) => b.type === 'button' && b.getAttribute('aria-label'))).toBe(true);
      expect(btn(2, 'Move photo 2 left')).not.toBeNull();
      expect(btn(1, 'Remove photo 1')).not.toBeNull();
    });

    it('puts the Cover badge on the first photo only', () => {
      const { el } = setup({ eventId: 5, images: [image(1), image(2), image(3)] });
      const badges = el.querySelectorAll('[data-testid="cover-badge"]');
      expect(badges).toHaveLength(1);
      expect(badges[0].textContent.trim()).toBe('Cover');
      expect(el.querySelector('li [data-testid="cover-badge"]')).toBe(
        el.querySelector('li:first-child [data-testid="cover-badge"]'),
      );
    });

    it('shows the server thumbnails of an existing gallery', () => {
      const { previews } = setup({ eventId: 5, images: [image(1), image(2)] });
      expect(previews()).toEqual([
        'https://h/media/events/gallery/5/p1-thumb.webp',
        'https://h/media/events/gallery/5/p2-thumb.webp',
      ]);
    });
  });

  describe('limits', () => {
    it('accepts JPEG, PNG and WebP and shows a local preview for each', () => {
      const { add, previews, el } = setup();
      add(file('a.jpg'), file('b.png', 'image/png'), file('c.webp', 'image/webp'));
      expect(previews()).toEqual(['blob:preview-1', 'blob:preview-2', 'blob:preview-3']);
      expect(el.querySelector('[data-testid="photo-problems"]')).toBeNull();
      expect(el.querySelector('[data-testid="photo-count"]')?.textContent.trim()).toBe(
        'Photos: 3 / 6',
      );
    });

    it('rejects other types, empty files and files over 8 MB with a message naming the file', () => {
      const { add, previews, problems } = setup();
      add(
        file('anim.gif', 'image/gif'),
        file('huge.jpg', 'image/jpeg', GALLERY_MAX_BYTES + 1),
        file('empty.png', 'image/png', 0),
        file('ok.jpg'),
      );
      expect(previews()).toHaveLength(1);
      expect(problems()).toEqual([
        'anim.gif: only JPEG, PNG or WebP images are allowed.',
        'huge.jpg: the file is larger than 8 MB.',
        'empty.png: the file is empty.',
      ]);
    });

    it('accepts a file of exactly 8 MB', () => {
      const { add, previews } = setup();
      add(file('edge.jpg', 'image/jpeg', GALLERY_MAX_BYTES));
      expect(previews()).toHaveLength(1);
    });

    it('stops at 6 photos, says so, and disables the file input', () => {
      const { add, previews, problems, el } = setup();
      add(...Array.from({ length: 7 }, (_, i) => file(`p${i}.jpg`)));
      expect(previews()).toHaveLength(6);
      expect(problems()).toEqual(['An event can have at most 6 photos.']);
      expect(el.querySelector<HTMLInputElement>('input[type="file"]')!.disabled).toBe(true);
    });

    it('counts the photos an event already has', () => {
      const { add, previews, problems } = setup({
        eventId: 5,
        images: [1, 2, 3, 4, 5].map((i) => image(i)),
      });
      add(file('a.jpg'), file('b.jpg'));
      expect(previews()).toHaveLength(6);
      expect(problems()).toEqual(['An event can have at most 6 photos.']);
    });

    it('takes the files of the file input and resets it', () => {
      const { fixture, el, previews } = setup();
      const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(input, 'files', { value: [file('a.jpg'), file('b.jpg')] });
      input.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(previews()).toHaveLength(2);
    });

    it('clears old messages when the next pick is fine', () => {
      const { add, problems } = setup();
      add(file('x.gif', 'image/gif'));
      expect(problems()).toHaveLength(1);
      add(file('ok.jpg'));
      expect(problems()).toEqual([]);
    });
  });

  describe('create mode (no event yet)', () => {
    it('queues files without calling the API', () => {
      const { add, el } = setup();
      add(file('a.jpg'), file('b.jpg'));
      expect(service.uploadEventImage).not.toHaveBeenCalled();
      expect(el.textContent).toContain('Photos are uploaded right after the event is created.');
    });

    it('reorders the queue with the move buttons, and the Cover badge follows', () => {
      const { add, btn, fixture, items, alt } = setup();
      add(file('a.jpg'), file('b.jpg'), file('c.jpg'));
      alt(1).value = 'first';
      alt(1).dispatchEvent(new Event('input'));
      expect(btn(1, 'Move photo 1 left').disabled).toBe(true);
      expect(btn(3, 'Move photo 3 right').disabled).toBe(true);

      btn(1, 'Move photo 1 right').click();
      fixture.detectChanges();
      expect(alt(2).value).toBe('first');
      expect(items()[0].querySelector('[data-testid="cover-badge"]')).not.toBeNull();
      expect(items()[1].querySelector('[data-testid="cover-badge"]')).toBeNull();
      expect(service.reorderEventImages).not.toHaveBeenCalled();
    });

    it('removes a queued photo and revokes its preview', () => {
      const { add, btn, fixture, previews } = setup();
      add(file('a.jpg'), file('b.jpg'));
      btn(1, 'Remove photo 1').click();
      fixture.detectChanges();
      expect(previews()).toEqual(['blob:preview-2']);
      expect(revoked).toEqual(['blob:preview-1']);
      expect(service.deleteEventImage).not.toHaveBeenCalled();
    });

    it('revokes every remaining preview when destroyed', () => {
      const { add, fixture } = setup();
      add(file('a.jpg'), file('b.jpg'));
      fixture.destroy();
      expect(revoked.sort()).toEqual(['blob:preview-1', 'blob:preview-2']);
    });

    it('uploads the queue one by one after the event is created, with progress', async () => {
      const { add, cmp, fixture, el } = setup();
      add(file('a.jpg'), file('b.jpg'));
      const alt = el.querySelector<HTMLInputElement>('input[type="text"]')!;
      alt.value = 'The stage';
      alt.dispatchEvent(new Event('input'));

      const done = cmp.uploadQueued(42);
      fixture.detectChanges();
      // Only the first file is on its way.
      expect(service.uploadEventImage).toHaveBeenCalledTimes(1);
      expect(service.uploads[0]).toMatchObject({ eventId: 42, alt: 'The stage' });
      expect(service.uploads[0].file.name).toBe('a.jpg');

      service.uploads[0].events.next(progress(40));
      fixture.detectChanges();
      const bar = el.querySelector('[role="progressbar"]')!;
      expect(bar.getAttribute('aria-valuenow')).toBe('40');
      expect(el.querySelector('[data-testid="photo-progress"]')?.textContent).toContain(
        'Uploading 40%',
      );
      expect(el.textContent).toContain('Waiting'); // the second one

      finish(service.uploads[0], image(10, { alt_text: 'The stage' }));
      await settle();
      fixture.detectChanges();
      expect(service.uploadEventImage).toHaveBeenCalledTimes(2);
      expect(service.uploads[1].file.name).toBe('b.jpg');

      finish(service.uploads[1], image(11));
      expect(await done).toBe(0);
      fixture.detectChanges();
      expect(el.querySelector('[role="progressbar"]')).toBeNull();
      expect(el.querySelector('[data-testid="photo-problems"]')).toBeNull();
    });

    it('keeps a failed photo with a localized reason, goes on, and retries on demand', async () => {
      const { add, cmp, fixture, el, btn, toasts } = setup();
      add(file('a.jpg'), file('b.jpg'));
      const done = cmp.uploadQueued(42);
      finish(service.uploads[0], image(10));
      await settle();
      service.uploads[1].events.error({
        status: 400,
        error: { error: 'bad', code: 'image_invalid' },
      });
      expect(await done).toBe(1);
      fixture.detectChanges();

      expect(el.textContent).toContain('b.jpg: The file is not a valid image.');
      expect(toasts()).toEqual([]); // the create form reports it inline
      expect(cmp.items().map((p) => p.status)).toEqual(['ready', 'error']);

      btn(2, 'Retry upload of photo 2').click();
      fixture.detectChanges();
      expect(service.uploadEventImage).toHaveBeenCalledTimes(3);
      finish(service.uploads[2], image(11));
      await settle();
      fixture.detectChanges();
      expect(cmp.items().map((p) => p.status)).toEqual(['ready', 'ready']);
      expect(el.textContent).not.toContain('not a valid image');
    });

    it('maps every API error code to its own message', async () => {
      const { add, cmp } = setup();
      add(file('a.jpg'));
      const done = cmp.uploadQueued(42);
      service.uploads[0].events.error({ status: 400, error: { code: 'image_too_many_pixels' } });
      await done;
      expect(cmp.items()[0].error).toBe('The image has too many pixels. Use a smaller one.');
    });

    it('reports busy while photos are on their way', async () => {
      const { add, cmp } = setup();
      add(file('a.jpg'));
      expect(cmp.busy()).toBe(false); // queued, nothing to send to yet
      const done = cmp.uploadQueued(42);
      expect(cmp.busy()).toBe(true);
      finish(service.uploads[0], image(10));
      await done;
      expect(cmp.busy()).toBe(false);
    });

    it('resolves 0 when nothing was queued', async () => {
      const { cmp } = setup();
      expect(await cmp.uploadQueued(42)).toBe(0);
      expect(service.uploadEventImage).not.toHaveBeenCalled();
    });
  });

  describe('edit mode (saved at once)', () => {
    it('uploads a picked file immediately, one at a time, and ends with a normal photo', async () => {
      const { add, fixture, items } = setup({ eventId: 5, images: [image(1)] });
      add(file('a.jpg'), file('b.jpg'));
      expect(service.uploadEventImage).toHaveBeenCalledTimes(1);
      expect(service.uploads[0]).toMatchObject({ eventId: 5 });

      service.uploads[0].events.next(progress(60));
      fixture.detectChanges();
      expect(items()[1].querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
        '60',
      );

      finish(service.uploads[0], image(2));
      await settle();
      expect(service.uploadEventImage).toHaveBeenCalledTimes(2);
      finish(service.uploads[1], image(3));
      await settle();
      fixture.detectChanges();
      expect(items()).toHaveLength(3);
      expect(fixture.componentInstance.items().map((p) => p.id)).toEqual([1, 2, 3]);
    });

    it('toasts the reason when an upload fails', async () => {
      const { add, fixture, toasts } = setup({ eventId: 5 });
      add(file('a.jpg'));
      service.uploads[0].events.error({ status: 400, error: { code: 'gallery_full' } });
      await settle();
      fixture.detectChanges();
      expect(toasts()).toEqual(['Could not upload a.jpg: An event can have at most 6 photos.']);
    });

    it('deletes through the API and drops the photo (the next one becomes the cover)', () => {
      const { btn, fixture, items } = setup({ eventId: 5, images: [image(1), image(2)] });
      btn(1, 'Remove photo 1').click();
      fixture.detectChanges();
      expect(service.deleteEventImage).toHaveBeenCalledWith(5, 1);
      expect(items()).toHaveLength(1);
      expect(items()[0].querySelector('[data-testid="cover-badge"]')).not.toBeNull();
    });

    it('keeps the photo and toasts when the delete fails', () => {
      service.deleteEventImage.mockReturnValueOnce(
        throwError(() => ({ status: 500, error: null })),
      );
      const { btn, fixture, items, toasts } = setup({ eventId: 5, images: [image(1), image(2)] });
      btn(1, 'Remove photo 1').click();
      fixture.detectChanges();
      expect(items()).toHaveLength(2);
      expect(toasts()).toEqual([
        'Could not remove the photo: The photo could not be saved. Try again.',
      ]);
      expect(btn(1, 'Remove photo 1').disabled).toBe(false);
    });

    it('sends the full new order when a photo moves, and keeps it', () => {
      const { btn, fixture, el } = setup({ eventId: 5, images: [image(1), image(2), image(3)] });
      btn(2, 'Move photo 2 left').click();
      fixture.detectChanges();
      expect(service.reorderEventImages).toHaveBeenCalledWith(5, [2, 1, 3]);
      expect(fixture.componentInstance.items().map((p) => p.id)).toEqual([2, 1, 3]);
      // photo 2 is the cover now
      expect(el.querySelector('li:first-child [data-testid="cover-badge"]')).not.toBeNull();

      btn(2, 'Move photo 2 right').click();
      expect(service.reorderEventImages).toHaveBeenLastCalledWith(5, [2, 3, 1]);
    });

    it('puts the order back and toasts when reordering fails', () => {
      service.reorderEventImages.mockReturnValueOnce(
        throwError(() => ({ status: 400, error: { code: 'gallery_order_mismatch' } })),
      );
      const { btn, fixture, toasts } = setup({ eventId: 5, images: [image(1), image(2)] });
      btn(1, 'Move photo 1 right').click();
      fixture.detectChanges();
      expect(fixture.componentInstance.items().map((p) => p.id)).toEqual([1, 2]);
      expect(toasts()).toEqual([
        'Could not change the photo order: The photo list changed. Reload the page and try again.',
      ]);
      expect(btn(1, 'Move photo 1 right').disabled).toBe(false);
    });

    it('does not allow moving while a photo is still uploading', () => {
      const { add, btn } = setup({ eventId: 5, images: [image(1), image(2)] });
      add(file('a.jpg'));
      expect(btn(1, 'Move photo 1 right').disabled).toBe(true);
      expect(service.reorderEventImages).not.toHaveBeenCalled();
    });

    it('saves the description on blur, only when it changed', () => {
      const { alt, fixture } = setup({ eventId: 5, images: [image(1, { alt_text: 'old' })] });
      alt(1).dispatchEvent(new Event('blur'));
      expect(service.updateEventImage).not.toHaveBeenCalled(); // untouched

      alt(1).value = 'New text';
      alt(1).dispatchEvent(new Event('input'));
      expect(service.updateEventImage).not.toHaveBeenCalled(); // not while typing
      alt(1).dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(service.updateEventImage).toHaveBeenCalledWith(5, 1, { alt_text: 'New text' });

      alt(1).dispatchEvent(new Event('blur'));
      expect(service.updateEventImage).toHaveBeenCalledTimes(1); // saved, nothing new
    });

    it('limits the description to 200 characters', () => {
      const { alt } = setup({ eventId: 5, images: [image(1)] });
      expect(alt(1).maxLength).toBe(200);
      expect(alt(1).getAttribute('aria-label')).toBe('Description of photo 1');
    });

    it('toasts when saving the description fails, and tries again on the next blur', () => {
      service.updateEventImage.mockReturnValueOnce(
        throwError(() => ({ status: 400, error: { alt_text: ['Too long'] } })),
      );
      const { alt, toasts } = setup({ eventId: 5, images: [image(1)] });
      alt(1).value = 'x';
      alt(1).dispatchEvent(new Event('input'));
      alt(1).dispatchEvent(new Event('blur'));
      expect(toasts()).toEqual([
        'Could not save the description: The description must be at most 200 characters.',
      ]);
      alt(1).dispatchEvent(new Event('blur'));
      expect(service.updateEventImage).toHaveBeenCalledTimes(2);
    });

    it('sends the description typed while a photo was uploading', async () => {
      const { add, alt, fixture } = setup({ eventId: 5 });
      add(file('a.jpg'));
      alt(1).value = 'typed late';
      alt(1).dispatchEvent(new Event('input'));
      finish(service.uploads[0], image(2));
      await settle();
      fixture.detectChanges();
      expect(service.updateEventImage).toHaveBeenCalledWith(5, 2, { alt_text: 'typed late' });
    });

    it('revokes the blob preview of a photo when it is removed after upload', async () => {
      const { add, btn, fixture } = setup({ eventId: 5 });
      add(file('a.jpg'));
      finish(service.uploads[0], image(2));
      await settle();
      fixture.detectChanges();
      btn(1, 'Remove photo 1').click();
      expect(revoked).toEqual(['blob:preview-1']);
    });
  });
});
