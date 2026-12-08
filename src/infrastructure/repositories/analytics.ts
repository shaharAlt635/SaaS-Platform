import type { AnalyticsRepository } from "@/application/ports";
import type { DailyPoint, EventFilter, Window } from "@/domain/analytics";
import type { StoredEvent, TrackedEvent } from "@/domain/entities";
import { Prisma } from "@/generated/prisma/client";
import type { Database } from "../db";

const EVENTS_METRIC = "events";

/** Makes user text match literally inside ILIKE patterns. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/** SQL conditions for the event explorer, always scoped to one organization and its history window. */
function eventConditions(organizationId: string, since: Date, filter: EventFilter = {}): Prisma.Sql {
  const conditions = [Prisma.sql`"organizationId" = ${organizationId}`, Prisma.sql`"createdAt" >= ${since}`];
  if (filter.name) conditions.push(Prisma.sql`name = ${filter.name}`);
  if (filter.user) conditions.push(Prisma.sql`"distinctId" = ${filter.user}`);
  if (filter.property) {
    const { key, value } = filter.property;
    conditions.push(value === undefined ? Prisma.sql`properties ? ${key}` : Prisma.sql`properties ->> ${key} = ${value}`);
  }
  if (filter.search) {
    const pattern = `%${escapeLike(filter.search)}%`;
    conditions.push(Prisma.sql`(
      name ILIKE ${pattern}
      OR "distinctId" ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM jsonb_each_text(properties) AS p WHERE p.key ILIKE ${pattern} OR p.value ILIKE ${pattern})
    )`);
  }
  return Prisma.join(conditions, " AND ");
}

type EventRow = Omit<StoredEvent, "receivedAt"> & { createdAt: Date };

export class PrismaAnalyticsRepository implements AnalyticsRepository {
  constructor(private readonly db: Database) {}

  async ingest(organizationId: string, events: TrackedEvent[], period: string): Promise<void> {
    await this.db.$transaction([
      this.db.event.createMany({
        data: events.map((event) => ({
          organizationId,
          name: event.name,
          distinctId: event.distinctId,
          properties: event.properties === null ? Prisma.DbNull : (event.properties as Prisma.InputJsonObject),
          occurredAt: event.occurredAt,
        })),
      }),
      this.db.usageCounter.upsert({
        where: { organizationId_metric_period: { organizationId, metric: EVENTS_METRIC, period } },
        create: { organizationId, metric: EVENTS_METRIC, period, value: events.length },
        update: { value: { increment: events.length } },
      }),
    ]);
  }

  async usage(organizationId: string, period: string): Promise<number> {
    const counter = await this.db.usageCounter.findUnique({
      where: { organizationId_metric_period: { organizationId, metric: EVENTS_METRIC, period } },
      select: { value: true },
    });
    return counter?.value ?? 0;
  }

  async totals(organizationId: string, { from, to }: Window): Promise<{ events: number; users: number }> {
    const [row] = await this.db.$queryRaw<Array<{ events: number; users: number }>>`
      SELECT count(*)::int AS events, count(DISTINCT "distinctId")::int AS users
      FROM events
      WHERE "organizationId" = ${organizationId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}`;
    return row ?? { events: 0, users: 0 };
  }

  daily(organizationId: string, { from, to }: Window): Promise<DailyPoint[]> {
    return this.db.$queryRaw<DailyPoint[]>`
      SELECT to_char(date_trunc('day', "occurredAt"), 'YYYY-MM-DD') AS date,
             count(*)::int AS events,
             count(DISTINCT "distinctId")::int AS users
      FROM events
      WHERE "organizationId" = ${organizationId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}
      GROUP BY 1
      ORDER BY 1`;
  }

  async topEvents(organizationId: string, { from, to }: Window, limit: number) {
    const rows = await this.db.event.groupBy({
      by: ["name"],
      where: { organizationId, occurredAt: { gte: from, lt: to } },
      _count: { _all: true },
      orderBy: { _count: { name: "desc" } },
      take: limit,
    });
    return rows.map((row) => ({ name: row.name, count: row._count._all }));
  }

  async recent(
    organizationId: string,
    options: { since: Date; limit: number; filter?: EventFilter; cursor?: string; direction?: "older" | "newer" },
  ): Promise<{ items: StoredEvent[]; olderCursor: string | null; newerCursor: string | null }> {
    const { since, limit, filter, direction = "older" } = options;
    // An unknown or foreign cursor is ignored, which starts again from the newest events.
    const anchor = options.cursor
      ? await this.db.event.findFirst({ where: { id: options.cursor, organizationId }, select: { id: true } })
      : null;
    const newer = anchor !== null && direction === "newer";
    // Keyset on (createdAt, id): stable while new events keep arriving.
    let keyset = Prisma.empty;
    if (anchor) {
      const position = Prisma.sql`(SELECT "createdAt", id FROM events WHERE id = ${anchor.id})`;
      keyset = newer ? Prisma.sql`AND ("createdAt", id) > ${position}` : Prisma.sql`AND ("createdAt", id) < ${position}`;
    }
    const order = newer ? Prisma.sql`ORDER BY "createdAt" ASC, id ASC` : Prisma.sql`ORDER BY "createdAt" DESC, id DESC`;

    const rows = await this.db.$queryRaw<EventRow[]>`
      SELECT id, name, "distinctId", properties, "occurredAt", "createdAt"
      FROM events
      WHERE ${eventConditions(organizationId, since, filter)} ${keyset}
      ${order}
      LIMIT ${limit + 1}`;
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    if (newer) page.reverse();
    const items = page.map(({ createdAt, properties, ...row }) => ({ ...row, properties: properties ?? null, receivedAt: createdAt }));

    // Paging older from a cursor means newer events exist, and vice versa.
    const hasOlder = newer ? items.length > 0 : hasMore;
    const hasNewer = newer ? hasMore : anchor !== null;
    return {
      items,
      olderCursor: hasOlder ? (items.at(-1)?.id ?? null) : null,
      newerCursor: hasNewer ? (items[0]?.id ?? null) : null,
    };
  }

  async count(organizationId: string, { since, filter }: { since: Date; filter?: EventFilter }): Promise<number> {
    const [row] = await this.db.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM events WHERE ${eventConditions(organizationId, since, filter)}`;
    return row?.count ?? 0;
  }

  async propertyKeys(organizationId: string, since: Date): Promise<string[]> {
    const rows = await this.db.$queryRaw<Array<{ key: string }>>`
      SELECT DISTINCT jsonb_object_keys(properties) AS key
      FROM events
      WHERE "organizationId" = ${organizationId} AND "createdAt" >= ${since} AND jsonb_typeof(properties) = 'object'
      ORDER BY key
      LIMIT 100`;
    return rows.map((row) => row.key);
  }

  async eventNames(organizationId: string, since: Date): Promise<string[]> {
    const rows = await this.db.event.groupBy({
      by: ["name"],
      where: { organizationId, createdAt: { gte: since } },
      orderBy: { name: "asc" },
    });
    return rows.map((row) => row.name);
  }
}
