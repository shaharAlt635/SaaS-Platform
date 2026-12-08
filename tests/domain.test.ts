import { describe, expect, it } from "vitest";
import { describeEventSort, eventSortParam, fillDailySeries, parseEventSort, percentChange, rangeWindows } from "@/domain/analytics";
import { billingPeriod, effectivePlan } from "@/domain/billing";
import { PlanLimitError } from "@/domain/errors";
import { declaredProperties, type EventType, eventTypeViolation, matchesPropertyType } from "@/domain/event-types";
import { csvCell, csvRow } from "@/lib/csv";
import { assertWithinLimit, remaining } from "@/domain/plans";
import { assignableRoles, canAssignRole, canManageMember, hasPermission } from "@/domain/rbac";
import { slugify } from "@/domain/slug";
import { eventTypeSchema, ingestPayloadSchema, parseInput, slugSchema } from "@/domain/validation";

describe("rbac", () => {
  it("grants billing management to owners only", () => {
    expect(hasPermission("OWNER", "billing:manage")).toBe(true);
    expect(hasPermission("ADMIN", "billing:manage")).toBe(false);
    expect(hasPermission("ADMIN", "billing:read")).toBe(true);
  });

  it("keeps viewers read-only", () => {
    expect(hasPermission("VIEWER", "analytics:read")).toBe(true);
    expect(hasPermission("VIEWER", "api_keys:read")).toBe(false);
    expect(hasPermission("VIEWER", "members:invite")).toBe(false);
  });

  it("prevents privilege escalation", () => {
    expect(canAssignRole("ADMIN", "OWNER")).toBe(false);
    expect(canAssignRole("ADMIN", "ADMIN")).toBe(true);
    expect(assignableRoles("MEMBER")).toEqual(["MEMBER", "VIEWER"]);
  });

  it("only lets actors manage members ranked below them, except owners", () => {
    expect(canManageMember("ADMIN", "MEMBER")).toBe(true);
    expect(canManageMember("ADMIN", "ADMIN")).toBe(false);
    expect(canManageMember("ADMIN", "OWNER")).toBe(false);
    expect(canManageMember("OWNER", "OWNER")).toBe(true);
  });
});

describe("plans & billing", () => {
  it("falls back to FREE unless the subscription is entitled", () => {
    expect(effectivePlan(null)).toBe("FREE");
    expect(effectivePlan({ plan: "PRO", status: "ACTIVE" })).toBe("PRO");
    expect(effectivePlan({ plan: "PRO", status: "PAST_DUE" })).toBe("PRO");
    expect(effectivePlan({ plan: "PRO", status: "CANCELED" })).toBe("FREE");
    expect(effectivePlan({ plan: "BUSINESS", status: "UNPAID" })).toBe("FREE");
  });

  it("enforces limits and treats null as unlimited", () => {
    expect(() => assertWithinLimit(3, 3, 1, "members")).toThrow(PlanLimitError);
    expect(() => assertWithinLimit(3, 2, 1, "members")).not.toThrow();
    expect(() => assertWithinLimit(null, 1e9, 1, "members")).not.toThrow();
    expect(remaining(null, 5)).toBeNull();
    expect(remaining(3, 5)).toBe(0);
  });

  it("formats billing periods in UTC", () => {
    expect(billingPeriod(new Date("2026-11-30T23:59:59Z"))).toBe("2026-11");
    expect(billingPeriod(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12");
  });
});

describe("analytics helpers", () => {
  it("builds back-to-back windows that include today", () => {
    const { current, previous } = rangeWindows(7, new Date("2026-11-20T15:00:00Z"));
    expect(current.to.toISOString()).toBe("2026-11-21T00:00:00.000Z");
    expect(current.from.toISOString()).toBe("2026-11-14T00:00:00.000Z");
    expect(previous.to).toEqual(current.from);
    expect(previous.from.toISOString()).toBe("2026-11-07T00:00:00.000Z");
  });

  it("fills missing days with zeros", () => {
    const { current } = rangeWindows(3, new Date("2026-11-20T10:00:00Z"));
    const series = fillDailySeries(current, [{ date: "2026-11-19", events: 5 }]);
    expect(series).toEqual([
      { date: "2026-11-18", events: 0 },
      { date: "2026-11-19", events: 5 },
      { date: "2026-11-20", events: 0 },
    ]);
  });

  it("computes percent change without dividing by zero", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(10, 0)).toBeNull();
  });
});

describe("validation", () => {
  it("slugifies names and rejects reserved slugs", () => {
    expect(slugify("  Ácme, Inc!  ")).toBe("acme-inc");
    expect(slugSchema.safeParse("dashboard").success).toBe(false);
    expect(slugSchema.safeParse("acme-inc").success).toBe(true);
  });

  it("accepts a single event or a batch", () => {
    expect(parseInput(ingestPayloadSchema, { name: "signup" }).events).toHaveLength(1);
    expect(parseInput(ingestPayloadSchema, { events: [{ name: "a" }, { name: "b" }] }).events).toHaveLength(2);
    expect(() => parseInput(ingestPayloadSchema, { events: [] })).toThrow();
    expect(() => parseInput(ingestPayloadSchema, { name: "bad\u0000name" })).toThrow(/control characters/);
    expect(() => parseInput(ingestPayloadSchema, { plan: "pro" })).toThrow(); // no name
  });

  it("accepts any event name and any JSON properties, keeping extra top-level fields as properties", () => {
    const [event] = parseInput(ingestPayloadSchema, {
      name: "Checkout → Completed!",
      plan: "pro",
      cart: { items: [{ sku: "A1", qty: 2 }], total: 19.99 },
      properties: { plan: "business", tags: ["a", "b"], note: null },
    }).events;
    expect(event).toEqual({
      name: "Checkout → Completed!",
      timestamp: undefined,
      properties: { plan: "business", cart: { items: [{ sku: "A1", qty: 2 }], total: 19.99 }, tags: ["a", "b"], note: null },
    });
    expect(parseInput(ingestPayloadSchema, { name: "bare" }).events[0]!.properties).toBeUndefined();
  });

  it("still bounds what one event can carry", () => {
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, i]));
    expect(() => parseInput(ingestPayloadSchema, { name: "x", properties: many })).toThrow(/At most 100 properties/);
    expect(() => parseInput(ingestPayloadSchema, { name: "x", properties: { blob: "a".repeat(40_000) } })).toThrow(/32 KB/);
    let deep: unknown = 1;
    for (let i = 0; i < 9; i++) deep = { deep };
    expect(() => parseInput(ingestPayloadSchema, { name: "x", properties: { deep } })).toThrow(/nested at most 8/);
  });

  it("validates event type definitions", () => {
    expect(parseInput(eventTypeSchema, { name: " signup ", description: "", properties: [{ key: "plan", type: "string" }] })).toEqual({
      name: "signup",
      description: null,
      properties: [{ key: "plan", type: "string" }],
    });
    expect(() => parseInput(eventTypeSchema, { name: "x", properties: [{ key: "a", type: "string" }, { key: "a", type: "number" }] })).toThrow(/only be used once/);
    expect(() => parseInput(eventTypeSchema, { name: "x", properties: [{ key: "a", type: "varchar" }] })).toThrow();
  });
});

describe("event types", () => {
  const type = (name: string, properties: EventType["properties"]): EventType => ({
    id: name,
    organizationId: "org",
    name,
    description: null,
    properties,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });

  it("checks values against property types", () => {
    expect(matchesPropertyType("x", "string")).toBe(true);
    expect(matchesPropertyType(1.5, "number")).toBe(true);
    expect(matchesPropertyType(1.5, "integer")).toBe(false);
    expect(matchesPropertyType(3, "integer")).toBe(true);
    expect(matchesPropertyType("true", "boolean")).toBe(false);
    expect(matchesPropertyType("2026-12-08T14:30:00Z", "datetime")).toBe(true);
    expect(matchesPropertyType("2026-12-08", "datetime")).toBe(true);
    expect(matchesPropertyType("next tuesday", "datetime")).toBe(false);
    expect(matchesPropertyType("2026-13-45", "datetime")).toBe(false);
    expect(matchesPropertyType({ a: 1 }, "object")).toBe(true);
    expect(matchesPropertyType([1], "object")).toBe(false);
    expect(matchesPropertyType([1], "array")).toBe(true);
  });

  it("explains why an event doesn't match the event types", () => {
    const types = new Map([["signup", type("signup", [{ key: "plan", type: "string" }, { key: "seats", type: "integer" }])]]);
    expect(eventTypeViolation({ name: "signup", properties: { plan: "pro", seats: 3 } }, types)).toBeNull();
    expect(eventTypeViolation({ name: "signup", properties: { plan: null } }, types)).toBeNull();
    expect(eventTypeViolation({ name: "signup", properties: null }, types)).toBeNull();
    expect(eventTypeViolation({ name: "login", properties: null }, types)).toBe('"login" is not a defined event type.');
    expect(eventTypeViolation({ name: "signup", properties: { coupon: "X" } }, types)).toBe('"signup" has no property "coupon".');
    expect(eventTypeViolation({ name: "signup", properties: { seats: "3" } }, types)).toBe('Property "seats" of "signup" must be integer.');
  });

  it("lists declared properties, with a type only where every event type agrees", () => {
    const types = [type("a", [{ key: "plan", type: "string" }, { key: "n", type: "number" }]), type("b", [{ key: "n", type: "integer" }, { key: "at", type: "datetime" }])];
    expect([...declaredProperties(types)]).toEqual([
      ["at", "datetime"],
      ["n", null],
      ["plan", "string"],
    ]);
  });
});

describe("event sorting", () => {
  it("reads sort parameters with sensible default directions", () => {
    expect(parseEventSort(undefined, undefined)).toEqual({ field: "received", direction: "desc" });
    expect(parseEventSort("name", undefined)).toEqual({ field: "name", direction: "asc" });
    expect(parseEventSort("p:amount", "desc")).toEqual({ field: "property", key: "amount", direction: "desc" });
    expect(parseEventSort("p:", undefined)).toEqual({ field: "received", direction: "desc" });
    expect(parseEventSort("bogus", "asc")).toEqual({ field: "received", direction: "asc" });
    expect(eventSortParam({ field: "property", key: "amount" })).toBe("p:amount");
    expect(eventSortParam({ field: "received" })).toBeNull();
    expect(describeEventSort({ field: "name", direction: "asc" })).toBe("Event name, a → z");
  });
});

describe("csv", () => {
  it("quotes cells and defuses spreadsheet formulas", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvCell(new Date("2026-12-08T00:00:00Z"))).toBe("2026-12-08T00:00:00.000Z");
    expect(csvRow(["a", 1, true])).toBe("a,1,true\r\n");
  });
});
