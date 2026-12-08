import { EVENT_RANGE_MS, EVENT_RANGES, type EventRange } from "@/domain/analytics";
import { type ApiRequestEntry, type ApiRequestFilter, MAX_LOGGED_BODY_LENGTH, type NewApiRequest, REQUEST_OUTCOMES, type RequestOutcome } from "@/domain/api-requests";
import { HISTORY_DAYS } from "@/domain/plans";
import { apiRequestsQuerySchema } from "@/domain/validation";
import { authorize, type OrgContext } from "../context";
import type { Dependencies } from "../ports";
import { getOrganizationPlan } from "./billing";

export const API_REQUESTS_PAGE_SIZE = 50;
const DAY_MS = 86_400_000;

/** Logs one events API call. Logging never fails the request it describes. */
export async function recordApiRequest(deps: Pick<Dependencies, "apiRequests" | "logger">, entry: NewApiRequest): Promise<void> {
  try {
    await deps.apiRequests.record({ ...entry, body: entry.body?.slice(0, MAX_LOGGED_BODY_LENGTH) ?? null });
  } catch (error) {
    deps.logger.error("Failed to log API request", { organizationId: entry.organizationId, error: String(error) });
  }
}

export interface ApiRequestFilters {
  result: "accepted" | "rejected" | null;
  outcome: RequestOutcome | null;
  key: string | null;
  range: EventRange | null;
}

export interface ApiRequestsPage {
  items: ApiRequestEntry[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  filters: ApiRequestFilters;
  /** Every request in the time range, by outcome, ignoring the other filters. */
  summary: { total: number; accepted: number; rejected: number; outcomes: Record<RequestOutcome, number> };
  keys: Array<{ id: string; name: string; prefix: string; revoked: boolean }>;
  ranges: EventRange[];
  historyDays: number;
}

/** The request log, newest first, within the plan's history window. */
export async function listApiRequests(
  deps: Pick<Dependencies, "apiRequests" | "apiKeys" | "subscriptions" | "clock">,
  ctx: OrgContext,
  input: Record<string, unknown> = {},
): Promise<ApiRequestsPage> {
  authorize(ctx, "api_keys:read");
  const query = apiRequestsQuerySchema.parse(input);
  const organizationId = ctx.organization.id;
  const [plan, keys] = await Promise.all([getOrganizationPlan(deps, organizationId), deps.apiKeys.list(organizationId)]);
  const historyDays = HISTORY_DAYS[plan];
  const now = deps.clock().getTime();
  const ranges = EVENT_RANGES.filter((range) => EVENT_RANGE_MS[range] < historyDays * DAY_MS);
  const range = query.range && ranges.includes(query.range) ? query.range : null;
  const since = new Date(now - (range ? EVENT_RANGE_MS[range] : historyDays * DAY_MS));
  // Only this organization's keys can be filtered on.
  const key = query.key && keys.some((k) => k.id === query.key) ? query.key : null;
  const filter: ApiRequestFilter = { result: query.result, outcome: query.outcome, apiKeyId: key ?? undefined };

  const pageOf = (page: number) => deps.apiRequests.list(organizationId, { since, filter, limit: API_REQUESTS_PAGE_SIZE, offset: (page - 1) * API_REQUESTS_PAGE_SIZE });
  const requested = query.page ?? 1;
  const [total, firstTry, outcomeCounts] = await Promise.all([
    deps.apiRequests.count(organizationId, { since, filter }),
    pageOf(requested),
    deps.apiRequests.outcomes(organizationId, since),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / API_REQUESTS_PAGE_SIZE));
  const page = Math.min(requested, pageCount);

  const outcomes = Object.fromEntries(REQUEST_OUTCOMES.map((outcome) => [outcome, 0])) as Record<RequestOutcome, number>;
  for (const { outcome, count } of outcomeCounts) outcomes[outcome] += count;
  const all = Object.values(outcomes).reduce((sum, count) => sum + count, 0);

  return {
    items: page === requested ? firstTry : await pageOf(page),
    total,
    page,
    pageCount,
    pageSize: API_REQUESTS_PAGE_SIZE,
    filters: { result: query.result ?? null, outcome: query.outcome ?? null, key, range },
    summary: { total: all, accepted: outcomes.accepted, rejected: all - outcomes.accepted, outcomes },
    keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, revoked: k.revokedAt !== null })),
    ranges,
    historyDays,
  };
}
