import { Component, Input, computed, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Event } from '../../models/models';
import { PluralPipe } from '../../i18n/locale.pipes';
import { EventGalleryComponent } from '../event-gallery/event-gallery.component';

/** Event photos (or the category cover) with the spots-left pill. */
@Component({
  selector: 'app-event-media',
  standalone: true,
  imports: [TranslocoPipe, PluralPipe, EventGalleryComponent],
  template: `
    <figure class="event-media">
      <app-event-gallery [event]="event" />
      @if (event.max_participants > 0) {
        <figcaption class="event-media-pill" [class.event-media-pill-out]="soldOut()">
          @if (soldOut()) {
            {{ 'event.soldOut' | transloco }}
          } @else {
            {{ 'event.spotsLeft' | tPlural: event.available_spots }}
          }
        </figcaption>
      }
    </figure>
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
    `,
  ],
})
export class EventMediaComponent {
  private readonly eventSig = signal<Event | null>(null);
  private current!: Event;
  @Input({ required: true })
  set event(value: Event) {
    this.current = value;
    this.eventSig.set(value);
  }
  get event(): Event {
    return this.current;
  }

  readonly soldOut = computed(() => this.eventSig()?.available_spots === 0);
}
