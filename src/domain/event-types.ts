/**
 * Event types: the events an organization declares, each a name plus typed properties —
 * like a database table and its columns. Pure policy: no I/O.
 */

/** Value types a property can declare, like column or variable types. */
export const PROPERTY_TYPES = ["string", "number", "integer", "boolean", "datetime", "object", "array"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_TYPE_META: Readonly<Record<PropertyType, { label: string; description: string; example: string }>> = {
  string: { label: "Text", description: "Any text, like a plan name or a URL.", example: '"pro"' },
  number: { label: "Number", description: "Any number, with or without decimals.", example: "19.99" },
  integer: { label: "Integer", description: "A whole number.", example: "3" },
  boolean: { label: "Boolean", description: "true or false.", example: "true" },
  datetime: { label: "Date & time", description: "An ISO 8601 date, or date and time.", example: '"2026-12-08T14:30:00Z"' },
  object: { label: "Object", description: "Nested JSON with its own keys.", example: '{ "id": 7 }' },
  array: { label: "List", description: "A JSON array of values.", example: '["a", "b"]' },
};

export interface EventPropertyDefinition {
  key: string;
  type: PropertyType;
}

export interface EventType {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  properties: EventPropertyDefinition[];
  createdAt: Date;
  updatedAt: Date;
}

/** How an organization treats incoming events. */
export interface EventSchema {
  /** On: any event is accepted as sent. Off: only events matching `types` are. */
  customEvents: boolean;
  types: EventType[];
}

export const MAX_EVENT_TYPES = 100;
export const MAX_PROPERTIES_PER_TYPE = 50;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

/** The most specific value type a JSON value has, or null for null. */
export function propertyTypeOf(value: unknown): PropertyType | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return matchesPropertyType(value, "datetime") ? "datetime" : "string";
}

export function matchesPropertyType(value: unknown, type: PropertyType): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "datetime":
      return typeof value === "string" && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
  }
}

/**
 * What stops an event from matching the organization's event types, or null when it matches.
 * Declared properties are optional and may be null, like nullable columns; undeclared ones are rejected.
 */
export function eventTypeViolation(
  event: { name: string; properties: Record<string, unknown> | null },
  types: ReadonlyMap<string, EventType>,
): string | null {
  const type = types.get(event.name);
  if (!type) return `"${event.name}" is not a defined event type.`;
  const declared = new Map(type.properties.map((property) => [property.key, property.type]));
  for (const [key, value] of Object.entries(event.properties ?? {})) {
    const expected = declared.get(key);
    if (!expected) return `"${event.name}" has no property "${key}".`;
    if (value !== null && !matchesPropertyType(value, expected)) {
      return `Property "${key}" of "${event.name}" must be ${PROPERTY_TYPE_META[expected].label.toLowerCase()}.`;
    }
  }
  return null;
}

/** Every declared property key across the event types, with its type when all of them agree on one. */
export function declaredProperties(types: readonly EventType[]): Map<string, PropertyType | null> {
  const keys = new Map<string, PropertyType | null>();
  for (const type of types) {
    for (const { key, type: valueType } of type.properties) {
      keys.set(key, keys.has(key) && keys.get(key) !== valueType ? null : valueType);
    }
  }
  return new Map([...keys].sort(([a], [b]) => a.localeCompare(b)));
}
