import type { EventSchemaRepository, EventTypeInput } from "@/application/ports";
import type { EventPropertyDefinition, EventSchema, EventType } from "@/domain/event-types";
import type { Prisma } from "@/generated/prisma/client";
import type { Database } from "../db";

type EventTypeRow = Omit<EventType, "properties"> & { properties: Prisma.JsonValue };

const toEventType = ({ properties, ...row }: EventTypeRow): EventType => ({
  ...row,
  properties: (properties as unknown as EventPropertyDefinition[] | null) ?? [],
});

const toData = ({ name, description, properties }: EventTypeInput) => ({
  name,
  description,
  properties: properties.map(({ key, type }) => ({ key, type })) as unknown as Prisma.InputJsonArray,
});

export class PrismaEventSchemaRepository implements EventSchemaRepository {
  constructor(private readonly db: Database) {}

  async get(organizationId: string): Promise<EventSchema> {
    const organization = await this.db.organization.findUnique({
      where: { id: organizationId },
      select: { customEvents: true, eventTypes: { orderBy: { name: "asc" } } },
    });
    return { customEvents: organization?.customEvents ?? true, types: (organization?.eventTypes ?? []).map(toEventType) };
  }

  async setCustomEvents(organizationId: string, enabled: boolean): Promise<void> {
    await this.db.organization.update({ where: { id: organizationId }, data: { customEvents: enabled } });
  }

  async findType(id: string): Promise<EventType | null> {
    const row = await this.db.eventType.findUnique({ where: { id } });
    return row ? toEventType(row) : null;
  }

  async createType(organizationId: string, data: EventTypeInput): Promise<EventType> {
    return toEventType(await this.db.eventType.create({ data: { organizationId, ...toData(data) } }));
  }

  async updateType(id: string, data: EventTypeInput): Promise<EventType> {
    return toEventType(await this.db.eventType.update({ where: { id }, data: toData(data) }));
  }

  async deleteType(id: string): Promise<void> {
    await this.db.eventType.delete({ where: { id } });
  }
}
