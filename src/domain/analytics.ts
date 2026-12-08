export const ANALYTICS_RANGES = ["7d", "30d", "90d", "365d"] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export const RANGE_DAYS: Readonly<Record<AnalyticsRange, number>> = { "7d": 7, "30d": 30, "90d": 90, "365d": 365 };

export const RANGE_LABELS: Readonly<Record<AnalyticsRange, string>> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "365d": "Last 12 months",
};

export interface DailyPoint {
  date: string; // YYYY-MM-DD (UTC)
  events: number;
}

export interface Window {
  from: Date;
  to: Date;
}

const DAY_MS = 86_400_000;

/** Time filters for the event explorer. Without one, it covers the plan's whole history window. */
export const EVENT_RANGES = ["1h", "24h", "7d", "30d", "90d"] as const;
export type EventRange = (typeof EVENT_RANGES)[number];

export const EVENT_RANGE_MS: Readonly<Record<EventRange, number>> = {
  "1h": 3_600_000,
  "24h": DAY_MS,
  "7d": 7 * DAY_MS,
  "30d": 30 * DAY_MS,
  "90d": 90 * DAY_MS,
};

export const EVENT_RANGE_LABELS: Readonly<Record<EventRange, string>> = {
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
};

/** Event explorer filters. Every field that is set narrows the result. */
export interface EventFilter {
  /** Only these event names: the defined event types, when custom types are off. */
  names?: readonly string[];
  /** Exact event name. */
  name?: string;
  /** Case-insensitive text in the event name, or any property key or value. */
  search?: string;
  /** Events that have this property; with `value`, only where it equals that value as text. */
  property?: { key: string; value?: string };
  /** Only events received up to this moment. */
  until?: Date;
}

export const EVENT_SORT_FIELDS = ["received", "occurred", "name"] as const;
export type EventSortField = (typeof EVENT_SORT_FIELDS)[number] | "property";
export type SortDirection = "asc" | "desc";

/** How the event explorer orders events: by a column, or by a property's value (`key`). */
export interface EventSort {
  field: EventSortField;
  key?: string;
  direction: SortDirection;
}

export const EVENT_SORT_LABELS: Readonly<Record<Exclude<EventSortField, "property">, string>> = {
  received: "Received time",
  occurred: "Occurred time",
  name: "Event name",
};

/** Times newest first; names and property values from the lowest. */
export function defaultSortDirection(field: EventSortField): SortDirection {
  return field === "received" || field === "occurred" ? "desc" : "asc";
}

/** Reads the `sort` URL value: a column, or `p:<key>` for a property. Anything else is the default sort. */
export function parseEventSort(value: string | undefined, direction: SortDirection | undefined): EventSort {
  const column = (EVENT_SORT_FIELDS as readonly string[]).includes(value ?? "") ? (value as EventSortField) : null;
  const key = value?.startsWith("p:") && value.length > 2 ? value.slice(2) : null;
  const field: EventSortField = column ?? (key ? "property" : "received");
  return { field, ...(key && !column ? { key } : {}), direction: direction ?? defaultSortDirection(field) };
}

/** The `sort` URL value for a sort; null for the default field. */
export function eventSortParam(sort: Pick<EventSort, "field" | "key">): string | null {
  if (sort.field === "property") return `p:${sort.key}`;
  return sort.field === "received" ? null : sort.field;
}

export function isDefaultEventSort(sort: EventSort): boolean {
  return sort.field === "received" && sort.direction === "desc";
}

export function sortDirectionLabel(field: EventSortField, direction: SortDirection): string {
  if (field === "received" || field === "occurred") return direction === "desc" ? "Newest first" : "Oldest first";
  if (field === "name") return direction === "asc" ? "A → Z" : "Z → A";
  return direction === "asc" ? "Lowest first" : "Highest first";
}

export function describeEventSort(sort: EventSort): string {
  const field = sort.field === "property" ? `Property “${sort.key}”` : EVENT_SORT_LABELS[sort.field];
  return `${field}, ${sortDirectionLabel(sort.field, sort.direction).toLowerCase()}`;
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Current window covers the last `days` days including today; previous window is the same length right before it. */
export function rangeWindows(days: number, now: Date): { current: Window; previous: Window } {
  const to = new Date(startOfUtcDay(now).getTime() + DAY_MS);
  const from = new Date(to.getTime() - days * DAY_MS);
  return {
    current: { from, to },
    previous: { from: new Date(from.getTime() - days * DAY_MS), to: from },
  };
}

/** Ensures one point per day so charts don't silently skip days without activity. */
export function fillDailySeries(window: Window, rows: readonly DailyPoint[]): DailyPoint[] {
  const byDate = new Map(rows.map((row) => [row.date, row]));
  const points: DailyPoint[] = [];
  for (let t = window.from.getTime(); t < window.to.getTime(); t += DAY_MS) {
    const date = new Date(t).toISOString().slice(0, 10);
    points.push(byDate.get(date) ?? { date, events: 0 });
  }
  return points;
}

/** Relative change in percent, or null when there's no baseline to compare against. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}
