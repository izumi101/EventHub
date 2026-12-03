import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { LanguageService } from '../../i18n/language.service';
import { I18nTestingModule } from '../../i18n/testing';
import type { EventAnalytics } from '../../services/event.service';
import { eventAnalytics } from '../dashboard/dashboard.testing';
import { ToastService } from '../../services/toast.service';
import { EventAnalyticsComponent, analyticsFileName } from './event-analytics.component';

async function setup(analytics: EventAnalytics = eventAnalytics()) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [I18nTestingModule],
    providers: [
      provideRouter([
        { path: 'organizer/events/:id/analytics', component: EventAnalyticsComponent },
      ]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/organizer/events/5/analytics', EventAnalyticsComponent);
  http.expectOne((r) => r.url.endsWith('/events/5/')).flush({ id: 5, title: 'Gala night' });
  http.expectOne((r) => r.url.endsWith('/events/5/analytics/')).flush(analytics);
  harness.detectChanges();
  const el = harness.routeNativeElement!;
  const rows = () =>
    Array.from(el.querySelectorAll<HTMLElement>('[data-testid="ticket-type-row"]')).map((row) => ({
      name: row.querySelector('span')!.textContent.replace(/\s+/g, ' ').trim(),
      stock: row
        .querySelector('[data-testid="ticket-type-stock"]')!
        .textContent.replace(/\s+/g, ' ')
        .trim(),
      figures: row.querySelector(':scope > span')!.textContent.replace(/\s+/g, ' ').trim(),
    }));
  return { el, rows, harness, http };
}

describe('EventAnalyticsComponent: sales by ticket type', () => {
  it('shows what is left of each tier, and unlimited for a tier without a cap', async () => {
    const { rows } = await setup();
    const [standard, general] = rows();
    expect(standard.name).toBe('Standard');
    expect(standard.stock).toBe('4 left of 10');
    expect(standard.figures).toMatch(/^6 · KZT\s*60,000\.00$/);
    expect(general.name).toBe('General');
    expect(general.stock).toBe('Unlimited');
    expect(general.figures).toMatch(/^3 · KZT\s*30,000\.00$/);
  });

  it('shows a sold-out tier as 0 left of its quantity', async () => {
    const { rows } = await setup(
      eventAnalytics({
        by_ticket_type: [{ name: 'VIP', count: 5, revenue: 100000, quantity: 5, remaining: 0 }],
      }),
    );
    expect(rows()[0].stock).toBe('0 left of 5');
  });

  it('names group bookings with their own label, which is unlimited', async () => {
    const { rows } = await setup(
      eventAnalytics({
        by_ticket_type: [
          { name: 'Group booking', count: 8, revenue: 80000, quantity: null, remaining: null },
        ],
      }),
    );
    expect(rows()[0].name).toBe('Group booking');
    expect(rows()[0].stock).toBe('Unlimited');
  });

  it('lists tiers that share a name as separate rows', async () => {
    const { rows } = await setup(
      eventAnalytics({
        by_ticket_type: [
          { name: 'Early', count: 1, revenue: 10, quantity: 5, remaining: 4 },
          { name: 'Early', count: 2, revenue: 20, quantity: 5, remaining: 3 },
        ],
      }),
    );
    expect(rows().map((r) => r.stock)).toEqual(['4 left of 5', '3 left of 5']);
  });

  it('keeps a long amount inside its row', async () => {
    const { el } = await setup(
      eventAnalytics({
        by_ticket_type: [
          {
            name: 'A very long ticket type name that keeps going and going',
            count: 12000,
            revenue: 4367625000.5,
            quantity: null,
            remaining: null,
          },
        ],
      }),
    );
    const row = el.querySelector('[data-testid="ticket-type-row"]')!;
    expect(row.querySelector('.whitespace-nowrap')!.textContent).toMatch(/4,367,625,000\.50/);
    expect(row.querySelector('.min-w-0')).not.toBeNull();
    expect(row.querySelector('.break-words')).not.toBeNull();
  });

  it('speaks the plural of the language', async () => {
    const { rows, harness } = await setup(
      eventAnalytics({
        by_ticket_type: [
          { name: 'A', count: 1, revenue: 1, quantity: 10, remaining: 1 },
          { name: 'B', count: 1, revenue: 1, quantity: 10, remaining: 3 },
          { name: 'C', count: 1, revenue: 1, quantity: null, remaining: null },
        ],
      }),
    );
    await TestBed.inject(LanguageService).setLang('ru');
    harness.detectChanges();
    expect(rows().map((r) => r.stock)).toEqual([
      'Остался 1 из 10',
      'Осталось 3 из 10',
      'Без ограничений',
    ]);
  });

  it('still says "No sales yet" for an event without sales', async () => {
    const { el } = await setup(eventAnalytics({ by_ticket_type: [] }));
    expect(el.textContent).toContain('No sales yet.');
  });
});

const timeline = (values: [number, number][]) =>
  values.map(([tickets, revenue], i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    tickets,
    revenue,
  }));

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** A legend item's cells, one space apart (the markup puts none between them). */
const cells = (el: Element | null) =>
  Array.from(el?.children ?? [])
    .map(text)
    .filter(Boolean)
    .join(' ');

describe('EventAnalyticsComponent: daily chart', () => {
  const sales = () =>
    eventAnalytics({
      timeline: timeline([
        [2, 1000],
        [0, 0],
        [1, 4000],
      ]),
    });
  const heights = (el: HTMLElement) =>
    Array.from(el.querySelectorAll<HTMLElement>('[data-testid="timeline-bar"]')).map(
      (bar) => bar.style.height,
    );

  it('draws tickets per day by default, revenue on request', async () => {
    const { el, harness } = await setup(sales());
    expect(heights(el)).toEqual(['100%', '0%', '50%']);
    el.querySelector<HTMLButtonElement>(
      '[data-testid="timeline-metric"] [data-value="revenue"]',
    )!.click();
    harness.detectChanges();
    expect(heights(el)).toEqual(['25%', '0%', '100%']);
    expect(el.textContent).toContain('Revenue — last 30 days');
  });

  it('names the chart with a summary for screen readers', async () => {
    const { el } = await setup(sales());
    const chart = el.querySelector('[data-testid="timeline-chart"]')!;
    expect(chart.getAttribute('role')).toBe('img');
    expect(chart.getAttribute('aria-label')).toMatch(
      /^3 tickets and KZT\s*5,000\.00 from Nov 1 to Nov 3$/,
    );
  });

  it('offers the same numbers as a table with totals', async () => {
    const { el, harness } = await setup(sales());
    const toggle = el.querySelector<HTMLButtonElement>('[data-testid="timeline-table-toggle"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    harness.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const rows = el.querySelectorAll('[data-testid="timeline-table-row"]');
    expect(rows).toHaveLength(3);
    expect(text(rows[2])).toMatch(/1 KZT\s*4,000\.00$/);
    expect(text(el.querySelector('[data-testid="timeline-table"] tfoot'))).toMatch(
      /^Total 3 KZT\s*5,000\.00$/,
    );
  });

  it('says so when nothing sold in the window', async () => {
    const { el } = await setup(eventAnalytics({ timeline: timeline([[0, 0]]) }));
    expect(el.querySelector('[data-testid="timeline-chart"]')).toBeNull();
    expect(el.querySelector('[data-testid="timeline-metric"]')).toBeNull();
    expect(el.textContent).toContain('No registrations in the last 30 days.');
  });
});

describe('EventAnalyticsComponent: ticket mix and attendance', () => {
  it('shows each tier’s share of the revenue', async () => {
    const { el } = await setup();
    expect(el.textContent).toContain('Revenue share by ticket type');
    expect(el.querySelectorAll('[data-testid="ticket-mix-slice"]')).toHaveLength(2);
    // Slices are parted by a thin gap.
    expect(el.querySelector('[data-testid="ticket-mix-slice"]')!.getAttribute('stroke-width')).toBe(
      '1.5',
    );
    const items = Array.from(el.querySelectorAll('[data-testid="ticket-mix-item"]')).map(cells);
    expect(items[0]).toMatch(/^Standard 66\.7% KZT\s*60,000\.00$/);
    expect(items[1]).toMatch(/^General 33\.3% KZT\s*30,000\.00$/);
  });

  it('shares tickets for a free event', async () => {
    const { el } = await setup(
      eventAnalytics({
        by_ticket_type: [{ name: 'Free', count: 4, revenue: 0, quantity: null, remaining: null }],
      }),
    );
    expect(el.textContent).toContain('Ticket share by type');
    // A single full ring has no gap: a stroke would show the seam of its two halves.
    expect(el.querySelector('[data-testid="ticket-mix-slice"]')!.getAttribute('stroke-width')).toBe(
      '0',
    );
    expect(cells(el.querySelector('[data-testid="ticket-mix-item"]'))).toBe('Free 100% 4');
  });

  it('splits the capacity into checked in, not arrived, pending and free', async () => {
    const { el } = await setup(
      eventAnalytics({
        kpis: {
          ...eventAnalytics().kpis,
          capacity: 20,
          tickets_sold: 10,
          checked_in: 4,
          pending: 2,
        },
      }),
    );
    const widths: Record<string, string> = {};
    el.querySelectorAll<HTMLElement>('[data-testid="attendance-segment"]').forEach((s) => {
      widths[s.dataset['key'] ?? ''] = s.style.width;
    });
    expect(widths).toEqual({ checkedIn: '20%', notArrived: '30%', pending: '10%', free: '40%' });
    expect(Array.from(el.querySelectorAll('[data-testid="attendance-item"]')).map(cells)).toEqual([
      'Checked in 4',
      'Sold, not arrived 6',
      'Awaiting payment 2',
      'Free places 8',
    ]);
    expect(text(el.querySelector('[data-testid="attendance-capacity"]'))).toBe(
      'Capacity: 20 places',
    );
  });

  it('warns when more is sold than the event holds', async () => {
    const { el } = await setup(
      eventAnalytics({
        kpis: { ...eventAnalytics().kpis, capacity: 5, tickets_sold: 6, checked_in: 0, pending: 0 },
      }),
    );
    expect(el.textContent).toContain('More tickets are sold or held than the event has places.');
  });
});

describe('EventAnalyticsComponent: Excel report', () => {
  afterEach(() => vi.restoreAllMocks());

  function stubDownload() {
    const names: string[] = [];
    vi.spyOn(window.URL, 'createObjectURL').mockReturnValue('blob:report');
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    return names;
  }

  it('downloads the report in the UI language', async () => {
    const names = stubDownload();
    const { el, harness, http } = await setup();
    await TestBed.inject(LanguageService).setLang('ru');
    harness.detectChanges();
    const button = el.querySelector<HTMLButtonElement>('[data-testid="export-report"]')!;
    button.click();
    harness.detectChanges();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    const req = http.expectOne((r) => r.url.endsWith('/events/5/analytics/export/'));
    expect(req.request.params.get('lang')).toBe('ru');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['xlsx']));
    harness.detectChanges();
    expect(names).toEqual(['Gala-night-analytics.xlsx']);
    expect(button.disabled).toBe(false);
  });

  it('tells the user when the export fails', async () => {
    stubDownload();
    const { el, harness, http } = await setup();
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    el.querySelector<HTMLButtonElement>('[data-testid="export-report"]')!.click();
    http
      .expectOne((r) => r.url.endsWith('/analytics/export/'))
      .flush(new Blob(), { status: 500, statusText: 'Server Error' });
    harness.detectChanges();
    expect(error).toHaveBeenCalledWith('Could not export the report.');
    expect(el.querySelector<HTMLButtonElement>('[data-testid="export-report"]')!.disabled).toBe(
      false,
    );
  });
});

describe('analyticsFileName', () => {
  it('names the file as the server does', () => {
    expect(analyticsFileName('Jazz Night')).toBe('Jazz-Night-analytics.xlsx');
    expect(analyticsFileName('Концерт 2026!')).toBe('Концерт-2026-analytics.xlsx');
    expect(analyticsFileName('***')).toBe('event-analytics.xlsx');
    expect(analyticsFileName(null)).toBe('event-analytics.xlsx');
  });
});
