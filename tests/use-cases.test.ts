import { describe, expect, it } from "vitest";
import { EXPORT_MAX_ROWS, exportEvents, getEvent, ingestEvents, listEvents } from "@/application/use-cases/analytics";
import { authenticateApiKey, createApiKey, revokeApiKey } from "@/application/use-cases/api-keys";
import { listApiRequests, recordApiRequest } from "@/application/use-cases/api-requests";
import { handleBillingWebhook, startCheckout } from "@/application/use-cases/billing";
import { createEventType, deleteEventType, getEventSchema, setCustomEvents, updateEventType } from "@/application/use-cases/event-types";
import { acceptInvitation, inviteMember } from "@/application/use-cases/invitations";
import { changeMemberRole, removeMember } from "@/application/use-cases/members";
import { createOrganization, updateOrganization } from "@/application/use-cases/organizations";
import type { ProviderSubscription } from "@/application/ports";
import { ConflictError, ForbiddenError, NotFoundError, PlanLimitError, ValidationError } from "@/domain/errors";
import { createFakeDeps } from "./fakes";

function setup() {
  const fake = createFakeDeps();
  const owner = fake.addUser("Olivia");
  return { ...fake, owner };
}

describe("organizations", () => {
  it("creates an organization with the creator as owner and a unique slug", async () => {
    const { deps, owner, state } = setup();
    const first = await createOrganization(deps, owner, { name: "Acme Inc" });
    const second = await createOrganization(deps, owner, { name: "Acme Inc" });
    expect(first.slug).toBe("acme-inc");
    expect(second.slug).toMatch(/^acme-inc-[a-z0-9]+$/);
    expect(state.memberships.find((m) => m.organizationId === first.id)?.role).toBe("OWNER");
    expect(state.auditLogs.some((log) => log.action === "organization.created")).toBe(true);
  });

  it("rejects a taken slug on update and forbids members from editing", async () => {
    const { deps, owner, addOrg, join, ctxFor, addUser } = setup();
    await addOrg(owner, "taken");
    const org = await addOrg(owner, "mine");
    await expect(updateOrganization(deps, ctxFor(org, owner), { name: "Mine", slug: "taken" })).rejects.toBeInstanceOf(ValidationError);

    const member = addUser("Mike");
    join(org, member, "MEMBER");
    await expect(updateOrganization(deps, ctxFor(org, member), { name: "Hacked", slug: "mine" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("members", () => {
  it("lets an admin demote a member but not touch another admin", async () => {
    const { deps, owner, addOrg, addUser, join, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const admin = addUser("Ada");
    const otherAdmin = addUser("Alan");
    const member = addUser("Mia");
    join(org, admin, "ADMIN");
    const otherAdminMembership = join(org, otherAdmin, "ADMIN");
    const memberMembership = join(org, member, "MEMBER");

    await changeMemberRole(deps, ctxFor(org, admin), { membershipId: memberMembership.id, role: "VIEWER" });
    expect(state.memberships.find((m) => m.id === memberMembership.id)?.role).toBe("VIEWER");

    await expect(changeMemberRole(deps, ctxFor(org, admin), { membershipId: otherAdminMembership.id, role: "MEMBER" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(changeMemberRole(deps, ctxFor(org, admin), { membershipId: memberMembership.id, role: "OWNER" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("never leaves an organization without an owner", async () => {
    const { deps, owner, addOrg, addUser, join, ctxFor } = setup();
    const org = await addOrg(owner);
    const coOwner = addUser("Cora");
    const coOwnerMembership = join(org, coOwner, "OWNER");

    // With two owners, one can demote the other…
    await changeMemberRole(deps, ctxFor(org, owner), { membershipId: coOwnerMembership.id, role: "ADMIN" });
    // …but the last owner can't leave.
    await expect(removeMember(deps, ctxFor(org, owner), { id: ctxFor(org, owner).membership.id })).rejects.toBeInstanceOf(ConflictError);
  });

  it("allows anyone to leave, even without members:remove", async () => {
    const { deps, owner, addOrg, addUser, join, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const viewer = addUser("Vic");
    const membership = join(org, viewer, "VIEWER");
    await expect(removeMember(deps, ctxFor(org, viewer), { id: membership.id })).resolves.toEqual({ self: true });
    expect(state.memberships.some((m) => m.id === membership.id)).toBe(false);
  });
});

describe("invitations", () => {
  it("counts pending invitations against the seat limit", async () => {
    const { deps, owner, addOrg, ctxFor } = setup();
    const org = await addOrg(owner); // Free plan: 3 seats, owner uses 1
    const ctx = ctxFor(org, owner);
    await inviteMember(deps, ctx, { email: "a@example.com", role: "MEMBER" });
    await inviteMember(deps, ctx, { email: "b@example.com", role: "MEMBER" });
    // Re-sending an existing invite doesn't take another seat.
    await inviteMember(deps, ctx, { email: "a@example.com", role: "ADMIN" });
    await expect(inviteMember(deps, ctx, { email: "c@example.com", role: "MEMBER" })).rejects.toBeInstanceOf(PlanLimitError);
  });

  it("emails a link and only accepts it for the invited address", async () => {
    const { deps, owner, addOrg, addUser, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const { inviteUrl } = await inviteMember(deps, ctxFor(org, owner), { email: "Bob@Example.com", role: "ADMIN" });
    const token = inviteUrl.split("/").at(-1)!;
    expect(state.sentEmails[0]?.to).toBe("bob@example.com");

    const mallory = addUser("Mallory", "mallory@example.com");
    await expect(acceptInvitation(deps, mallory, token)).rejects.toBeInstanceOf(ForbiddenError);

    const bob = addUser("Bob", "bob@example.com");
    await acceptInvitation(deps, bob, token);
    expect(state.memberships.find((m) => m.userId === bob.userId)?.role).toBe("ADMIN");
    expect(state.invitations).toHaveLength(0);
  });

  it("stops members from inviting above their own role", async () => {
    const { deps, owner, addOrg, addUser, join, ctxFor } = setup();
    const org = await addOrg(owner);
    const admin = addUser("Ada");
    join(org, admin, "ADMIN");
    await expect(inviteMember(deps, ctxFor(org, admin), { email: "x@example.com", role: "OWNER" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("api keys & ingestion", () => {
  it("stores only a hash, authenticates the secret, and rejects revoked keys", async () => {
    const { deps, owner, addOrg, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { secret, apiKey } = await createApiKey(deps, ctx, { name: "Backend" });

    expect(secret.startsWith("ak_")).toBe(true);
    expect(JSON.stringify(state.apiKeys)).not.toContain(secret);
    expect((await authenticateApiKey(deps, secret))?.id).toBe(apiKey.id);
    expect(await authenticateApiKey(deps, "ak_wrong")).toBeNull();

    await revokeApiKey(deps, ctx, { id: apiKey.id });
    expect(await authenticateApiKey(deps, secret)).toBeNull();
  });

  it("enforces the monthly event quota and clamps future timestamps", async () => {
    const { deps, owner, addOrg, ctxFor, now, state } = setup();
    const org = await addOrg(owner);
    const { apiKey } = await createApiKey(deps, ctxFor(org, owner), { name: "Backend" });

    await ingestEvents(deps, apiKey, { name: "signup", timestamp: new Date(now.getTime() + 86_400_000).toISOString() });
    expect(state.events[0]?.occurredAt).toEqual(now);

    await deps.analytics.ingest(org.id, Array.from({ length: 9_999 }, () => ({ name: "x", properties: null, occurredAt: now })), "2026-11");
    await expect(ingestEvents(deps, apiKey, { name: "one_too_many" })).rejects.toBeInstanceOf(PlanLimitError);
  });
});

describe("billing", () => {
  const providerSub = (overrides: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
    id: "sub_1",
    customerId: "cus_1",
    organizationId: null,
    priceId: "price_PRO_MONTH",
    status: "ACTIVE",
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    trialEnd: null,
    ...overrides,
  });

  it("offers a trial on first checkout and requires the owner", async () => {
    const { deps, owner, addOrg, addUser, join, ctxFor } = setup();
    const org = await addOrg(owner);
    const url = await startCheckout(deps, ctxFor(org, owner), { plan: "PRO", interval: "MONTH" });
    expect(url).toContain("trial=14");

    const admin = addUser("Ada");
    join(org, admin, "ADMIN");
    await expect(startCheckout(deps, ctxFor(org, admin), { plan: "PRO", interval: "MONTH" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("syncs subscriptions idempotently", async () => {
    const { deps, owner, addOrg, state } = setup();
    const org = await addOrg(owner);
    const event = { id: "evt_1", type: "customer.subscription.updated", subscription: providerSub({ organizationId: org.id }) };
    state.webhookQueue.push(event, event);

    expect(await handleBillingWebhook(deps, "{}", "sig")).toBe("processed");
    expect(await handleBillingWebhook(deps, "{}", "sig")).toBe("duplicate");
    expect(state.subscriptions).toHaveLength(1);
    expect(state.subscriptions[0]?.plan).toBe("PRO");
    expect(state.organizations.find((o) => o.id === org.id)?.stripeCustomerId).toBe("cus_1");
  });

  it("ignores a stale canceled subscription that would overwrite an active one", async () => {
    const { deps, owner, addOrg, state } = setup();
    const org = await addOrg(owner);
    state.webhookQueue.push(
      { id: "evt_new", type: "customer.subscription.created", subscription: providerSub({ id: "sub_new", organizationId: org.id, priceId: "price_BUSINESS_YEAR" }) },
      { id: "evt_old", type: "customer.subscription.deleted", subscription: providerSub({ id: "sub_old", organizationId: org.id, status: "CANCELED" }) },
    );
    await handleBillingWebhook(deps, "{}", "sig");
    expect(await handleBillingWebhook(deps, "{}", "sig")).toBe("ignored");
    expect(state.subscriptions[0]).toMatchObject({ stripeSubscriptionId: "sub_new", plan: "BUSINESS", interval: "YEAR", status: "ACTIVE" });
  });

  it("fails loudly on unknown prices so the provider retries", async () => {
    const { deps, owner, addOrg, state } = setup();
    const org = await addOrg(owner);
    state.webhookQueue.push({ id: "evt_x", type: "customer.subscription.updated", subscription: providerSub({ organizationId: org.id, priceId: "price_unknown" }) });
    await expect(handleBillingWebhook(deps, "{}", "sig")).rejects.toThrow(/unknown price/);
    expect(state.processedEvents.has("evt_x")).toBe(false);
  });
});

describe("event explorer", () => {
  it("lists events newest first, filters by name and pages", async () => {
    const { deps, owner, addOrg, ctxFor } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await ingestEvents(deps, apiKey, { events: Array.from({ length: 60 }, (_, i) => ({ name: i % 2 ? "signup" : "page_view" })) });
    await ingestEvents(deps, apiKey, { name: "my_test", properties: { plan: "pro" } });

    const first = await listEvents(deps, ctx);
    expect(first.items).toHaveLength(50);
    expect(first.items[0]).toMatchObject({ name: "my_test", properties: { plan: "pro" } });
    expect(first.names).toEqual(["my_test", "page_view", "signup"]);

    expect(first).toMatchObject({ total: 61, page: 1, pageCount: 2, pageSize: 50 });

    const second = await listEvents(deps, ctx, { page: "2" });
    expect(second.items).toHaveLength(11);
    expect(second.page).toBe(2);
    expect(new Set([...first.items, ...second.items].map((e) => e.id)).size).toBe(61);

    // A page past the end shows the last page.
    const beyond = await listEvents(deps, ctx, { page: "99" });
    expect(beyond.page).toBe(2);
    expect(beyond.items.map((e) => e.id)).toEqual(second.items.map((e) => e.id));

    const filtered = await listEvents(deps, ctx, { name: "signup" });
    expect(filtered.items.every((e) => e.name === "signup")).toBe(true);
    expect(filtered.items).toHaveLength(30);
  });

  it("only shows events within the plan's history window and ignores junk query params", async () => {
    const { deps, owner, addOrg, ctxFor, state, now } = setup();
    const org = await addOrg(owner); // Free plan: 7 days
    const old = new Date(now.getTime() - 8 * 86_400_000);
    state.events.push({ id: "old", organizationId: org.id, name: "ancient", properties: null, occurredAt: old, receivedAt: old });

    const page = await listEvents(deps, ctxFor(org, owner), { name: { $ne: null }, page: "x", q: ["a", "b"], order: "sideways", sort: 7, range: "90d", value: "x" });
    expect(page.historyDays).toBe(7);
    expect(page.items).toHaveLength(0);
    expect(page.total).toBe(0);
    expect(page.names).toEqual([]);
    // 90 days is beyond the Free plan's history, and a value means nothing without a property.
    expect(page.ranges).toEqual(["1h", "24h"]);
    expect(page.filters).toEqual({ q: null, name: null, prop: null, value: null, range: null });
    expect(page.sort).toEqual({ field: "received", direction: "desc" });
    expect(page.page).toBe(1);
  });

  it("combines search, property, and time filters", async () => {
    const { deps, owner, addOrg, ctxFor, state, now } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const twoHoursAgo = new Date(now.getTime() - 2 * 3_600_000);
    state.events.push({ id: "earlier", organizationId: org.id, name: "signup", properties: { who: "carol" }, occurredAt: twoHoursAgo, receivedAt: twoHoursAgo });
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await ingestEvents(deps, apiKey, {
      events: [
        { name: "page_view", properties: { who: "alice", path: "/pricing", plan: "pro" } },
        { name: "page_view", properties: { who: "bob", path: "/docs", visits: 3 } },
        { name: "signup", properties: { who: "alice", plan: "free" } },
      ],
    });
    const find = async (input: Record<string, unknown>) => (await listEvents(deps, ctx, input)).items.map((e) => `${e.name}:${e.properties?.who}`);

    expect(await find({ prop: "who", value: "alice" })).toEqual(["signup:alice", "page_view:alice"]);
    expect(await find({ q: "PRICING" })).toEqual(["page_view:alice"]);
    expect(await find({ prop: "plan" })).toEqual(["signup:alice", "page_view:alice"]);
    expect(await find({ prop: "plan", value: "pro" })).toEqual(["page_view:alice"]);
    expect(await find({ prop: "visits", value: "3" })).toEqual(["page_view:bob"]);
    expect(await find({ name: "signup" })).toEqual(["signup:alice", "signup:carol"]);
    expect(await find({ name: "signup", range: "1h" })).toEqual(["signup:alice"]);

    const page = await listEvents(deps, ctx, { q: "alice", prop: "plan", value: "free", range: "24h" });
    expect(page.total).toBe(1);
    expect(page.filters).toEqual({ q: "alice", name: null, prop: "plan", value: "free", range: "24h" });
    expect(page.properties).toEqual([
      { key: "path", type: null },
      { key: "plan", type: null },
      { key: "visits", type: null },
      { key: "who", type: null },
    ]);
  });

  it("sorts by any column or property, with missing values last", async () => {
    const { deps, owner, addOrg, ctxFor } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await ingestEvents(deps, apiKey, {
      events: [
        { name: "purchase", properties: { who: "bob", amount: 9 } },
        { name: "login", properties: { who: "carol" } },
        { name: "purchase", properties: { who: "alice", amount: 120 } },
        { name: "purchase", properties: { amount: 30 } },
      ],
    });
    const order = async (input: Record<string, unknown>) => (await listEvents(deps, ctx, input)).items.map((e) => e.properties?.who ?? "anon");

    expect(await order({})).toEqual(["anon", "alice", "carol", "bob"]);
    expect(await order({ order: "asc" })).toEqual(["bob", "carol", "alice", "anon"]);
    expect(await order({ sort: "p:amount", order: "desc" })).toEqual(["alice", "anon", "bob", "carol"]);
    expect(await order({ sort: "p:amount" })).toEqual(["bob", "anon", "alice", "carol"]);
    expect(await order({ sort: "name", name: "purchase", order: "desc" })).toEqual(["anon", "alice", "bob"]);
    expect((await listEvents(deps, ctx, { sort: "p:amount", order: "desc" })).sort).toEqual({ field: "property", key: "amount", direction: "desc" });
  });

  it("with custom types off, shows only defined event types and offers their properties", async () => {
    const { deps, owner, addOrg, ctxFor } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await ingestEvents(deps, apiKey, { events: [{ name: "signup", properties: { plan: "pro" } }, { name: "legacy_event", properties: { old: true } }] });
    await createEventType(deps, ctx, { name: "signup", properties: [{ key: "plan", type: "string" }, { key: "seats", type: "integer" }] });

    const all = await listEvents(deps, ctx);
    expect(all.customEvents).toBe(true);
    expect(all.names).toEqual(["legacy_event", "signup"]);

    await setCustomEvents(deps, ctx, { enabled: false });
    const defined = await listEvents(deps, ctx);
    expect(defined.customEvents).toBe(false);
    expect(defined.items.map((e) => e.name)).toEqual(["signup"]);
    expect(defined.total).toBe(1);
    expect(defined.names).toEqual(["signup"]);
    expect(defined.properties).toEqual([
      { key: "plan", type: "string" },
      { key: "seats", type: "integer" },
    ]);
  });
});

describe("event types", () => {
  it("are defined, renamed and deleted by admins, with an audit trail", async () => {
    const { deps, owner, addOrg, ctxFor, addUser, state } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);

    const signup = await createEventType(deps, ctx, { name: "signup", description: "A new account", properties: [{ key: "plan", type: "string" }] });
    expect(signup).toMatchObject({ name: "signup", description: "A new account", properties: [{ key: "plan", type: "string" }] });
    await expect(createEventType(deps, ctx, { name: "signup", properties: [] })).rejects.toBeInstanceOf(ConflictError);

    const renamed = await updateEventType(deps, ctx, { id: signup.id, name: "sign_up", properties: [{ key: "plan", type: "string" }, { key: "trial", type: "boolean" }] });
    expect(renamed).toMatchObject({ name: "sign_up", description: null });
    expect((await getEventSchema(deps, ctx)).types.map((t) => t.name)).toEqual(["sign_up"]);

    // Event types of another organization are out of reach.
    const otherOwner = await addUser("Other");
    const other = await addOrg(otherOwner, "Other Org");
    await expect(deleteEventType(deps, ctxFor(other, otherOwner), { id: signup.id })).rejects.toBeInstanceOf(NotFoundError);

    await deleteEventType(deps, ctx, { id: signup.id });
    expect(state.eventTypes).toHaveLength(0);
    expect(state.auditLogs.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["event_type.created", "event_type.updated", "event_type.deleted"]),
    );
  });

  it("can't turn custom types off without an event type, nor delete the last one while off", async () => {
    const { deps, owner, addOrg, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    await expect(setCustomEvents(deps, ctx, { enabled: false })).rejects.toThrow(/at least one event type/);

    const only = await createEventType(deps, ctx, { name: "signup", properties: [] });
    await setCustomEvents(deps, ctx, { enabled: false });
    await expect(deleteEventType(deps, ctx, { id: only.id })).rejects.toThrow(/Turn on custom types first/);
    await setCustomEvents(deps, ctx, { enabled: true });
    await deleteEventType(deps, ctx, { id: only.id });
    expect(state.auditLogs.filter((entry) => entry.action === "event_types.custom_changed").map((entry) => entry.metadata)).toEqual([
      { enabled: false },
      { enabled: true },
    ]);
  });

  it("report the event names received that no event type defines", async () => {
    const { deps, owner, addOrg, ctxFor } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await ingestEvents(deps, apiKey, { events: [{ name: "signup" }, { name: "login" }, { name: "purchase" }] });
    await createEventType(deps, ctx, { name: "signup", properties: [] });
    expect((await getEventSchema(deps, ctx)).undefinedNames).toEqual(["login", "purchase"]);
  });
});

describe("ingestion and event types", () => {
  it("accepts any event while custom types are on", async () => {
    const { deps, owner, addOrg, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const { apiKey } = await createApiKey(deps, ctxFor(org, owner), { name: "Backend" });
    await ingestEvents(deps, apiKey, { name: "Anything At All", customer: { tier: "gold", tags: ["vip"] } });
    expect(state.events.at(-1)).toMatchObject({ name: "Anything At All", properties: { customer: { tier: "gold", tags: ["vip"] } } });
  });

  it("with custom types off, rejects the whole batch when any event doesn't match its type", async () => {
    const { deps, owner, addOrg, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await createEventType(deps, ctx, {
      name: "purchase",
      properties: [
        { key: "amount", type: "number" },
        { key: "at", type: "datetime" },
        { key: "items", type: "array" },
      ],
    });
    await setCustomEvents(deps, ctx, { enabled: false });

    await ingestEvents(deps, apiKey, { name: "purchase", properties: { amount: 19.5, at: "2026-12-08T10:00:00Z", items: ["a"] } });
    await ingestEvents(deps, apiKey, { name: "purchase", amount: 5 }); // top-level fields are properties too
    expect(state.events).toHaveLength(2);

    await expect(ingestEvents(deps, apiKey, { name: "signup" })).rejects.toThrow('"signup" is not a defined event type. Custom types are off');
    await expect(ingestEvents(deps, apiKey, { name: "purchase", properties: { coupon: "X" } })).rejects.toThrow('"purchase" has no property "coupon".');
    await expect(
      ingestEvents(deps, apiKey, { events: [{ name: "purchase", properties: { amount: 1 } }, { name: "purchase", properties: { amount: "1" } }] }),
    ).rejects.toThrow('Event 2: Property "amount" of "purchase" must be number.');
    await expect(ingestEvents(deps, apiKey, { name: "signup" })).rejects.toBeInstanceOf(ValidationError);
    expect(state.events).toHaveLength(2);
  });
});

describe("event page", () => {
  it("shows one event with its type and the latest of its name, and nothing from other organizations", async () => {
    const { deps, owner, addOrg, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await createEventType(deps, ctx, { name: "purchase", properties: [{ key: "amount", type: "number" }] });
    await ingestEvents(deps, apiKey, { events: [{ name: "page_view" }, { name: "purchase", properties: { amount: 5 } }] });
    await ingestEvents(deps, apiKey, { name: "purchase", properties: { amount: 7 } });
    const purchase = state.events.find((e) => e.name === "purchase")!;

    const view = await getEvent(deps, ctx, purchase.id);
    expect(view.event).toMatchObject({ id: purchase.id, name: "purchase", properties: { amount: 5 } });
    expect(view.eventType?.name).toBe("purchase");
    expect(view.sameName.total).toBe(2);
    expect(view.sameName.items.map((e) => e.properties?.amount)).toEqual([7, 5]);

    const other = await addOrg(owner);
    await expect(getEvent(deps, ctxFor(other, owner), purchase.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getEvent(deps, ctx, "missing")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("API request log", () => {
  it("lists requests newest first with a summary, filters and truncated bodies", async () => {
    const { deps, owner, addOrg, ctxFor } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    const base = { organizationId: org.id, apiKeyId: apiKey.id, message: null, events: 1, accepted: 0, durationMs: 3, body: null };
    await recordApiRequest(deps, { ...base, status: 202, outcome: "accepted", accepted: 1, body: "x".repeat(10_000) });
    await recordApiRequest(deps, { ...base, status: 400, outcome: "invalid_json", message: "Request body must be valid JSON." });
    await recordApiRequest(deps, { ...base, status: 429, outcome: "rate_limited" });

    const all = await listApiRequests(deps, ctx);
    expect(all.items.map((r) => r.outcome)).toEqual(["rate_limited", "invalid_json", "accepted"]);
    expect(all.items[2]!.body).toHaveLength(4096);
    expect(all.items[0]!.apiKey).toEqual({ id: apiKey.id, name: "Backend", prefix: apiKey.prefix });
    expect(all.summary).toMatchObject({ total: 3, accepted: 1, rejected: 2 });

    expect((await listApiRequests(deps, ctx, { result: "rejected" })).total).toBe(2);
    const json = await listApiRequests(deps, ctx, { outcome: "invalid_json" });
    expect(json.items.map((r) => r.message)).toEqual(["Request body must be valid JSON."]);
    expect(json.summary.total).toBe(3); // the summary ignores filters
    expect((await listApiRequests(deps, ctx, { key: "someone-elses-key" })).filters.key).toBeNull();
  });

  it("never lets a logging failure break the request", async () => {
    const { deps } = setup();
    deps.apiRequests.record = async () => {
      throw new Error("db down");
    };
    await expect(
      recordApiRequest(deps, { organizationId: "o", apiKeyId: null, status: 202, outcome: "accepted", message: null, events: 1, accepted: 1, durationMs: 1, body: null }),
    ).resolves.toBeUndefined();
  });
});

describe("event export", () => {
  it("exports what the explorer shows: same filters, in the chosen sort", async () => {
    const { deps, owner, addOrg, ctxFor, state } = setup();
    const org = await addOrg(owner);
    const ctx = ctxFor(org, owner);
    const { apiKey } = await createApiKey(deps, ctx, { name: "Backend" });
    await ingestEvents(deps, apiKey, {
      events: [
        { name: "purchase", properties: { who: "a", amount: 30, currency: "USD" } },
        { name: "purchase", properties: { who: "b", amount: 10 } },
        { name: "page_view", properties: { who: "c", path: "/" } },
      ],
    });
    const rows = async (input: Record<string, unknown>) => {
      const result = await exportEvents(deps, ctx, input);
      const exported = [];
      for await (const batch of result.batches()) exported.push(...batch);
      return { result, users: exported.map((e) => e.properties?.who) };
    };

    const sorted = await rows({ format: "json", name: "purchase", sort: "p:amount" });
    expect(sorted.result).toMatchObject({ format: "json", rows: 2, propertyKeys: ["amount", "currency", "path", "who"] });
    expect(sorted.users).toEqual(["b", "a"]);
    expect((await rows({ name: "purchase" })).users).toEqual(["b", "a"]); // newest first
    expect((await rows({ format: "xlsx" })).result.format).toBe("csv");
    expect(EXPORT_MAX_ROWS).toBe(100_000);
    expect(state.auditLogs.filter((entry) => entry.action === "events.exported").map((entry) => entry.metadata)).toEqual([
      { format: "json", rows: 2 },
      { format: "csv", rows: 2 },
      { format: "csv", rows: 3 },
    ]);
  });
});
