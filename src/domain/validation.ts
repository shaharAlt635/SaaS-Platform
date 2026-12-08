import { z } from "zod";
import { ValidationError } from "./errors";
import { ANALYTICS_RANGES, EVENT_RANGES } from "./analytics";
import { REQUEST_OUTCOMES } from "./api-requests";
import { MAX_PROPERTIES_PER_TYPE, PROPERTY_TYPES } from "./event-types";
import { BILLING_INTERVALS } from "./plans";
import { ROLES } from "./rbac";
import { isReservedSlug, SLUG_PATTERN } from "./slug";

export const organizationNameSchema = z.string().trim().min(2, "Name must be at least 2 characters.").max(64, "Name is too long.");

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Slug must be at least 3 characters.")
  .max(48, "Slug is too long.")
  .regex(SLUG_PATTERN, "Use lowercase letters, numbers and single dashes.")
  .refine((slug) => !isReservedSlug(slug), "This slug is reserved.");

export const createOrganizationSchema = z.object({
  name: organizationNameSchema,
  slug: slugSchema.optional(),
});

export const updateOrganizationSchema = z.object({
  name: organizationNameSchema,
  slug: slugSchema,
});

export const deleteOrganizationSchema = z.object({
  confirmation: z.string().trim(),
});

export const roleSchema = z.enum(ROLES);

export const inviteMemberSchema = z.object({
  email: z.email("Enter a valid email address.").trim().toLowerCase(),
  role: roleSchema,
});

export const changeRoleSchema = z.object({
  membershipId: z.string().min(1),
  role: roleSchema,
});

export const idSchema = z.object({ id: z.string().min(1) });

export const createApiKeySchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(48, "Name is too long."),
});

export const checkoutSchema = z.object({
  plan: z.enum(["PRO", "BUSINESS"]),
  interval: z.enum(BILLING_INTERVALS),
});

export const analyticsRangeSchema = z.enum(ANALYTICS_RANGES).catch("30d");

/** Query parameters for the event explorer; invalid values fall back to "no filter". */
export const eventsQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
  name: z.string().trim().min(1).max(64).optional().catch(undefined),
  prop: z.string().trim().min(1).max(64).optional().catch(undefined),
  value: z.string().trim().min(1).max(1024).optional().catch(undefined),
  range: z.enum(EVENT_RANGES).optional().catch(undefined),
  /** A column (`received`, `occurred`, `name`) or `p:<property key>`. */
  sort: z.string().min(1).max(130).optional().catch(undefined),
  order: z.enum(["asc", "desc"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1_000_000).optional().catch(undefined),
});

/** Query parameters for the request log; invalid values fall back to "no filter". */
export const apiRequestsQuerySchema = z.object({
  result: z.enum(["accepted", "rejected"]).optional().catch(undefined),
  outcome: z.enum(REQUEST_OUTCOMES).optional().catch(undefined),
  key: z.string().min(1).max(64).optional().catch(undefined),
  range: z.enum(EVENT_RANGES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1_000_000).optional().catch(undefined),
});

export const exportFormatSchema = z.enum(["csv", "json"]).catch("csv");

const NO_CONTROL_CHARACTERS = /^[^\p{Cc}]*$/u;
const eventName = z
  .string()
  .trim()
  .min(1, "Event names can't be empty.")
  .max(128, "Event names can be at most 128 characters.")
  .regex(NO_CONTROL_CHARACTERS, "Event names can't contain control characters.");
const propertyKey = z
  .string()
  .min(1, "Property keys can't be empty.")
  .max(128, "Property keys can be at most 128 characters.")
  .regex(NO_CONTROL_CHARACTERS, "Property keys can't contain control characters.");

const MAX_PROPERTIES = 100;
const MAX_PROPERTIES_BYTES = 32 * 1024;
const MAX_NESTING = 8;
const nesting = (value: unknown): number =>
  typeof value === "object" && value !== null ? 1 + Math.max(0, ...Object.values(value).map(nesting)) : 0;

/** Any JSON values, nested or not, within size limits that keep one event from crowding out the rest. */
const propertiesSchema = z
  .record(propertyKey, z.json())
  .refine((props) => Object.keys(props).length <= MAX_PROPERTIES, `At most ${MAX_PROPERTIES} properties per event.`)
  .refine((props) => JSON.stringify(props).length <= MAX_PROPERTIES_BYTES, "An event's properties can be at most 32 KB.")
  .refine((props) => nesting(props) <= MAX_NESTING, `Properties can be nested at most ${MAX_NESTING} levels deep.`);

/**
 * One event. Beyond `name`, `timestamp` and `properties`, any other top-level field is kept
 * as a property too (`properties` wins when both set the same key).
 */
export const trackEventSchema = z
  .object({
    name: eventName,
    properties: z.record(z.string(), z.json()).optional(),
    timestamp: z.coerce.date().optional(),
  })
  .catchall(z.json())
  .transform(({ name, properties, timestamp, ...extra }, ctx) => {
    const merged = properties || Object.keys(extra).length > 0 ? { ...extra, ...properties } : undefined;
    if (merged) {
      const result = propertiesSchema.safeParse(merged);
      if (!result.success) {
        for (const issue of result.error.issues) {
          ctx.issues.push({ code: "custom", message: issue.message, input: merged, path: ["properties", ...issue.path] });
        }
        return z.NEVER;
      }
    }
    return { name, timestamp, properties: merged };
  });

export const eventTypeSchema = z.object({
  name: eventName,
  description: z
    .string()
    .trim()
    .max(280, "Descriptions can be at most 280 characters.")
    .optional()
    .transform((value) => value || null),
  properties: z
    .array(z.object({ key: propertyKey.trim(), type: z.enum(PROPERTY_TYPES) }))
    .max(MAX_PROPERTIES_PER_TYPE, `At most ${MAX_PROPERTIES_PER_TYPE} properties per event type.`)
    .refine((props) => new Set(props.map((prop) => prop.key)).size === props.length, "Each property key can only be used once."),
});

export const updateEventTypeSchema = eventTypeSchema.extend({ id: z.string().min(1) });

export const customEventsSchema = z.object({ enabled: z.boolean() });

/** Accepts a single event or `{ events: [...] }` (max 100), normalised to the batch shape. */
export const ingestPayloadSchema = z.preprocess(
  (value) => (value !== null && typeof value === "object" && "events" in value ? value : { events: [value] }),
  z.object({ events: z.array(trackEventSchema).min(1, "Send at least one event.").max(100, "Send at most 100 events per request.") }),
);

export type CreateOrganizationInput = z.input<typeof createOrganizationSchema>;
export type UpdateOrganizationInput = z.input<typeof updateOrganizationSchema>;
export type InviteMemberInput = z.input<typeof inviteMemberSchema>;
export type ChangeRoleInput = z.input<typeof changeRoleSchema>;
export type CreateApiKeyInput = z.input<typeof createApiKeySchema>;
export type CheckoutInput = z.input<typeof checkoutSchema>;
export type IngestPayload = z.input<typeof ingestPayloadSchema>;

/** Parses untrusted input, converting schema failures into a domain ValidationError. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const { fieldErrors, formErrors } = z.flattenError(result.error);
  const first = formErrors[0] ?? Object.values(fieldErrors as Record<string, string[]>).flat()[0] ?? "Invalid input.";
  throw new ValidationError(first, fieldErrors as Record<string, string[]>);
}
