import { Component, computed, input, linkedSignal } from '@angular/core';
import { ChevronLeft, ChevronRight, LucideAngularModule } from 'lucide-angular';
import { TranslocoPipe } from '@jsverse/transloco';
import type { Event } from '../../models/models';
import { categoryCover } from '../home/category-cover';

/** Horizontal distance (px) a pointer must travel to count as a swipe. */
export const SWIPE_THRESHOLD = 40;

interface Slide {
  id: number;
  url: string;
  width: number | null;
  height: number | null;
  alt: string;
  credit: string;
  license: string;
  sourceUrl: string;
}

/**
 * The photos of an event page: one photo is a plain image, several are a
 * carousel (buttons, dots, counter, swipe, ←/→). Without photos, or when every
 * photo fails to load, it shows the event's category cover.
 *
 * Photos come from `event.images`; an event that only has the legacy single
 * `image` shows that one. A photo that fails to load is skipped.
 */
@Component({
  selector: 'app-event-gallery',
  standalone: true,
  imports: [LucideAngularModule, TranslocoPipe],
  template: `
    @let all = slides();
    @if (all.length === 0) {
      <div class="event-media-cover" [style.background]="cover().background" aria-hidden="true">
        <lucide-icon [img]="cover().icon" class="event-media-icon" />
      </div>
    } @else if (all.length === 1) {
      @let one = all[0];
      <img
        class="gallery-single"
        [src]="one.url"
        [alt]="one.alt || event().title"
        [attr.width]="one.width"
        [attr.height]="one.height"
        loading="eager"
        fetchpriority="high"
        decoding="async"
        (error)="markFailed(one.id)"
      />
    } @else {
      <div
        class="gallery"
        role="region"
        tabindex="0"
        aria-roledescription="carousel"
        [attr.aria-label]="'gallery.label' | transloco"
        (keydown)="onKeydown($event)"
        (pointerdown)="onPointerDown($event)"
        (pointerup)="onPointerUp($event)"
        (pointercancel)="onPointerCancel()"
      >
        <div class="gallery-viewport">
          <div class="gallery-track" [style.transform]="'translateX(-' + current() * 100 + '%)'">
            @for (slide of all; track slide.id) {
              <div
                class="gallery-slide"
                role="group"
                aria-roledescription="slide"
                [attr.aria-label]="'gallery.slideOf' | transloco: { n: $index + 1, total: $count }"
                [attr.aria-hidden]="$index === current() ? null : 'true'"
              >
                <img
                  [src]="slide.url"
                  [alt]="slide.alt || event().title"
                  [attr.width]="slide.width"
                  [attr.height]="slide.height"
                  [attr.loading]="$first ? 'eager' : 'lazy'"
                  [attr.fetchpriority]="$first ? 'high' : null"
                  decoding="async"
                  draggable="false"
                  (error)="markFailed(slide.id)"
                />
              </div>
            }
          </div>
        </div>

        <button
          type="button"
          class="gallery-nav gallery-prev focus-ring"
          [attr.aria-label]="'gallery.previous' | transloco"
          (click)="prev()"
        >
          <lucide-icon [img]="icons.ChevronLeft" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="gallery-nav gallery-next focus-ring"
          [attr.aria-label]="'gallery.next' | transloco"
          (click)="next()"
        >
          <lucide-icon [img]="icons.ChevronRight" aria-hidden="true" />
        </button>

        <span class="gallery-counter" aria-hidden="true">{{
          'gallery.counter' | transloco: { n: current() + 1, total: all.length }
        }}</span>
        <span class="sr-only" aria-live="polite">{{
          'gallery.slideOf' | transloco: { n: current() + 1, total: all.length }
        }}</span>

        <div class="gallery-dots" role="group" [attr.aria-label]="'gallery.slideList' | transloco">
          @for (slide of all; track slide.id) {
            <button
              type="button"
              class="gallery-dot focus-ring"
              [attr.aria-label]="'gallery.goToSlide' | transloco: { n: $index + 1 }"
              [attr.aria-current]="$index === current() ? 'true' : null"
              (click)="goTo($index)"
            ></button>
          }
        </div>
      </div>
    }

    @if (caption(); as c) {
      <p class="gallery-caption" data-testid="gallery-caption">
        @let text =
          (c.credit ? 'gallery.photoCredit' : 'gallery.licenseOnly')
            | transloco: { credit: c.credit, license: c.license };
        @let full = c.credit && c.license ? text + ' · ' + c.license : text;
        @if (c.url) {
          <a [href]="c.url" target="_blank" rel="noopener noreferrer nofollow">{{ full }}</a>
        } @else {
          {{ full }}
        }
      </p>
    }
  `,
  styles: [
    `
      :host {
        position: absolute;
        inset: 0;
        display: block;
      }
      img,
      .event-media-cover {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .event-media-cover {
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .gallery {
        position: absolute;
        inset: 0;
        touch-action: pan-y;
        user-select: none;
      }
      .gallery:focus-visible {
        outline: 2px solid var(--ring);
        outline-offset: -3px;
      }
      .gallery-viewport {
        position: absolute;
        inset: 0;
        overflow: hidden;
      }
      .gallery-track {
        display: flex;
        height: 100%;
        transition: transform 320ms cubic-bezier(0.22, 0.61, 0.36, 1);
      }
      .gallery-slide {
        flex: 0 0 100%;
        min-width: 0;
        height: 100%;
      }
      .gallery-nav {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        border: 0;
        border-radius: 9999px;
        background: rgba(20, 16, 13, 0.55);
        color: #fff;
        cursor: pointer;
        transition: background-color 150ms;
      }
      .gallery-nav:hover {
        background: rgba(20, 16, 13, 0.8);
      }
      .gallery-nav lucide-icon {
        width: 22px;
        height: 22px;
      }
      .gallery-prev {
        left: 12px;
      }
      .gallery-next {
        right: 12px;
      }
      .gallery-counter {
        position: absolute;
        top: 12px;
        right: 12px;
        padding: 0.25rem 0.625rem;
        border-radius: 9999px;
        background: rgba(20, 16, 13, 0.6);
        color: #fff;
        font-size: 0.75rem;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .gallery-dots {
        position: absolute;
        right: 12px;
        bottom: 12px;
        display: flex;
        gap: 2px;
        padding: 0 0.25rem;
        border-radius: 9999px;
        background: rgba(20, 16, 13, 0.45);
      }
      .gallery-dot {
        position: relative;
        width: 20px;
        height: 24px;
        padding: 0;
        border: 0;
        background: transparent;
        cursor: pointer;
      }
      .gallery-dot::after {
        content: '';
        position: absolute;
        top: 50%;
        left: 50%;
        width: 8px;
        height: 8px;
        transform: translate(-50%, -50%);
        border-radius: 9999px;
        background: rgba(255, 255, 255, 0.55);
        transition:
          background-color 150ms,
          transform 150ms;
      }
      .gallery-dot[aria-current='true']::after {
        background: #fff;
        transform: translate(-50%, -50%) scale(1.25);
      }
      .gallery-caption {
        position: absolute;
        top: 12px;
        left: 12px;
        max-width: calc(100% - 110px);
        margin: 0;
        padding: 0.25rem 0.625rem;
        border-radius: 9999px;
        background: rgba(20, 16, 13, 0.6);
        color: rgba(255, 255, 255, 0.92);
        font-size: 0.75rem;
        line-height: 1.25rem;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .gallery-caption a {
        color: inherit;
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .gallery-caption a:hover {
        text-decoration-thickness: 2px;
      }
      @media (prefers-reduced-motion: reduce) {
        .gallery-track,
        .gallery-nav,
        .gallery-dot::after {
          transition: none;
        }
      }
    `,
  ],
})
export class EventGalleryComponent {
  readonly event = input.required<Event>();

  readonly icons = { ChevronLeft, ChevronRight };

  /** Photos that failed to load (reset when another event arrives). */
  private readonly failed = linkedSignal<Event, ReadonlySet<number>>({
    source: this.event,
    computation: () => new Set<number>(),
  });
  private readonly index = linkedSignal<Event, number>({
    source: this.event,
    computation: () => 0,
  });

  private pointer: { id: number; x: number; y: number } | null = null;

  readonly slides = computed<Slide[]>(() => {
    const e = this.event();
    const failed = this.failed();
    const photos: Slide[] = e.images.map((img) => ({
      id: img.id,
      url: img.url,
      width: img.width || null,
      height: img.height || null,
      alt: img.alt_text,
      credit: img.credit,
      license: img.license,
      sourceUrl: img.source_url,
    }));
    // Events from before the gallery only have the single legacy cover.
    if (photos.length === 0 && e.image) {
      photos.push({
        id: -1,
        url: e.image,
        width: null,
        height: null,
        alt: '',
        credit: '',
        license: '',
        sourceUrl: '',
      });
    }
    return photos.filter((s) => !failed.has(s.id));
  });

  /** The visible slide; stays in range when a failed photo is dropped. */
  readonly current = computed(() => Math.min(this.index(), Math.max(this.slides().length - 1, 0)));

  readonly cover = computed(() => {
    const e = this.event();
    return categoryCover(e.category.icon, e.category.id);
  });

  readonly caption = computed(() => {
    const slide = this.slides().at(this.current());
    if (!slide || (!slide.credit && !slide.license)) return null;
    // Never render a link that could run script; the API only stores http(s) URLs anyway.
    const url = /^https?:\/\//i.test(slide.sourceUrl) ? slide.sourceUrl : '';
    return { credit: slide.credit, license: slide.license, url };
  });

  markFailed(id: number): void {
    this.failed.update((set) => new Set(set).add(id));
  }

  goTo(i: number): void {
    const count = this.slides().length;
    if (count > 0) this.index.set(((i % count) + count) % count);
  }

  next(): void {
    this.goTo(this.current() + 1);
  }

  prev(): void {
    this.goTo(this.current() - 1);
  }

  onKeydown(e: KeyboardEvent): void {
    if (e.key === 'ArrowRight') this.next();
    else if (e.key === 'ArrowLeft') this.prev();
    else return;
    e.preventDefault();
  }

  onPointerDown(e: PointerEvent): void {
    // Buttons and links in the carousel handle their own clicks.
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as Element | null)?.closest('button, a')) return;
    this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }

  onPointerUp(e: PointerEvent): void {
    const start = this.pointer;
    this.pointer = null;
    if (start?.id !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    // A mostly vertical drag is the page scrolling, not a swipe.
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0) this.next();
    else this.prev();
  }

  onPointerCancel(): void {
    this.pointer = null;
  }
}
