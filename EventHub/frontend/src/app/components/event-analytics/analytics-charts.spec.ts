import { eventAnalytics } from '../dashboard/dashboard.testing';
import {
  MAX_SLICES,
  OTHER_COLOR,
  SERIES_COLORS,
  attendance,
  ringSegment,
  ticketTypeDonut,
  timelineMax,
} from './analytics-charts';

const tier = (name: string, count: number, revenue: number) => ({
  name,
  count,
  revenue,
  quantity: null,
  remaining: null,
});

describe('ticketTypeDonut', () => {
  it('shares the revenue between the tiers, largest first', () => {
    const donut = ticketTypeDonut([tier('B', 1, 25), tier('A', 3, 75)])!;
    expect(donut.metric).toBe('revenue');
    expect(donut.total).toBe(100);
    expect(donut.slices.map((s) => [s.row?.name, s.share, s.color])).toEqual([
      ['A', 0.75, SERIES_COLORS[0]],
      ['B', 0.25, SERIES_COLORS[1]],
    ]);
    expect(donut.slices.every((s) => s.path.startsWith('M '))).toBe(true);
  });

  it('shares the tickets when the event took no money', () => {
    const donut = ticketTypeDonut([tier('Free A', 2, 0), tier('Free B', 6, 0)])!;
    expect(donut.metric).toBe('tickets');
    expect(donut.total).toBe(8);
    expect(donut.slices.map((s) => s.share)).toEqual([0.75, 0.25]);
  });

  it('folds the smaller tiers into one "Other" slice', () => {
    const rows = [10, 9, 8, 7, 6, 5, 4].map((v, i) => tier(`T${i}`, 1, v));
    const donut = ticketTypeDonut(rows)!;
    expect(donut.slices).toHaveLength(MAX_SLICES);
    const other = donut.slices[MAX_SLICES - 1];
    expect(other.row).toBeNull();
    expect(other.tiers).toBe(3);
    expect(other.value).toBe(6 + 5 + 4);
    expect(other.color).toBe(OTHER_COLOR);
    expect(donut.slices.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
  });

  it('keeps exactly MAX_SLICES tiers without an "Other" slice', () => {
    const rows = Array.from({ length: MAX_SLICES }, (_, i) => tier(`T${i}`, 1, 10));
    expect(ticketTypeDonut(rows)!.slices.every((s) => s.row !== null)).toBe(true);
  });

  it('is null without sales', () => {
    expect(ticketTypeDonut([])).toBeNull();
    expect(ticketTypeDonut([tier('Empty', 0, 0)])).toBeNull();
  });

  it('draws a single tier as a full ring', () => {
    const [only] = ticketTypeDonut([tier('Only', 4, 400)])!.slices;
    expect(only.share).toBe(1);
    // Two half-ring arcs: an arc whose ends meet would draw nothing.
    expect(only.path.match(/M /g)).toHaveLength(2);
  });
});

describe('ringSegment', () => {
  it('starts at 12 o’clock and turns clockwise', () => {
    expect(ringSegment(0, Math.PI / 2, 10, 2)).toBe(
      'M 0 -10 A 10 10 0 0 1 10 0 L 8 0 A 8 8 0 0 0 0 -8 Z',
    );
  });

  it('uses the large-arc flag past half a turn', () => {
    expect(ringSegment(0, Math.PI * 1.5, 10, 2)).toContain('A 10 10 0 1 1');
  });

  it('draws nothing for an empty sweep', () => {
    expect(ringSegment(1, 1, 10, 2)).toBe('');
  });
});

describe('attendance', () => {
  const kpis = (overrides = {}) => ({ ...eventAnalytics().kpis, ...overrides });

  it('splits the capacity into checked in, not arrived, pending and free', () => {
    const a = attendance(kpis({ capacity: 100, tickets_sold: 40, checked_in: 10, pending: 5 }))!;
    expect(a.scale).toBe(100);
    expect(a.overbooked).toBe(false);
    expect(a.segments.map((s) => [s.key, s.value, s.percent])).toEqual([
      ['checkedIn', 10, 10],
      ['notArrived', 30, 30],
      ['pending', 5, 5],
      ['free', 55, 55],
    ]);
  });

  it('scales to the tickets when they exceed the capacity', () => {
    const a = attendance(kpis({ capacity: 10, tickets_sold: 12, checked_in: 0, pending: 3 }))!;
    expect(a.scale).toBe(15);
    expect(a.overbooked).toBe(true);
    expect(a.segments.find((s) => s.key === 'free')!.value).toBe(0);
    expect(a.segments.reduce((sum, s) => sum + s.percent, 0)).toBeCloseTo(100);
  });

  it('never shows more checked in than sold', () => {
    const a = attendance(kpis({ capacity: 10, tickets_sold: 2, checked_in: 5, pending: 0 }))!;
    expect(a.segments.map((s) => s.value)).toEqual([2, 0, 0, 8]);
  });

  it('works without a capacity', () => {
    const a = attendance(kpis({ capacity: 0, tickets_sold: 4, checked_in: 1, pending: 0 }))!;
    expect(a.scale).toBe(4);
    expect(a.overbooked).toBe(false);
  });

  it('is null with neither capacity nor tickets', () => {
    expect(
      attendance(kpis({ capacity: 0, tickets_sold: 0, checked_in: 0, pending: 0 })),
    ).toBeNull();
  });
});

describe('timelineMax', () => {
  const timeline = [
    { date: '2026-12-01', tickets: 3, revenue: 100 },
    { date: '2026-12-02', tickets: 1, revenue: 900 },
  ];

  it('is the tallest day of the chosen metric', () => {
    expect(timelineMax(timeline, 'tickets')).toBe(3);
    expect(timelineMax(timeline, 'revenue')).toBe(900);
  });

  it('is 0 for an empty timeline', () => {
    expect(timelineMax([], 'tickets')).toBe(0);
  });
});
