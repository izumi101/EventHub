import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { EventService, type Favorite } from '../../services/event.service';
import { ToastService } from '../../services/toast.service';
import { LucideAngularModule, Heart, Calendar, MapPin, Ticket } from 'lucide-angular';
import { MoneyPipe } from '../../pipes/money.pipe';
import { TranslocoPipe } from '@jsverse/transloco';
import { LocalDatePipe } from '../../i18n/locale.pipes';
import { LanguageService } from '../../i18n/language.service';

@Component({
  selector: 'app-favorites',
  standalone: true,
  imports: [
    MoneyPipe,
    CommonModule,
    RouterModule,
    LucideAngularModule,
    TranslocoPipe,
    LocalDatePipe,
  ],
  template: `
    <div class="page-root">
      <div class="container max-w-4xl py-8">
        <div class="flex items-center gap-3 mb-7">
          <div
            class="w-9 h-9 rounded-full bg-[color:var(--destructive-50)] flex items-center justify-center"
          >
            <lucide-icon [img]="icons.Heart" class="w-5 h-5 text-ember" aria-hidden="true" />
          </div>
          <div>
            <h1 class="text-2xl font-bold text-foreground">
              {{ 'favorites.favorites' | transloco }}
            </h1>
            <p class="text-sm text-muted-foreground mt-0.5">
              {{ 'favorites.eventsYouSaved' | transloco }}
            </p>
          </div>
        </div>

        @if (loading) {
          <div class="flex justify-center py-20">
            <span class="spinner"></span>
          </div>
        } @else if (favorites.length === 0) {
          <div class="flex flex-col items-center justify-center py-24 text-center">
            <div class="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
              <lucide-icon
                [img]="icons.Heart"
                class="w-7 h-7 text-muted-foreground"
                aria-hidden="true"
              />
            </div>
            <h3 class="text-base font-semibold text-foreground mb-1">
              {{ 'favorites.noFavoritesYet' | transloco }}
            </h3>
            <p class="text-sm text-muted-foreground mb-5 max-w-xs">
              {{ 'favorites.tapOnAnyEvent' | transloco }}
            </p>
            <a routerLink="/" class="btn btn-primary btn-sm">{{
              'favorites.discoverEvents' | transloco
            }}</a>
          </div>
        } @else {
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            @for (fav of favorites; track fav.id) {
              <div class="card overflow-hidden group hover:shadow-md transition-shadow">
                <!-- Image -->
                <div
                  class="relative h-40 bg-muted overflow-hidden cursor-pointer"
                  [routerLink]="['/events', fav.event.id]"
                >
                  @if (fav.event.cover_thumbnail) {
                    <img
                      [src]="fav.event.cover_thumbnail"
                      [alt]="fav.event.title"
                      loading="lazy"
                      decoding="async"
                      class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  } @else {
                    <div
                      class="w-full h-full bg-gradient-to-br from-primary/10 to-secondary flex items-center justify-center"
                    >
                      <lucide-icon
                        [img]="icons.Ticket"
                        class="w-10 h-10 text-primary/20"
                        aria-hidden="true"
                      />
                    </div>
                  }
                  <!-- Unfavorite button -->
                  <button
                    (click)="$event.stopPropagation(); unfavorite(fav)"
                    class="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/45 backdrop-blur-sm flex items-center justify-center shadow-sm hover:bg-black/65 transition-colors"
                  >
                    <lucide-icon
                      [img]="icons.Heart"
                      class="w-4 h-4 text-[color:var(--ember-500)] fill-current"
                      aria-hidden="true"
                    />
                  </button>
                </div>

                <div class="p-4">
                  <h3
                    class="font-semibold text-foreground leading-tight mb-2 cursor-pointer hover:text-primary transition-colors"
                    [routerLink]="['/events', fav.event.id]"
                  >
                    {{ fav.event.title }}
                  </h3>

                  <div class="space-y-1 text-xs text-muted-foreground">
                    <div class="flex items-center gap-1.5">
                      <lucide-icon
                        [img]="icons.Calendar"
                        class="w-3.5 h-3.5 flex-shrink-0"
                        aria-hidden="true"
                      />
                      <span>{{ fav.event.date | localDate: 'EEE, MMM d, y' }}</span>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <lucide-icon
                        [img]="icons.MapPin"
                        class="w-3.5 h-3.5 flex-shrink-0"
                        aria-hidden="true"
                      />
                      <span class="truncate">{{ fav.event.location }}</span>
                    </div>
                  </div>

                  <div class="flex items-center justify-between mt-3 pt-3 border-t border-border">
                    <span class="text-sm font-semibold text-foreground">
                      {{
                        fav.event.is_free
                          ? ('common.free' | transloco)
                          : (fav.event.price | money: fav.event.currency)
                      }}
                    </span>
                    <a [routerLink]="['/events', fav.event.id]" class="btn btn-sm btn-primary">
                      {{ 'favorites.getTickets' | transloco }}
                    </a>
                  </div>
                </div>
              </div>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class FavoritesComponent implements OnInit {
  private i18n = inject(LanguageService);
  private eventService = inject(EventService);
  private toast = inject(ToastService);

  favorites: Favorite[] = [];
  loading = false;
  readonly icons = { Heart, Calendar, MapPin, Ticket };

  ngOnInit(): void {
    this.loading = true;
    this.eventService.getFavorites().subscribe({
      next: (list) => {
        this.favorites = list;
        this.loading = false;
      },
      error: () => {
        this.loading = false;
      },
    });
  }

  unfavorite(fav: Favorite): void {
    this.eventService.toggleFavorite(fav.event.id).subscribe({
      next: () => {
        this.favorites = this.favorites.filter((f) => f.id !== fav.id);
        this.toast.success(this.i18n.t('eventDetail.removedFromFavorites'));
      },
      error: () => this.toast.error(this.i18n.t('favorites.failedToRemove')),
    });
  }
}
