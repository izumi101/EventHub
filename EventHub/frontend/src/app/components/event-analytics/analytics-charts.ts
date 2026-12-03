import type { EventAnalytics } from '../../services/event.service';

type TicketTypeRow = EventAnalytics['by_ticket_type'][number];
type Kpis = EventAnalytics['kpis'];

/**
 * Series colours as CSS variables, so a chart follows the light and dark
 * themes. Five distinct hues; the sixth is "Other" (everything smaller).
 */
export const SERIES_COLORS = [
  'var(--ember-500)',
  'var(--pine-500)',
  'var(--zone-vip)',
  'var(--zone-premium)',
  'var(--warning)',
] as const;
export const OTHER_COLOR = 'var(--muted-foreground)';

/** At most this many slices; the smaller tiers fold into one "Other" slice. */
export const MAX_SLICES = SERIES_COLORS.length;

export type ShareMetric = 'revenue' | 'tickets';

export interface DonutSlice {
  /** The tier row, or null for the folded "Other" slice. */
  row: TicketTypeRow | null;
  /** How many tiers this slice covers (more than one only for "Other"). */
  tiers: number;
  value: number;
  /** 0..1 of the total. */
  share: number;
  color: string;
  /** SVG path of the ring segment; empty for a zero slice. */
  path: string;
}

export interface Donut {
  metric: ShareMetric;
  total: number;
  slices: DonutSlice[];
}

/**
 * The share of each ticket type, by net revenue, or by tickets when the event
 * took no money (free tickets only): the rows in the server's order (by
 * revenue), the smaller ones past `MAX_SLICES - 1` folded into "Other".
 * Null when there is nothing to share (no sales).
 */
export function ticketTypeDonut(
  rows: readonly TicketTypeRow[],
  radius = 60,
  thickness = 18,
): Donut | null {
  const revenue = rows.reduce((sum, r) => sum + Math.max(r.revenue, 0), 0);
  const metric: ShareMetric = revenue > 0 ? 'revenue' : 'tickets';
  const valueOf = (r: TicketTypeRow) => Math.max(metric === 'revenue' ? r.revenue : r.count, 0);
  const total = rows.reduce((sum, r) => sum + valueOf(r), 0);
  if (total <= 0) return null;

  const sorted = [...rows].sort((a, b) => valueOf(b) - valueOf(a));
  const fold = sorted.length > MAX_SLICES;
  const kept = fold ? sorted.slice(0, MAX_SLICES - 1) : sorted;
  const rest = fold ? sorted.slice(MAX_SLICES - 1) : [];

  const parts: Omit<DonutSlice, 'share' | 'path'>[] = kept.map((row, i) => ({
    row,
    tiers: 1,
    value: valueOf(row),
    color: SERIES_COLORS[i],
  }));
  if (rest.length > 0) {
    parts.push({
      row: null,
      tiers: rest.length,
      value: rest.reduce((sum, r) => sum + valueOf(r), 0),
      color: OTHER_COLOR,
    });
  }

  let angle = 0;
  const slices = parts.map((part) => {
    const share = part.value / total;
    const start = angle;
    angle += share * 2 * Math.PI;
    return { ...part, share, path: ringSegment(start, angle, radius, thickness) };
  });
  return { metric, total, slices };
}

/**
 * A ring segment from `start` to `end` (radians, clockwise from 12 o'clock)
 * centred on (0, 0). A full circle is drawn as two halves: an SVG arc whose
 * ends meet draws nothing.
 */
export function ringSegment(start: number, end: number, radius: number, thickness: number): string {
  const sweep = end - start;
  if (sweep <= 0) return '';
  if (sweep >= 2 * Math.PI - 1e-9) {
    const mid = start + Math.PI;
    return `${ringSegment(start, mid, radius, thickness)} ${ringSegment(mid, start + 2 * Math.PI, radius, thickness)}`;
  }
  const inner = radius - thickness;
  const large = sweep > Math.PI ? 1 : 0;
  const point = (r: number, a: number) => `${round(r * Math.sin(a))} ${round(-r * Math.cos(a))}`;
  return [
    `M ${point(radius, start)}`,
    `A ${radius} ${radius} 0 ${large} 1 ${point(radius, end)}`,
    `L ${point(inner, end)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${point(inner, start)}`,
    'Z',
  ].join(' ');
}

const round = (n: number) => Math.round(n * 100) / 100;

export type AttendanceKey = 'checkedIn' | 'notArrived' | 'pending' | 'free';

export interface AttendanceSegment {
  key: AttendanceKey;
  value: number;
  /** 0..100 of the bar (the capacity, or the tickets when they exceed it). */
  percent: number;
  color: string;
}

export interface Attendance {
  /** What 100 % of the bar is: the capacity, or the tickets when they exceed it. */
  scale: number;
  capacity: number;
  overbooked: boolean;
  segments: AttendanceSegment[];
}

/**
 * Where the capacity went: tickets already checked in, sold but not yet
 * arrived, held by unpaid registrations, and the places still free. Null for
 * an event without a capacity and without tickets.
 */
export function attendance(kpis: Kpis): Attendance | null {
  const sold = Math.max(kpis.tickets_sold, 0);
  const checkedIn = Math.min(Math.max(kpis.checked_in, 0), sold);
  const pending = Math.max(kpis.pending, 0);
  const capacity = Math.max(kpis.capacity, 0);
  const used = sold + pending;
  const scale = Math.max(capacity, used);
  if (scale === 0) return null;

  const parts: [AttendanceKey, number, string][] = [
    ['checkedIn', checkedIn, 'var(--pine-500)'],
    ['notArrived', sold - checkedIn, 'var(--ember-500)'],
    ['pending', pending, 'var(--warning)'],
    ['free', Math.max(capacity - used, 0), 'var(--border-strong)'],
  ];
  return {
    scale,
    capacity,
    overbooked: capacity > 0 && used > capacity,
    segments: parts.map(([key, value, color]) => ({
      key,
      value,
      // Multiply first: 30 / 100 * 100 is 30.000000000000004.
      percent: (value * 100) / scale,
      color,
    })),
  };
}

export type TimelineMetric = 'tickets' | 'revenue';

/** The tallest value of the metric over the timeline, never below 0. */
export function timelineMax(timeline: EventAnalytics['timeline'], metric: TimelineMetric): number {
  return Math.max(0, ...timeline.map((d) => (metric === 'tickets' ? d.tickets : d.revenue)));
}
