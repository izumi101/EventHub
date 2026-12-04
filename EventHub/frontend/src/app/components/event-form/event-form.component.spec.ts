import { HttpEvent, HttpResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Subject, of } from 'rxjs';
import { I18nTestingModule } from '../../i18n/testing';
import type { Event, EventImage } from '../../models/models';
import { EventService } from '../../services/event.service';
import { EventFormComponent } from './event-form.component';

function image(id: number): EventImage {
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
  };
}

function savedEvent(images: EventImage[] = []): Event {
  return {
    id: 5,
    title: 'Jazz Night',
    description: 'Live jazz.',
    category: { id: 3, name: 'Music', description: '', icon: 'music' },
    date: '2099-12-11T19:00',
    end_date: null,
    location: 'Hall',
    address: '',
    price: '5000.00',
    max_participants: 100,
    is_online: false,
    online_link: '',
    tax_percent: '0.00',
    service_fee_percent: '0.00',
    fees_passed_to_buyer: true,
    refundable: true,
    currency: 'KZT',
    seo_title: '',
    seo_description: '',
    image: images[0]?.url ?? null,
    cover_thumbnail: images[0]?.thumbnail_url ?? null,
    images,
  } as Event;
}

function photo(name: string, type = 'image/jpeg'): File {
  return new File(['x'], name, { type });
}

const ROUTES = [
  { path: 'create-event', component: EventFormComponent },
  { path: 'edit-event/:id', component: EventFormComponent },
];

describe('EventFormComponent photos', () => {
  let uploads: { eventId: number; file: File; events: Subject<HttpEvent<EventImage>> }[];
  let service: {
    getCategories: ReturnType<typeof vi.fn>;
    getEvent: ReturnType<typeof vi.fn>;
    createEvent: ReturnType<typeof vi.fn>;
    updateEvent: ReturnType<typeof vi.fn>;
    uploadEventImage: ReturnType<typeof vi.fn>;
  };
  let navigate: ReturnType<typeof vi.fn>;
  // jsdom has no object URLs.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realCreate = URL.createObjectURL;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realRevoke = URL.revokeObjectURL;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    uploads = [];
    service = {
      getCategories: vi.fn(() => of([{ id: 3, name: 'Music', icon: 'music' }])),
      getEvent: vi.fn(() => of(savedEvent([image(1), image(2)]))),
      createEvent: vi.fn(() => of({ id: 77 })),
      updateEvent: vi.fn(() => of({ id: 5 })),
      uploadEventImage: vi.fn((eventId: number, file: File) => {
        const events = new Subject<HttpEvent<EventImage>>();
        uploads.push({ eventId, file, events });
        return events;
      }),
    };
    navigate = vi.fn().mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  });

  async function open(url: string) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [I18nTestingModule],
      providers: [provideRouter(ROUTES), { provide: EventService, useValue: service }],
    });
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockImplementation(navigate as never);
    const harness = await RouterTestingHarness.create();
    const cmp = await harness.navigateByUrl(url, EventFormComponent);
    harness.detectChanges();
    const el = harness.fixture.nativeElement as HTMLElement;
    return { harness, cmp, el };
  }

  function fillCreateForm(cmp: EventFormComponent): void {
    cmp.formData.title = 'Jazz Night';
    cmp.formData.description = 'Live jazz.';
    cmp.formData.category = 3;
    cmp.formData.date = '2099-12-11T19:00';
    cmp.formData.location = 'Hall';
  }

  const submit = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const answer = (index: number, body: EventImage) => {
    uploads[index].events.next(new HttpResponse({ body, status: 201 }));
    uploads[index].events.complete();
  };
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it('has a Photos section instead of the old single cover upload', async () => {
    const { el } = await open('/create-event');
    expect(el.querySelector('#cover-image')).toBeNull();
    expect(el.querySelector('app-event-gallery-editor')).not.toBeNull();
    expect(el.querySelector('label[for="gallery-files"]')?.textContent.trim()).toBe('Add photos');
  });

  describe('create', () => {
    it('creates the event with plain JSON first, then uploads the queued photos one by one', async () => {
      const { harness, cmp, el } = await open('/create-event');
      fillCreateForm(cmp);
      cmp.gallery()!.addFiles([photo('a.jpg'), photo('b.png', 'image/png')]);
      harness.detectChanges();
      expect(service.uploadEventImage).not.toHaveBeenCalled(); // no event yet

      cmp.onSubmit();
      harness.detectChanges();

      expect(service.createEvent).toHaveBeenCalledTimes(1);
      const body = service.createEvent.mock.calls[0][0] as Record<string, unknown>;
      expect(body).not.toBeInstanceOf(FormData);
      expect(body).not.toHaveProperty('image');
      expect(body).toMatchObject({ title: 'Jazz Night', category_id: 3, location: 'Hall' });

      // The upload starts after the event exists, against its id, in order.
      expect(uploads.map((u) => [u.eventId, u.file.name])).toEqual([[77, 'a.jpg']]);
      expect(submit(el).disabled).toBe(true);
      expect(navigate).not.toHaveBeenCalled();

      answer(0, image(10));
      await flush();
      expect(uploads.map((u) => u.file.name)).toEqual(['a.jpg', 'b.png']);
      answer(1, image(11));
      await flush();
      harness.detectChanges();

      expect(cmp.success).toBe('Event created and submitted for review.');
      vi.advanceTimersByTime(1000);
      expect(navigate).toHaveBeenCalledWith(['/events', 77]);
    });

    it('goes straight to the event when there are no photos', async () => {
      const { cmp } = await open('/create-event');
      fillCreateForm(cmp);
      cmp.onSubmit();
      await flush();
      expect(service.uploadEventImage).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(navigate).toHaveBeenCalledWith(['/events', 77]);
    });

    it('keeps the event and the form when a photo fails, and never creates it twice', async () => {
      const { harness, cmp, el } = await open('/create-event');
      fillCreateForm(cmp);
      cmp.gallery()!.addFiles([photo('a.jpg')]);
      cmp.onSubmit();
      uploads[0].events.error({ status: 400, error: { code: 'image_too_large' } });
      await flush();
      harness.detectChanges();

      const alerts = Array.from(el.querySelectorAll('[role="alert"]')).map((a) =>
        a.textContent.trim(),
      );
      expect(alerts).toContain(
        'The event was created, but some photos were not uploaded. Retry them below or add them later by editing the event.',
      );
      expect(el.textContent).toContain('a.jpg: The image is larger than 8 MB.');
      // The submit button is gone, a link to the new event takes its place.
      expect(el.querySelector('button[type="submit"]')).toBeNull();
      const open_ = el.querySelector<HTMLAnchorElement>('a.btn-primary')!;
      expect(open_.textContent.trim()).toBe('Open the event');
      expect(open_.getAttribute('href')).toBe('/events/77');
      vi.advanceTimersByTime(5000);
      expect(navigate).not.toHaveBeenCalled();
      expect(service.createEvent).toHaveBeenCalledTimes(1);

      // Retrying the photo in place works against the same event.
      el.querySelector<HTMLButtonElement>('button[aria-label^="Retry upload"]')!.click();
      expect(uploads.map((u) => u.eventId)).toEqual([77, 77]);
    });

    it('does not create the event when the form is invalid, and keeps the photos', async () => {
      const { harness, cmp, el } = await open('/create-event');
      cmp.gallery()!.addFiles([photo('a.jpg')]);
      cmp.onSubmit();
      harness.detectChanges();
      expect(service.createEvent).not.toHaveBeenCalled();
      expect(cmp.error).toBe('Title is required.');
      expect(el.querySelectorAll('[data-testid="photo-item"]')).toHaveLength(1);
    });
  });

  describe('edit', () => {
    it('shows the current gallery in the editor', async () => {
      const { el } = await open('/edit-event/5');
      expect(service.getEvent).toHaveBeenCalledWith(5);
      const thumbs = Array.from(
        el.querySelectorAll<HTMLImageElement>('[data-testid="photo-item"] img'),
      );
      expect(thumbs.map((i) => i.getAttribute('src'))).toEqual([
        'https://h/media/events/gallery/5/p1-thumb.webp',
        'https://h/media/events/gallery/5/p2-thumb.webp',
      ]);
    });

    it('saves the event as plain JSON without any image field', async () => {
      const { cmp } = await open('/edit-event/5');
      cmp.onSubmit();
      expect(service.updateEvent).toHaveBeenCalledTimes(1);
      const [id, body] = service.updateEvent.mock.calls[0] as [number, Record<string, unknown>];
      expect(id).toBe(5);
      expect(body).not.toBeInstanceOf(FormData);
      expect(body).not.toHaveProperty('image');
      expect(service.createEvent).not.toHaveBeenCalled();
      await flush();
      vi.advanceTimersByTime(1000);
      expect(navigate).toHaveBeenCalledWith(['/events', 5]);
    });

    it('uploads a picked photo at once, against this event, and holds Save back meanwhile', async () => {
      const { harness, cmp, el } = await open('/edit-event/5');
      cmp.gallery()!.addFiles([photo('new.jpg')]);
      harness.detectChanges();
      expect(uploads.map((u) => [u.eventId, u.file.name])).toEqual([[5, 'new.jpg']]);
      expect(submit(el).disabled).toBe(true);

      answer(0, image(3));
      await flush();
      harness.detectChanges();
      expect(submit(el).disabled).toBe(false);
    });
  });
});
