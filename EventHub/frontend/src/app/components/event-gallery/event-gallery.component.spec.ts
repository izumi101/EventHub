import { ComponentFixture, TestBed } from '@angular/core/testing';
import { I18nTestingModule } from '../../i18n/testing';
import { LanguageService } from '../../i18n/language.service';
import type { Event, EventImage } from '../../models/models';
import { EventGalleryComponent, SWIPE_THRESHOLD } from './event-gallery.component';

function photo(id: number, overrides: Partial<EventImage> = {}): EventImage {
  return {
    id,
    position: id - 1,
    url: `https://h/media/events/gallery/1/p${id}.webp`,
    thumbnail_url: `https://h/media/events/gallery/1/p${id}-thumb.webp`,
    width: 1600,
    height: 1067,
    alt_text: '',
    credit: '',
    license: '',
    source_url: '',
    ...overrides,
  };
}

function eventWith(images: EventImage[], overrides: Partial<Event> = {}): Event {
  return {
    id: 5,
    title: 'Jazz Night',
    category: { id: 1, name: 'Music', icon: 'music', event_count: 1 },
    image: images[0]?.url ?? null,
    cover_thumbnail: images[0]?.thumbnail_url ?? null,
    images,
    ...overrides,
  } as Event;
}

function render(event: Event): {
  fixture: ComponentFixture<EventGalleryComponent>;
  el: HTMLElement;
} {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [I18nTestingModule, EventGalleryComponent] });
  const fixture = TestBed.createComponent(EventGalleryComponent);
  fixture.componentRef.setInput('event', event);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

const imgs = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLImageElement>('img'));
const region = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="region"]')!;
const dots = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.gallery-dot'));
const counter = (el: HTMLElement) => el.querySelector('.gallery-counter')?.textContent.trim();
const button = (el: HTMLElement, label: string) =>
  el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

function pointer(
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  target: Element,
  x: number,
  y: number,
): void {
  const init = { clientX: x, clientY: y, bubbles: true, cancelable: true };
  const e =
    typeof PointerEvent === 'function'
      ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'touch' })
      : Object.assign(new MouseEvent(type, init), { pointerId: 1, pointerType: 'touch' });
  target.dispatchEvent(e);
}

function swipe(el: HTMLElement, fromX: number, toX: number, dy = 0): void {
  const target = region(el);
  pointer('pointerdown', target, fromX, 100);
  pointer('pointerup', target, toX, 100 + dy);
}

describe('EventGalleryComponent', () => {
  describe('without photos', () => {
    it('shows the category cover and no image', () => {
      const { el } = render(eventWith([], { image: null }));
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('.event-media-cover')).not.toBeNull();
      expect(el.querySelector('[role="region"]')).toBeNull();
    });

    it('shows the legacy single image of an event without a gallery', () => {
      const { el } = render(eventWith([], { image: 'https://h/media/events/old.jpg' }));
      expect(imgs(el).map((i) => i.getAttribute('src'))).toEqual([
        'https://h/media/events/old.jpg',
      ]);
      expect(el.querySelector('.event-media-cover')).toBeNull();
    });
  });

  describe('one photo', () => {
    it('is a plain image: eager, high priority, sized, no carousel controls', () => {
      const { el } = render(eventWith([photo(1)]));
      const img = el.querySelector('img')!;
      expect(img.getAttribute('src')).toBe('https://h/media/events/gallery/1/p1.webp');
      expect(img.getAttribute('loading')).toBe('eager');
      expect(img.getAttribute('fetchpriority')).toBe('high');
      expect(img.getAttribute('width')).toBe('1600');
      expect(img.getAttribute('height')).toBe('1067');
      expect(el.querySelector('[aria-roledescription="carousel"]')).toBeNull();
      expect(el.querySelector('button')).toBeNull();
      expect(counter(el)).toBeUndefined();
    });

    it('uses the photo alt text, else the event title', () => {
      expect(
        render(eventWith([photo(1, { alt_text: 'The stage' })])).el.querySelector('img')!.alt,
      ).toBe('The stage');
      expect(render(eventWith([photo(1)])).el.querySelector('img')!.alt).toBe('Jazz Night');
    });

    it('falls back to the category cover when the photo fails to load', () => {
      const { fixture, el } = render(eventWith([photo(1)]));
      el.querySelector('img')!.dispatchEvent(new window.Event('error'));
      fixture.detectChanges();
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('.event-media-cover')).not.toBeNull();
    });
  });

  describe('carousel', () => {
    const four = () => [photo(1), photo(2), photo(3), photo(4)];

    it('is an accessible carousel with one slide group per photo', () => {
      const { el } = render(eventWith(four()));
      const r = region(el);
      expect(r.getAttribute('aria-roledescription')).toBe('carousel');
      expect(r.getAttribute('aria-label')).toBe('Event photos');
      expect(r.getAttribute('tabindex')).toBe('0');
      const slides = Array.from(el.querySelectorAll('[aria-roledescription="slide"]'));
      expect(slides.map((s) => s.getAttribute('aria-label'))).toEqual([
        '1 of 4',
        '2 of 4',
        '3 of 4',
        '4 of 4',
      ]);
      expect(slides.every((s) => s.getAttribute('role') === 'group')).toBe(true);
      expect(slides.map((s) => s.getAttribute('aria-hidden'))).toEqual([
        null,
        'true',
        'true',
        'true',
      ]);
    });

    it('loads the first photo eagerly with high priority and the rest lazily', () => {
      const { el } = render(eventWith(four()));
      const list = imgs(el);
      expect(list.map((i) => i.getAttribute('loading'))).toEqual(['eager', 'lazy', 'lazy', 'lazy']);
      expect(list.map((i) => i.getAttribute('fetchpriority'))).toEqual(['high', null, null, null]);
      expect(list.every((i) => i.getAttribute('width') === '1600')).toBe(true);
    });

    it('shows the counter, dots and marks the current dot', () => {
      const { el } = render(eventWith(four()));
      expect(counter(el)).toBe('1 / 4');
      expect(dots(el).map((d) => d.getAttribute('aria-current'))).toEqual([
        'true',
        null,
        null,
        null,
      ]);
      expect(dots(el)[2].getAttribute('aria-label')).toBe('Go to photo 3');
    });

    it('moves with next and previous and wraps around at both ends', () => {
      const { fixture, el } = render(eventWith(four()));
      const track = () => el.querySelector<HTMLElement>('.gallery-track')!.style.transform;
      expect(track()).toBe('translateX(-0%)');

      button(el, 'Next photo').click();
      fixture.detectChanges();
      expect(counter(el)).toBe('2 / 4');
      expect(track()).toBe('translateX(-100%)');

      button(el, 'Previous photo').click();
      button(el, 'Previous photo').click();
      fixture.detectChanges();
      expect(counter(el)).toBe('4 / 4'); // wrapped from the first to the last
      expect(dots(el)[3].getAttribute('aria-current')).toBe('true');

      button(el, 'Next photo').click();
      fixture.detectChanges();
      expect(counter(el)).toBe('1 / 4'); // and back to the first
    });

    it('jumps to a photo with its dot', () => {
      const { fixture, el } = render(eventWith(four()));
      dots(el)[2].click();
      fixture.detectChanges();
      expect(counter(el)).toBe('3 / 4');
      expect(
        el.querySelectorAll('[aria-roledescription="slide"]')[2].getAttribute('aria-hidden'),
      ).toBeNull();
      expect(dots(el)[2].getAttribute('aria-current')).toBe('true');
      expect(dots(el)[0].getAttribute('aria-current')).toBeNull();
    });

    it('moves with the arrow keys and ignores other keys', () => {
      const { fixture, el } = render(eventWith(four()));
      const key = (k: string) => {
        const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
        region(el).dispatchEvent(e);
        fixture.detectChanges();
        return e;
      };
      expect(key('ArrowRight').defaultPrevented).toBe(true);
      expect(counter(el)).toBe('2 / 4');
      key('ArrowRight');
      key('ArrowLeft');
      expect(counter(el)).toBe('2 / 4');
      expect(key('Enter').defaultPrevented).toBe(false);
      expect(key('ArrowUp').defaultPrevented).toBe(false);
      expect(counter(el)).toBe('2 / 4');
    });

    it('swipes left to the next photo and right to the previous one', () => {
      const { fixture, el } = render(eventWith(four()));
      swipe(el, 300, 300 - SWIPE_THRESHOLD - 10);
      fixture.detectChanges();
      expect(counter(el)).toBe('2 / 4');
      swipe(el, 100, 100 + SWIPE_THRESHOLD + 10);
      fixture.detectChanges();
      expect(counter(el)).toBe('1 / 4');
    });

    it('ignores short drags, vertical scrolling, cancelled gestures and taps on buttons', () => {
      const { fixture, el } = render(eventWith(four()));
      swipe(el, 300, 300 - SWIPE_THRESHOLD + 5); // too short
      swipe(el, 300, 200, 150); // mostly vertical
      pointer('pointerdown', region(el), 300, 100);
      pointer('pointercancel', region(el), 300, 100);
      pointer('pointerup', region(el), 100, 100); // no matching down any more
      pointer('pointerdown', button(el, 'Next photo'), 300, 100);
      pointer('pointerup', region(el), 100, 100);
      fixture.detectChanges();
      expect(counter(el)).toBe('1 / 4');
    });

    it('skips a photo that fails to load and keeps counting the others', () => {
      const { fixture, el } = render(eventWith(four()));
      imgs(el)[1].dispatchEvent(new window.Event('error'));
      fixture.detectChanges();
      expect(imgs(el)).toHaveLength(3);
      expect(counter(el)).toBe('1 / 3');
      expect(
        Array.from(el.querySelectorAll('[aria-roledescription="slide"]')).map((s) =>
          s.getAttribute('aria-label'),
        ),
      ).toEqual(['1 of 3', '2 of 3', '3 of 3']);
      button(el, 'Next photo').click();
      fixture.detectChanges();
      expect(imgs(el)[1].getAttribute('src')).toBe('https://h/media/events/gallery/1/p3.webp');
    });

    it('stays in range when the shown photo is the one that fails (the last)', () => {
      const { fixture, el } = render(eventWith([photo(1), photo(2)]));
      button(el, 'Next photo').click();
      fixture.detectChanges();
      imgs(el)[1].dispatchEvent(new window.Event('error'));
      fixture.detectChanges();
      // One photo left: a plain image, not a carousel.
      expect(el.querySelector('[role="region"]')).toBeNull();
      expect(imgs(el)).toHaveLength(1);
      expect(imgs(el)[0].getAttribute('src')).toBe('https://h/media/events/gallery/1/p1.webp');
    });

    it('falls back to the category cover when every photo fails', () => {
      const { fixture, el } = render(eventWith([photo(1), photo(2)]));
      imgs(el)[0].dispatchEvent(new window.Event('error'));
      fixture.detectChanges();
      imgs(el)[0].dispatchEvent(new window.Event('error'));
      fixture.detectChanges();
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('.event-media-cover')).not.toBeNull();
    });

    it('starts again at the first photo (and forgets failures) for another event', () => {
      const { fixture, el } = render(eventWith(four()));
      button(el, 'Next photo').click();
      imgs(el)[0].dispatchEvent(new window.Event('error'));
      fixture.detectChanges();
      fixture.componentRef.setInput('event', eventWith([photo(1), photo(2)], { id: 6 }));
      fixture.detectChanges();
      expect(counter(el)).toBe('1 / 2');
      expect(imgs(el)).toHaveLength(2);
    });

    it('announces the position politely and localizes the labels', async () => {
      const { fixture, el } = render(eventWith(four()));
      expect(el.querySelector('[aria-live="polite"]')?.textContent.trim()).toBe('1 of 4');
      await TestBed.inject(LanguageService).setLang('ru');
      fixture.detectChanges();
      expect(region(el).getAttribute('aria-label')).toBe('Фотографии события');
      expect(button(el, 'Следующее фото')).not.toBeNull();
      expect(el.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')).toBe(
        '1 из 4',
      );
    });
  });

  describe('credit caption', () => {
    const credited = (overrides: Partial<EventImage>) => eventWith([photo(1, overrides), photo(2)]);
    const caption = (el: HTMLElement) => el.querySelector('[data-testid="gallery-caption"]');

    it('links credit and licence to the source in a new tab', () => {
      const { el } = render(
        credited({
          credit: 'Jane Doe / Wikimedia Commons',
          license: 'CC BY 4.0',
          source_url: 'https://commons.wikimedia.org/wiki/File:X.jpg',
        }),
      );
      const a = caption(el)!.querySelector('a')!;
      expect(a.textContent.trim()).toBe('Photo: Jane Doe / Wikimedia Commons · CC BY 4.0');
      expect(a.getAttribute('href')).toBe('https://commons.wikimedia.org/wiki/File:X.jpg');
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    });

    it('is plain text without a source link', () => {
      const { el } = render(credited({ credit: 'Jane Doe', license: 'CC0' }));
      expect(caption(el)!.querySelector('a')).toBeNull();
      expect(caption(el)!.textContent.trim()).toBe('Photo: Jane Doe · CC0');
    });

    it('shows only the credit, or only the licence, when the other is missing', () => {
      expect(caption(render(credited({ credit: 'Jane Doe' })).el)!.textContent.trim()).toBe(
        'Photo: Jane Doe',
      );
      expect(caption(render(credited({ license: 'CC0' })).el)!.textContent.trim()).toBe(
        'Licence: CC0',
      );
    });

    it('is omitted without credit and licence, even with a source URL', () => {
      const { el } = render(credited({ source_url: 'https://example.com/p' }));
      expect(caption(el)).toBeNull();
    });

    it('does not link a source that is not http(s)', () => {
      const { el } = render(credited({ credit: 'X', source_url: 'javascript:alert(1)' }));
      expect(caption(el)!.querySelector('a')).toBeNull();
    });

    it('follows the visible photo', () => {
      const event = eventWith([
        photo(1, { credit: 'First' }),
        photo(2, { credit: 'Second', license: 'CC0' }),
      ]);
      const { fixture, el } = render(event);
      expect(caption(el)!.textContent.trim()).toBe('Photo: First');
      button(el, 'Next photo').click();
      fixture.detectChanges();
      expect(caption(el)!.textContent.trim()).toBe('Photo: Second · CC0');
    });

    it('is shown for a single photo too', () => {
      const { el } = render(eventWith([photo(1, { credit: 'Solo', license: 'CC0' })]));
      expect(caption(el)!.textContent.trim()).toBe('Photo: Solo · CC0');
    });
  });
});
