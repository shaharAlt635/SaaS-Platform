import {
  ANALYTICS_RANGES,
  type AnalyticsRange,
  type DailyPoint,
  EVENT_RANGE_MS,
  EVENT_RANGES,
  type EventFilter,
  type EventRange,
  type EventSort,
  fillDailySeries,
  parseEventSort,
  percentChange,
  RANGE_DAYS,
  rangeWindows,
} from "@/domain/analytics";
import { billingPeriod } from "@/domain/billing";
import type { ApiKey, StoredEvent, TrackedEvent } from "@/domain/entities";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { declaredProperties, type EventSchema, type EventType, eventTypeViolation, type PropertyType } from "@/domain/event-types";
import { assertWithinLimit, HISTORY_DAYS, PLANS } from "@/domain/plans";
import { analyticsRangeSchema, eventsQuerySchema, exportFormatSchema, ingestPayloadSchema, parseInput } from "@/domain/validation";
import { audit } from "../audit";
import { authorize, type OrgContext } from "../context";
import type { Dependencies } from "../ports";
import { getOrganizationPlan } from "./billing";

const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export interface AnalyticsReport {
  range: AnalyticsRange;
  availableRanges: AnalyticsRange[];
  /** Events, distinct event names, and events per day on average. */
  totals: { events: number; names: number; perDay: number };
  change: { events: number | null; names: number | null; perDay: number | null };
  series: DailyPoint[];
  topEvents: Array<{ name: string; count: number; share: number }>;
}

export async function getAnalytics(
  deps: Pick<Dependencies, "analytics" | "subscriptions" | "clock">,
  ctx: OrgContext,
  input: { range?: unknown },
): Promise<AnalyticsReport> {
  authorize(ctx, "analytics:read");
  const plan = await getOrganizationPlan(deps, ctx.organization.id);
  const availableRanges = ANALYTICS_RANGES.filter((range) => RANGE_DAYS[range] <= HISTORY_DAYS[plan]);
  const requested = analyticsRangeSchema.parse(input.range);
  const range = availableRanges.includes(requested) ? requested : (availableRanges.at(-1) ?? "7d");

  const { current, previous } = rangeWindows(RANGE_DAYS[range], deps.clock());
  const id = ctx.organization.id;
  const [totals, previousTotals, daily, top] = await Promise.all([
    deps.analytics.totals(id, current),
    deps.analytics.totals(id, previous),
    deps.analytics.daily(id, current),
    deps.analytics.topEvents(id, current, 8),
  ]);

  const days = RANGE_DAYS[range];
  const change = percentChange(totals.events, previousTotals.events);
  return {
    range,
    availableRanges,
    totals: { ...totals, perDay: totals.events / days },
    // Both windows are the same length, so the daily average changes exactly as the total does.
    change: { events: change, names: percentChange(totals.names, previousTotals.names), perDay: change },
    series: fillDailySeries(current, daily),
    topEvents: top.map((row) => ({ ...row, share: totals.events === 0 ? 0 : row.count / totals.events })),
  };
}

export async function ingestEvents(
  deps: Pick<Dependencies, "analytics" | "subscriptions" | "eventSchema" | "clock">,
  apiKey: ApiKey,
  payload: unknown,
): Promise<{ accepted: number }> {
  const { events } = parseInput(ingestPayloadSchema, payload);
  const now = deps.clock();
  const period = billingPeriod(now);
  const organizationId = apiKey.organizationId;

  const [plan, used, schema] = await Promise.all([
    getOrganizationPlan(deps, organizationId),
    deps.analytics.usage(organizationId, period),
    deps.eventSchema.get(organizationId),
  ]);
  if (!schema.customEvents) assertMatchesEventTypes(events, schema.types);
  assertWithinLimit(PLANS[plan].limits.eventsPerMonth, used, events.length, "events per month");

  const tracked: TrackedEvent[] = events.map((event) => ({
    name: event.name,
    properties: event.properties ?? null,
    // Never trust client clocks that claim to be in the future.
    occurredAt: event.timestamp && event.timestamp.getTime() <= now.getTime() + MAX_CLOCK_SKEW_MS ? event.timestamp : now,
  }));
  await deps.analytics.ingest(organizationId, tracked, period);
  return { accepted: tracked.length };
}

/** With custom types off, the whole batch is rejected if any event doesn't match an event type. */
function assertMatchesEventTypes(events: Array<{ name: string; properties?: Record<string, unknown> }>, types: EventType[]) {
  const byName = new Map(types.map((type) => [type.name, type]));
  events.forEach((event, index) => {
    const problem = eventTypeViolation({ name: event.name, properties: event.properties ?? null }, byName);
    if (!problem) return;
    const where = events.length > 1 ? `Event ${index + 1}: ` : "";
    throw new ValidationError(`${where}${problem} Custom types are off, so only defined event types are accepted.`, {
      [`events.${index}`]: [problem],
    });
  });
}

export const EVENTS_PAGE_SIZE = 50;
/** Exports beyond this many events are cut off; the export dialog says so beforehand. */
export const EXPORT_MAX_ROWS = 100_000;
const EXPORT_BATCH_SIZE = 1_000;
const DAY_MS = 86_400_000;

/** The filters in effect after validation; `null` means not set (or not allowed, for `range`). */
export interface EventFilters {
  q: string | null;
  name: string | null;
  prop: string | null;
  value: string | null;
  range: EventRange | null;
}

/** A property the explorer can filter and sort by; `type` is known when custom types are off. */
export interface EventPropertyOption {
  key: string;
  type: PropertyType | null;
}

interface EventQuery {
  organizationId: string;
  since: Date;
  filter: EventFilter;
  filters: EventFilters;
  sort: EventSort;
  page: number;
  schema: EventSchema;
  historyStart: Date;
  historyDays: number;
  ranges: EventRange[];
}

/** Validates explorer query parameters against the plan's history window and the event types. */
async function resolveEventQuery(
  deps: Pick<Dependencies, "subscriptions" | "eventSchema" | "clock">,
  ctx: OrgContext,
  input: Record<string, unknown>,
): Promise<EventQuery> {
  const query = eventsQuerySchema.parse(input);
  const organizationId = ctx.organization.id;
  const [plan, schema] = await Promise.all([getOrganizationPlan(deps, organizationId), deps.eventSchema.get(organizationId)]);
  const historyDays = HISTORY_DAYS[plan];
  const now = deps.clock().getTime();
  const historyStart = new Date(now - historyDays * DAY_MS);
  const ranges = EVENT_RANGES.filter((range) => EVENT_RANGE_MS[range] < historyDays * DAY_MS);
  // A range beyond the plan's history is ignored rather than rejected: the page shows all history instead.
  const range = query.range && ranges.includes(query.range) ? query.range : null;
  const value = query.prop ? (query.value ?? null) : null;

  const filter: EventFilter = {
    // With custom types off, the explorer shows only the defined event types.
    names: schema.customEvents ? undefined : schema.types.map((type) => type.name),
    name: query.name,
    search: query.q,
    property: query.prop ? { key: query.prop, value: value ?? undefined } : undefined,
  };
  return {
    organizationId,
    since: range ? new Date(now - EVENT_RANGE_MS[range]) : historyStart,
    filter,
    filters: { q: query.q ?? null, name: query.name ?? null, prop: query.prop ?? null, value, range },
    sort: parseEventSort(query.sort, query.order),
    page: query.page ?? 1,
    schema,
    historyStart,
    historyDays,
    ranges,
  };
}

/** Filter and sort options: from the event types when custom types are off, otherwise from the events received. */
async function eventOptions(deps: Pick<Dependencies, "analytics">, query: EventQuery) {
  if (!query.schema.customEvents) {
    return {
      names: query.schema.types.map((type) => type.name),
      properties: [...declaredProperties(query.schema.types)].map(([key, type]) => ({ key, type })),
    };
  }
  const [names, keys] = await Promise.all([
    deps.analytics.eventNames(query.organizationId, query.historyStart),
    deps.analytics.propertyKeys(query.organizationId, query.historyStart),
  ]);
  return { names, properties: keys.map((key) => ({ key, type: null })) };
}

export interface EventsPage {
  items: StoredEvent[];
  /** Events matching the filters across the whole time filter, not just this page. */
  total: number;
  /** 1-based, and never past the last page. */
  page: number;
  pageCount: number;
  pageSize: number;
  filters: EventFilters;
  sort: EventSort;
  /** Off: only defined event types are listed, and `names` and `properties` come from them. */
  customEvents: boolean;
  names: string[];
  properties: EventPropertyOption[];
  /** Time filters shorter than the plan's history window. */
  ranges: EventRange[];
  historyDays: number;
  exportLimit: number;
}

/** Event explorer: raw events within the plan's history window, filtered, sorted and paged. */
export async function listEvents(
  deps: Pick<Dependencies, "analytics" | "subscriptions" | "eventSchema" | "clock">,
  ctx: OrgContext,
  input: Record<string, unknown> = {},
): Promise<EventsPage> {
  authorize(ctx, "analytics:read");
  const query = await resolveEventQuery(deps, ctx, input);
  const { organizationId, since, filter, sort } = query;
  const pageOf = (page: number) =>
    deps.analytics.list(organizationId, { since, filter, sort, limit: EVENTS_PAGE_SIZE, offset: (page - 1) * EVENTS_PAGE_SIZE });

  const [total, firstTry, options] = await Promise.all([
    deps.analytics.count(organizationId, { since, filter }),
    pageOf(query.page),
    eventOptions(deps, query),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / EVENTS_PAGE_SIZE));
  // A page past the end (say, after a filter shrank the results) shows the last page instead.
  const page = Math.min(query.page, pageCount);
  const items = page === query.page ? firstTry : await pageOf(page);

  return {
    items,
    total,
    page,
    pageCount,
    pageSize: EVENTS_PAGE_SIZE,
    filters: query.filters,
    sort,
    customEvents: query.schema.customEvents,
    ...options,
    ranges: query.ranges,
    historyDays: query.historyDays,
    exportLimit: EXPORT_MAX_ROWS,
  };
}

export const EVENT_RECENT_SIZE = 10;

export interface EventView {
  event: StoredEvent;
  /** The event's type, when one is defined for its name. */
  eventType: EventType | null;
  customEvents: boolean;
  /** The newest events with the same name (this one may be among them), and how many there are in all. */
  sameName: { items: StoredEvent[]; total: number };
}

/** One event, with its type and the latest events of the same name, within the plan's history window. */
export async function getEvent(
  deps: Pick<Dependencies, "analytics" | "subscriptions" | "eventSchema" | "clock">,
  ctx: OrgContext,
  eventId: string,
): Promise<EventView> {
  authorize(ctx, "analytics:read");
  const { organizationId, historyStart: since, schema } = await resolveEventQuery(deps, ctx, {});
  const event = await deps.analytics.find(organizationId, eventId, since);
  if (!event) throw new NotFoundError("Event");

  const filter: EventFilter = { name: event.name };
  const [items, total] = await Promise.all([
    deps.analytics.list(organizationId, { since, filter, sort: parseEventSort(undefined, undefined), limit: EVENT_RECENT_SIZE, offset: 0 }),
    deps.analytics.count(organizationId, { since, filter }),
  ]);
  return {
    event,
    eventType: schema.types.find((type) => type.name === event.name) ?? null,
    customEvents: schema.customEvents,
    sameName: { items, total },
  };
}

export interface EventExport {
  format: "csv" | "json";
  /** Events in the file: those matching the filters, up to the export limit. */
  rows: number;
  /** Top-level property keys, one CSV column each. Other properties go in a JSON column. */
  propertyKeys: string[];
  batches: () => AsyncGenerator<StoredEvent[]>;
}

/** Exports what the explorer shows for the same parameters: filters, time range and sort. */
export async function exportEvents(
  deps: Pick<Dependencies, "analytics" | "subscriptions" | "eventSchema" | "auditLogs" | "logger" | "clock">,
  ctx: OrgContext,
  input: Record<string, unknown> = {},
): Promise<EventExport> {
  authorize(ctx, "analytics:read");
  const format = exportFormatSchema.parse(input.format);
  const query = await resolveEventQuery(deps, ctx, input);
  const { organizationId, since, sort } = query;
  // Events arriving during the export would shift its pages, so it stops at the moment it starts.
  const filter: EventFilter = { ...query.filter, until: deps.clock() };
  const [matching, options] = await Promise.all([deps.analytics.count(organizationId, { since, filter }), eventOptions(deps, query)]);
  const rows = Math.min(matching, EXPORT_MAX_ROWS);
  await audit(deps, ctx, "events.exported", { metadata: { format, rows } });

  return {
    format,
    rows,
    propertyKeys: options.properties.map((property) => property.key),
    async *batches() {
      for (let offset = 0; offset < rows; offset += EXPORT_BATCH_SIZE) {
        const limit = Math.min(EXPORT_BATCH_SIZE, rows - offset);
        const batch = await deps.analytics.list(organizationId, { since, filter, sort, limit, offset });
        if (batch.length === 0) return;
        yield batch;
      }
    },
  };
}
