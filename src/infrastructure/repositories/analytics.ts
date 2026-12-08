import type { AnalyticsRepository } from "@/application/ports";
import type { DailyPoint, EventFilter, EventSort, Window } from "@/domain/analytics";
import type { StoredEvent, TrackedEvent } from "@/domain/entities";
import { Prisma } from "@/generated/prisma/client";
import type { Database } from "../db";

const EVENTS_METRIC = "events";

/** Makes user text match literally inside ILIKE patterns. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/** SQL conditions for the event explorer, always scoped to one organization and its history window. */
function eventConditions(organizationId: string, since: Date, filter: EventFilter = {}): Prisma.Sql {
  const conditions = [Prisma.sql`"organizationId" = ${organizationId}`, Prisma.sql`"createdAt" >= ${since}`];
  if (filter.until) conditions.push(Prisma.sql`"createdAt" <= ${filter.until}`);
  if (filter.names) conditions.push(Prisma.sql`name = ANY(${[...filter.names]})`);
  if (filter.name) conditions.push(Prisma.sql`name = ${filter.name}`);
  if (filter.property) {
    const { key, value } = filter.property;
    conditions.push(value === undefined ? Prisma.sql`properties ? ${key}` : Prisma.sql`properties ->> ${key} = ${value}`);
  }
  if (filter.search) {
    const pattern = `%${escapeLike(filter.search)}%`;
    conditions.push(Prisma.sql`(
      name ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM jsonb_each_text(properties) AS p WHERE p.key ILIKE ${pattern} OR p.value ILIKE ${pattern})
    )`);
  }
  return Prisma.join(conditions, " AND ");
}

type EventRow = Omit<StoredEvent, "receivedAt"> & { createdAt: Date };

/** ORDER BY for a sort. Ties (and missing values, always last) fall back to the newest received first. */
function eventOrder({ field, key, direction }: EventSort): Prisma.Sql {
  const dir = Prisma.raw(direction === "asc" ? "ASC" : "DESC");
  const newest = Prisma.sql`"createdAt" DESC, id DESC`;
  switch (field) {
    case "received":
      return Prisma.sql`"createdAt" ${dir}, id ${dir}`;
    case "occurred":
      return Prisma.sql`"occurredAt" ${dir}, ${newest}`;
    case "name":
      return Prisma.sql`name ${dir}, ${newest}`;
    case "property":
      // jsonb ordering compares numbers as numbers and text as text, whatever the property holds.
      return Prisma.sql`properties -> ${key ?? ""} ${dir} NULLS LAST, ${newest}`;
  }
}

export class PrismaAnalyticsRepository implements AnalyticsRepository {
  constructor(private readonly db: Database) {}

  async ingest(organizationId: string, events: TrackedEvent[], period: string): Promise<void> {
    await this.db.$transaction([
      this.db.event.createMany({
        data: events.map((event) => ({
          organizationId,
          name: event.name,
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

  async totals(organizationId: string, { from, to }: Window): Promise<{ events: number; names: number }> {
    const [row] = await this.db.$queryRaw<Array<{ events: number; names: number }>>`
      SELECT count(*)::int AS events, count(DISTINCT name)::int AS names
      FROM events
      WHERE "organizationId" = ${organizationId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}`;
    return row ?? { events: 0, names: 0 };
  }

  daily(organizationId: string, { from, to }: Window): Promise<DailyPoint[]> {
    return this.db.$queryRaw<DailyPoint[]>`
      SELECT to_char(date_trunc('day', "occurredAt"), 'YYYY-MM-DD') AS date,
             count(*)::int AS events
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

  async list(
    organizationId: string,
    { since, filter, sort, limit, offset }: { since: Date; filter?: EventFilter; sort: EventSort; limit: number; offset: number },
  ): Promise<StoredEvent[]> {
    const rows = await this.db.$queryRaw<EventRow[]>`
      SELECT id, name, properties, "occurredAt", "createdAt"
      FROM events
      WHERE ${eventConditions(organizationId, since, filter)}
      ORDER BY ${eventOrder(sort)}
      LIMIT ${limit} OFFSET ${offset}`;
    return rows.map(({ createdAt, properties, ...row }) => ({ ...row, properties: properties ?? null, receivedAt: createdAt }));
  }

  async find(organizationId: string, eventId: string, since: Date): Promise<StoredEvent | null> {
    const row = await this.db.event.findFirst({
      where: { id: eventId, organizationId, createdAt: { gte: since } },
      select: { id: true, name: true, properties: true, occurredAt: true, createdAt: true },
    });
    if (!row) return null;
    const { createdAt, properties, ...rest } = row;
    return { ...rest, properties: (properties as StoredEvent["properties"]) ?? null, receivedAt: createdAt };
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
