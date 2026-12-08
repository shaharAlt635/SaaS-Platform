import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { type EventSchema, type EventType, MAX_EVENT_TYPES } from "@/domain/event-types";
import { HISTORY_DAYS } from "@/domain/plans";
import { customEventsSchema, eventTypeSchema, idSchema, parseInput, updateEventTypeSchema } from "@/domain/validation";
import { audit } from "../audit";
import { assertWritable, authorize, type OrgContext } from "../context";
import type { Dependencies } from "../ports";
import { getOrganizationPlan } from "./billing";

type Deps = Pick<Dependencies, "eventSchema" | "auditLogs" | "logger" | "config">;

const NO_TYPES_MESSAGE = "Define at least one event type before turning off custom types, or every event would be rejected.";

const DAY_MS = 86_400_000;

/** The event types, plus the event names received (within the plan's history) that no event type defines. */
export async function getEventSchema(
  deps: Pick<Dependencies, "eventSchema" | "analytics" | "subscriptions" | "clock">,
  ctx: OrgContext,
): Promise<EventSchema & { undefinedNames: string[] }> {
  authorize(ctx, "api_keys:read");
  const organizationId = ctx.organization.id;
  const plan = await getOrganizationPlan(deps, organizationId);
  const since = new Date(deps.clock().getTime() - HISTORY_DAYS[plan] * DAY_MS);
  const [schema, received] = await Promise.all([deps.eventSchema.get(organizationId), deps.analytics.eventNames(organizationId, since)]);
  const defined = new Set(schema.types.map((type) => type.name));
  return { ...schema, undefinedNames: received.filter((name) => !defined.has(name)) };
}

function assertUniqueName(schema: EventSchema, name: string, exceptId?: string) {
  if (schema.types.some((type) => type.name === name && type.id !== exceptId)) {
    throw new ConflictError(`An event type named “${name}” already exists.`);
  }
}

export async function createEventType(deps: Deps, ctx: OrgContext, input: unknown): Promise<EventType> {
  authorize(ctx, "event_types:manage");
  assertWritable(deps, ctx);
  const data = parseInput(eventTypeSchema, input);
  const schema = await deps.eventSchema.get(ctx.organization.id);
  if (schema.types.length >= MAX_EVENT_TYPES) throw new ValidationError(`You can define at most ${MAX_EVENT_TYPES} event types.`);
  assertUniqueName(schema, data.name);

  const type = await deps.eventSchema.createType(ctx.organization.id, data);
  await audit(deps, ctx, "event_type.created", { targetType: "event_type", targetId: type.id, metadata: { name: type.name } });
  return type;
}

async function findOwnType(deps: Pick<Dependencies, "eventSchema">, ctx: OrgContext, id: string): Promise<EventType> {
  const type = await deps.eventSchema.findType(id);
  if (!type || type.organizationId !== ctx.organization.id) throw new NotFoundError("Event type");
  return type;
}

export async function updateEventType(deps: Deps, ctx: OrgContext, input: unknown): Promise<EventType> {
  authorize(ctx, "event_types:manage");
  assertWritable(deps, ctx);
  const { id, ...data } = parseInput(updateEventTypeSchema, input);
  await findOwnType(deps, ctx, id);
  assertUniqueName(await deps.eventSchema.get(ctx.organization.id), data.name, id);

  const type = await deps.eventSchema.updateType(id, data);
  await audit(deps, ctx, "event_type.updated", { targetType: "event_type", targetId: id, metadata: { name: type.name } });
  return type;
}

export async function deleteEventType(deps: Deps, ctx: OrgContext, input: unknown): Promise<void> {
  authorize(ctx, "event_types:manage");
  assertWritable(deps, ctx);
  const { id } = parseInput(idSchema, input);
  const type = await findOwnType(deps, ctx, id);
  const schema = await deps.eventSchema.get(ctx.organization.id);
  if (!schema.customEvents && schema.types.length === 1) {
    throw new ValidationError("Custom types are off and this is your only event type, so every event would be rejected. Turn on custom types first.");
  }

  await deps.eventSchema.deleteType(id);
  await audit(deps, ctx, "event_type.deleted", { targetType: "event_type", targetId: id, metadata: { name: type.name } });
}

/** Custom types on: any event is accepted as sent. Off: only events that match an event type are. */
export async function setCustomEvents(deps: Deps, ctx: OrgContext, input: unknown): Promise<void> {
  authorize(ctx, "event_types:manage");
  assertWritable(deps, ctx);
  const { enabled } = parseInput(customEventsSchema, input);
  const schema = await deps.eventSchema.get(ctx.organization.id);
  if (schema.customEvents === enabled) return;
  if (!enabled && schema.types.length === 0) throw new ValidationError(NO_TYPES_MESSAGE);

  await deps.eventSchema.setCustomEvents(ctx.organization.id, enabled);
  await audit(deps, ctx, "event_types.custom_changed", { metadata: { enabled } });
}
