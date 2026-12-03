import { Component, OnInit, inject } from '@angular/core';
import { CommonModule, formatDate, formatPercent } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { EventService, EventAnalytics } from '../../services/event.service';
import { Event as EventModel } from '../../models/models';
import {
  LucideAngularModule,
  TrendingUp,
  Ticket,
  UserCheck,
  Wallet,
  ChartColumn,
  ChartPie,
  Download,
  Users,
} from 'lucide-angular';
import { MoneyPipe } from '../../pipes/money.pipe';
import { TranslocoPipe } from '@jsverse/transloco';
import { LocalDatePipe, LocalNumberPipe, PluralPipe } from '../../i18n/locale.pipes';
import { LanguageService } from '../../i18n/language.service';
import { ToastService } from '../../services/toast.service';
import { ticketTypeLabelKey } from '../../utils/ticket-type-label';
import {
  DashboardSegmentedComponent,
  type SegmentedOption,
} from '../dashboard/dashboard-segmented.component';
import {
  type Attendance,
  type Donut,
  type DonutSlice,
  type TimelineMetric,
  attendance,
  ticketTypeDonut,
  timelineMax,
} from './analytics-charts';

const ATTENDANCE_LABEL = {
  checkedIn: 'analytics.attendanceCheckedIn',
  notArrived: 'analytics.attendanceNotArrived',
  pending: 'analytics.attendancePending',
  free: 'analytics.attendanceFree',
} as const;

@Component({
  selector: 'app-event-analytics',
  standalone: true,
  imports: [
    MoneyPipe,
    CommonModule,
    RouterModule,
    LucideAngularModule,
    TranslocoPipe,
    LocalDatePipe,
    LocalNumberPipe,
    PluralPipe,
    DashboardSegmentedComponent,
  ],
  styles: [
    `
      /* A KPI figure fills its card: 9% of the card width, between 15 and 24 px.
         "4 367 625,00 ₸" (14 glyphs) then fits any card wider than ~130 px. */
      .kpi-value {
        font-size: clamp(0.95rem, 9cqi, 1.5rem);
        line-height: 1.25;
      }
    `,
  ],
  template: `
    <div class="page-root">
      <div class="container max-w-4xl py-8">
        <nav class="flex items-center gap-1.5 text-sm text-muted-foreground mb-6">
          <a routerLink="/organizer/dashboard" class="hover:text-foreground transition-colors">{{
            'nav.dashboard' | transloco
          }}</a>
          <span>/</span>
          @if (eventId) {
            <a
              [routerLink]="['/organizer/events', eventId, 'attendees']"
              class="hover:text-foreground transition-colors truncate max-w-[180px]"
              >{{ event?.title || ('nav.event' | transloco) }}</a
            >
          }
          <span>/</span>
          <span class="text-foreground font-medium">{{ 'nav.analytics' | transloco }}</span>
        </nav>

        <div class="flex flex-wrap items-end justify-between gap-3 mb-6">
          <div class="min-w-0">
            <p class="kicker mb-2">{{ 'analytics.salesAnalytics' | transloco }}</p>
            <h1 class="font-display text-2xl font-semibold text-foreground break-words">
              {{ event?.title }}
            </h1>
          </div>
          @if (data) {
            <!-- The report is the page's numbers as an Excel workbook with live charts. -->
            <button
              type="button"
              class="btn btn-secondary btn-sm flex items-center gap-1.5"
              (click)="exportReport()"
              [disabled]="exporting"
              [attr.aria-busy]="exporting"
              [attr.title]="'analytics.exportHint' | transloco"
              data-testid="export-report"
            >
              <lucide-icon [img]="icons.Download" class="w-4 h-4" aria-hidden="true" />
              {{ (exporting ? 'analytics.exporting' : 'analytics.exportExcel') | transloco }}
            </button>
          }
        </div>

        @if (loading) {
          <div class="flex justify-center py-20"><span class="spinner spinner-lg"></span></div>
        } @else if (data) {
          <!-- KPI cards -->
          <!-- Each card is a size container: its figure scales with the card's width
               (cqi) and never wraps or overflows, whatever the amount and screen. -->
          <div
            class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8 [&>*]:min-w-0 [&>*]:[container-type:inline-size]"
            data-testid="kpis"
          >
            <div class="card p-4">
              <div class="flex items-center gap-2 text-muted-foreground mb-1.5">
                <lucide-icon [img]="icons.Wallet" class="w-4 h-4" />
                <span class="text-xs font-medium uppercase tracking-wide">{{
                  'analytics.netRevenue' | transloco
                }}</span>
              </div>
              <p class="num kpi-value font-bold text-foreground whitespace-nowrap">
                {{ data.kpis.net_revenue | money: data.currency }}
              </p>
              @if (data.kpis.refunded > 0) {
                <p class="text-xs text-muted-foreground mt-0.5">
                  {{
                    'analytics.refundedRefunded'
                      | transloco: { refunded: (data.kpis.refunded | money: data.currency) }
                  }}
                </p>
              }
            </div>
            <div class="card p-4">
              <div class="flex items-center gap-2 text-muted-foreground mb-1.5">
                <lucide-icon [img]="icons.Ticket" class="w-4 h-4" />
                <span class="text-xs font-medium uppercase tracking-wide">{{
                  'analytics.ticketsSold' | transloco
                }}</span>
              </div>
              <p class="num kpi-value font-bold text-foreground whitespace-nowrap">
                {{ data.kpis.tickets_sold }}
              </p>
              <p class="text-xs text-muted-foreground mt-0.5">
                {{
                  'analytics.soldthroughpctOfCapacityCapacity'
                    | transloco
                      : { soldThroughPct: data.kpis.sold_through_pct, capacity: data.kpis.capacity }
                }}
              </p>
            </div>
            <div class="card p-4">
              <div class="flex items-center gap-2 text-muted-foreground mb-1.5">
                <lucide-icon [img]="icons.UserCheck" class="w-4 h-4" />
                <span class="text-xs font-medium uppercase tracking-wide">{{
                  'analytics.checkedIn' | transloco
                }}</span>
              </div>
              <p class="num kpi-value font-bold text-foreground whitespace-nowrap">
                {{ data.kpis.checked_in }}
              </p>
              <p class="text-xs text-muted-foreground mt-0.5">
                {{
                  'analytics.checkinratepctOfSold'
                    | transloco: { checkinRatePct: data.kpis.checkin_rate_pct }
                }}
              </p>
            </div>
            <div class="card p-4">
              <div class="flex items-center gap-2 text-muted-foreground mb-1.5">
                <lucide-icon [img]="icons.TrendingUp" class="w-4 h-4" />
                <span class="text-xs font-medium uppercase tracking-wide">{{
                  'analytics.avgOrder' | transloco
                }}</span>
              </div>
              <p class="num kpi-value font-bold text-foreground whitespace-nowrap">
                {{ data.kpis.avg_order_value | money: data.currency }}
              </p>
              <p class="text-xs text-muted-foreground mt-0.5">
                {{
                  'analytics.paidordersPaidPendingPending'
                    | transloco: { paidOrders: data.kpis.paid_orders, pending: data.kpis.pending }
                }}
              </p>
            </div>
          </div>

          <!-- 30-day timeline: tickets or revenue per day -->
          <section class="card p-5 mb-8" aria-labelledby="analytics-timeline-title">
            <header class="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2
                id="analytics-timeline-title"
                class="text-sm font-semibold text-foreground flex items-center gap-2"
              >
                <lucide-icon
                  [img]="icons.ChartColumn"
                  class="w-4 h-4 text-muted-foreground"
                  aria-hidden="true"
                />
                {{
                  (metric === 'tickets'
                    ? 'analytics.registrationsLastDays'
                    : 'analytics.revenueLastDays'
                  ) | transloco
                }}
              </h2>
              @if (hasTimeline) {
                <app-dashboard-segmented
                  [options]="metricOptions"
                  [value]="metric"
                  [label]="'analytics.metricLabel' | transloco"
                  (valueChange)="chooseMetric($event)"
                  data-testid="timeline-metric"
                />
              }
            </header>
            @if (!hasTimeline) {
              <p class="text-sm text-muted-foreground py-6 text-center">
                {{ 'analytics.noRegistrationsInThe' | transloco }}
              </p>
            } @else {
              <!-- Columns stretch to the chart height, so a bar's % height has a base. -->
              <div
                class="flex items-stretch gap-[3px] h-32"
                role="img"
                [attr.aria-label]="timelineSummary"
                data-testid="timeline-chart"
              >
                @for (day of data.timeline; track day.date) {
                  <div class="flex-1 flex flex-col justify-end group relative">
                    <div
                      class="rounded-t opacity-80 group-hover:opacity-100 transition-opacity"
                      [class.bg-ember]="metric === 'tickets'"
                      [class.bg-pine]="metric === 'revenue'"
                      [class.min-h-[2px]]="value(day) > 0"
                      [style.height.%]="(value(day) / maxValue) * 100"
                      data-testid="timeline-bar"
                    ></div>
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block bg-foreground text-background text-[10px] font-medium rounded px-1.5 py-0.5 whitespace-nowrap z-10"
                      aria-hidden="true"
                    >
                      {{ day.date | localDate: 'MMM d' }}: {{ day.tickets }} ·
                      {{ day.revenue | money: data.currency }}
                    </div>
                  </div>
                }
              </div>
              <div class="flex justify-between text-[10px] text-muted-foreground mt-1.5">
                <span>{{ data.timeline[0].date | localDate: 'MMM d' }}</span>
                <span>{{ data.timeline[data.timeline.length - 1].date | localDate: 'MMM d' }}</span>
              </div>

              <div class="mt-3">
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  [attr.aria-expanded]="showTable"
                  aria-controls="analytics-timeline-table"
                  (click)="showTable = !showTable"
                  data-testid="timeline-table-toggle"
                >
                  {{ (showTable ? 'analytics.hideTable' : 'analytics.showTable') | transloco }}
                </button>
                @if (showTable) {
                  <div
                    id="analytics-timeline-table"
                    class="mt-2 max-h-72 overflow-auto rounded-md border border-border"
                    tabindex="0"
                    role="region"
                    [attr.aria-label]="'analytics.tableLabel' | transloco"
                    data-testid="timeline-table"
                  >
                    <table class="w-full text-xs">
                      <caption class="sr-only">
                        {{
                          'analytics.tableLabel' | transloco
                        }}
                      </caption>
                      <thead class="bg-muted text-muted-foreground sticky top-0">
                        <tr>
                          <th scope="col" class="text-left font-medium px-3 py-2">
                            {{ 'analytics.colDate' | transloco }}
                          </th>
                          <th scope="col" class="text-right font-medium px-3 py-2">
                            {{ 'analytics.colTickets' | transloco }}
                          </th>
                          <th scope="col" class="text-right font-medium px-3 py-2">
                            {{ 'analytics.colRevenue' | transloco: { currency: data.currency } }}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (day of data.timeline; track day.date) {
                          <tr class="border-t border-border/60" data-testid="timeline-table-row">
                            <th
                              scope="row"
                              class="text-left font-normal px-3 py-1.5 whitespace-nowrap"
                            >
                              {{ day.date | localDate: 'EEE, MMM d' }}
                            </th>
                            <td class="text-right num px-3 py-1.5">
                              {{ day.tickets | localNumber }}
                            </td>
                            <td class="text-right num px-3 py-1.5 whitespace-nowrap">
                              {{ day.revenue | money: data.currency }}
                            </td>
                          </tr>
                        }
                      </tbody>
                      <tfoot class="border-t border-border font-semibold">
                        <tr>
                          <th scope="row" class="text-left px-3 py-2">
                            {{ 'analytics.totalRow' | transloco }}
                          </th>
                          <td class="text-right num px-3 py-2">
                            {{ timelineTickets | localNumber }}
                          </td>
                          <td class="text-right num px-3 py-2 whitespace-nowrap">
                            {{ timelineRevenue | money: data.currency }}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                }
              </div>
            }
          </section>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
            <!-- Ticket mix: each tier's share of the revenue (or of the tickets) -->
            <section class="card p-5 min-w-0" aria-labelledby="analytics-mix-title">
              <h2
                id="analytics-mix-title"
                class="text-sm font-semibold text-foreground mb-3 flex items-center gap-2"
              >
                <lucide-icon
                  [img]="icons.ChartPie"
                  class="w-4 h-4 text-muted-foreground"
                  aria-hidden="true"
                />
                {{
                  (donut?.metric === 'tickets'
                    ? 'analytics.mixByTickets'
                    : 'analytics.mixByRevenue'
                  ) | transloco
                }}
              </h2>
              @if (donut; as d) {
                <div class="flex flex-col sm:flex-row items-center gap-5" data-testid="ticket-mix">
                  <!-- The legend beside it carries every figure as text. -->
                  <!-- A gap between slices; none for a single full ring (it is drawn as two
                       halves, and a stroke would show their seam). -->
                  <svg
                    viewBox="-64 -64 128 128"
                    class="w-36 h-36 flex-shrink-0"
                    aria-hidden="true"
                    data-testid="ticket-mix-chart"
                  >
                    @for (s of d.slices; track $index) {
                      <path
                        [attr.d]="s.path"
                        [style.fill]="s.color"
                        class="stroke-card"
                        [attr.stroke-width]="$count > 1 ? 1.5 : 0"
                        data-testid="ticket-mix-slice"
                      />
                    }
                    <text
                      x="0"
                      y="-2"
                      text-anchor="middle"
                      font-size="9"
                      class="fill-muted-foreground"
                    >
                      {{ 'analytics.mixTotal' | transloco }}
                    </text>
                    <text
                      x="0"
                      y="12"
                      text-anchor="middle"
                      font-size="12"
                      font-weight="700"
                      class="fill-foreground"
                    >
                      @if (d.metric === 'revenue') {
                        {{ d.total | money: data.currency : 'short' }}
                      } @else {
                        {{ d.total | localNumber }}
                      }
                    </text>
                  </svg>
                  <ul class="w-full min-w-0 space-y-1.5 text-sm" data-testid="ticket-mix-legend">
                    @for (s of d.slices; track $index) {
                      <li class="flex items-center gap-2 min-w-0" data-testid="ticket-mix-item">
                        <span
                          class="w-2.5 h-2.5 rounded-sm flex-shrink-0"
                          [style.background]="s.color"
                          aria-hidden="true"
                        ></span>
                        <span class="flex-1 min-w-0 truncate text-foreground">{{
                          sliceLabel(s)
                        }}</span>
                        <span class="num text-muted-foreground whitespace-nowrap">{{
                          percent(s.share)
                        }}</span>
                        <span class="num font-semibold text-foreground whitespace-nowrap">
                          @if (d.metric === 'revenue') {
                            {{ s.value | money: data.currency }}
                          } @else {
                            {{ s.value | localNumber }}
                          }
                        </span>
                      </li>
                    }
                  </ul>
                </div>
              } @else {
                <p class="text-sm text-muted-foreground py-4 text-center">
                  {{ 'analytics.noSalesYet' | transloco }}
                </p>
              }
            </section>

            <!-- Attendance: where the capacity went -->
            <section class="card p-5 min-w-0" aria-labelledby="analytics-attendance-title">
              <h2
                id="analytics-attendance-title"
                class="text-sm font-semibold text-foreground mb-3 flex items-center gap-2"
              >
                <lucide-icon
                  [img]="icons.Users"
                  class="w-4 h-4 text-muted-foreground"
                  aria-hidden="true"
                />
                {{ 'analytics.attendanceTitle' | transloco }}
              </h2>
              @if (seats; as a) {
                <div
                  class="flex h-4 w-full overflow-hidden rounded-full bg-muted"
                  aria-hidden="true"
                  data-testid="attendance-bar"
                >
                  @for (seg of a.segments; track seg.key) {
                    @if (seg.value > 0) {
                      <div
                        class="h-full"
                        [style.width.%]="seg.percent"
                        [style.background]="seg.color"
                        [attr.data-key]="seg.key"
                        data-testid="attendance-segment"
                      ></div>
                    }
                  }
                </div>
                <dl class="grid grid-cols-2 gap-x-4 gap-y-2 mt-4 text-sm">
                  @for (seg of a.segments; track seg.key) {
                    <div class="flex items-center gap-2 min-w-0" data-testid="attendance-item">
                      <span
                        class="w-2.5 h-2.5 rounded-sm flex-shrink-0"
                        [style.background]="seg.color"
                        aria-hidden="true"
                      ></span>
                      <dt class="flex-1 min-w-0 truncate text-muted-foreground">
                        {{ attendanceLabel[seg.key] | transloco }}
                      </dt>
                      <dd class="num font-semibold text-foreground">
                        {{ seg.value | localNumber }}
                      </dd>
                    </div>
                  }
                </dl>
                <p class="text-xs text-muted-foreground mt-3" data-testid="attendance-capacity">
                  @if (a.capacity > 0) {
                    {{ 'analytics.attendanceCapacity' | transloco: { capacity: a.capacity } }}
                  } @else {
                    {{ 'analytics.attendanceNoCapacity' | transloco }}
                  }
                </p>
                @if (a.overbooked) {
                  <p class="note note-warning mt-3 text-xs" role="status">
                    {{ 'analytics.attendanceOverbooked' | transloco }}
                  </p>
                }
              } @else {
                <p class="text-sm text-muted-foreground py-4 text-center">
                  {{ 'analytics.noSalesYet' | transloco }}
                </p>
              }
            </section>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <!-- By ticket type -->
            <div class="card p-5">
              <h2 class="text-sm font-semibold text-foreground mb-3">
                {{ 'analytics.salesByTicketType' | transloco }}
              </h2>
              @if (data.by_ticket_type.length === 0) {
                <p class="text-sm text-muted-foreground py-4 text-center">
                  {{ 'analytics.noSalesYet' | transloco }}
                </p>
              } @else {
                <div class="space-y-2">
                  @for (t of data.by_ticket_type; track $index) {
                    <div
                      class="flex items-start justify-between gap-3 text-sm py-1.5 border-b border-border/60 last:border-0"
                      data-testid="ticket-type-row"
                    >
                      <div class="min-w-0">
                        <span class="text-foreground font-medium break-words">
                          @if (labelKey(t); as key) {
                            {{ key | transloco }}
                          } @else {
                            {{ t.name }}
                          }
                        </span>
                        <p class="text-xs text-muted-foreground" data-testid="ticket-type-stock">
                          @if (t.quantity === null || t.remaining === null) {
                            {{ 'analytics.unlimited' | transloco }}
                          } @else {
                            {{
                              'analytics.leftOfQuantity'
                                | tPlural: t.remaining : { quantity: t.quantity }
                            }}
                          }
                        </p>
                      </div>
                      <span class="text-muted-foreground text-right flex-shrink-0"
                        >{{ t.count }} ·
                        <span class="num font-semibold text-foreground whitespace-nowrap">{{
                          t.revenue | money: data.currency
                        }}</span></span
                      >
                    </div>
                  }
                </div>
              }
            </div>

            <!-- By promoter -->
            <div class="card p-5">
              <h2 class="text-sm font-semibold text-foreground mb-3">
                {{ 'analytics.salesByPromoter' | transloco }}
              </h2>
              @if (data.by_affiliate.length === 0) {
                <p class="text-sm text-muted-foreground py-4 text-center">
                  {{ 'analytics.noAffiliateAttributedSales' | transloco }}
                </p>
              } @else {
                <div class="space-y-2">
                  @for (a of data.by_affiliate; track a.name) {
                    <div
                      class="flex items-center justify-between text-sm py-1.5 border-b border-border/60 last:border-0"
                    >
                      <span class="text-foreground font-medium">{{ a.name }}</span>
                      <span class="text-muted-foreground"
                        >{{ a.count }} ·
                        <span class="num font-semibold text-foreground">{{
                          a.revenue | money: data.currency
                        }}</span></span
                      >
                    </div>
                  }
                </div>
              }
            </div>
          </div>
        } @else {
          <p class="text-sm text-muted-foreground text-center py-16">
            {{ 'analytics.couldNotLoadAnalytics' | transloco }}
          </p>
        }
      </div>
    </div>
  `,
})
export class EventAnalyticsComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private eventService = inject(EventService);
  private language = inject(LanguageService);
  private toast = inject(ToastService);
  /** Formats the chart's spoken summary like every amount on the page. */
  private money = new MoneyPipe();

  eventId = 0;
  event: EventModel | null = null;
  data: EventAnalytics | null = null;
  loading = false;
  exporting = false;
  metric: TimelineMetric = 'tickets';
  showTable = false;

  /** Derived once per load (not per change detection): the charts' models. */
  donut: Donut | null = null;
  seats: Attendance | null = null;
  timelineTickets = 0;
  timelineRevenue = 0;

  readonly icons = {
    TrendingUp,
    Ticket,
    UserCheck,
    Wallet,
    ChartColumn,
    ChartPie,
    Download,
    Users,
  };
  readonly labelKey = ticketTypeLabelKey;
  readonly attendanceLabel = ATTENDANCE_LABEL;

  get metricOptions(): SegmentedOption[] {
    return [
      { value: 'tickets', label: this.language.t('analytics.metricTickets') },
      { value: 'revenue', label: this.language.t('analytics.metricRevenue') },
    ];
  }

  /** Anything to draw: a sale or a ticket on some day of the window. */
  get hasTimeline(): boolean {
    return this.timelineTickets > 0 || this.timelineRevenue > 0;
  }

  get maxValue(): number {
    // Never 0, so an all-zero metric draws flat bars rather than NaN heights.
    return this.data ? timelineMax(this.data.timeline, this.metric) || 1 : 1;
  }

  get timelineSummary(): string {
    if (!this.data) return '';
    const days = this.data.timeline;
    const locale = this.language.locale();
    return this.language.t('analytics.timelineSummary', {
      tickets: this.timelineTickets,
      revenue: this.money.transform(this.timelineRevenue, this.data.currency),
      from: formatDate(days[0].date, 'MMM d', locale),
      to: formatDate(days[days.length - 1].date, 'MMM d', locale),
    });
  }

  value(day: EventAnalytics['timeline'][number]): number {
    return Math.max(this.metric === 'tickets' ? day.tickets : day.revenue, 0);
  }

  chooseMetric(value: string): void {
    if (value === 'tickets' || value === 'revenue') this.metric = value;
  }

  sliceLabel(slice: DonutSlice): string {
    if (!slice.row) return this.language.plural('analytics.otherTiers', slice.tiers);
    const key = this.labelKey(slice.row);
    return key ? this.language.t(key) : slice.row.name;
  }

  percent(share: number): string {
    return formatPercent(share, this.language.locale(), '1.0-1');
  }

  ngOnInit(): void {
    this.eventId = Number(this.route.snapshot.paramMap.get('id'));
    this.loading = true;
    this.eventService.getEvent(this.eventId).subscribe({
      next: (ev) => {
        this.event = ev;
      },
      error: () => {
        // Only the page title needs the event; the analytics call reports its own errors.
      },
    });
    this.eventService.getEventAnalytics(this.eventId).subscribe({
      next: (d) => {
        this.setData(d);
        this.loading = false;
      },
      error: () => {
        this.loading = false;
      },
    });
  }

  private setData(d: EventAnalytics): void {
    this.data = d;
    this.donut = ticketTypeDonut(d.by_ticket_type);
    this.seats = attendance(d.kpis);
    this.timelineTickets = d.timeline.reduce((sum, day) => sum + day.tickets, 0);
    this.timelineRevenue = d.timeline.reduce((sum, day) => sum + day.revenue, 0);
  }

  /** Downloads the analytics as an Excel workbook, labelled in the UI language. */
  exportReport(): void {
    if (!this.eventId || this.exporting) return;
    this.exporting = true;
    this.eventService.exportAnalyticsReport(this.eventId, this.language.lang()).subscribe({
      next: (blob) => {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = analyticsFileName(this.event?.title);
        a.click();
        window.URL.revokeObjectURL(url);
        this.exporting = false;
      },
      error: () => {
        this.exporting = false;
        this.toast.error(this.language.t('analytics.exportFailed'));
      },
    });
  }
}

/** `<title>-analytics.xlsx`, the title reduced to letters, digits and dashes (as the server names it). */
export function analyticsFileName(title: string | null | undefined): string {
  const safe = Array.from(title ?? '')
    .map((c) => (/[\p{L}\p{N}]/u.test(c) ? c : '-'))
    .join('')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
  return `${safe || 'event'}-analytics.xlsx`;
}
