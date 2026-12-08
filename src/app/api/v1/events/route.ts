import { ingestEvents } from "@/application/use-cases/analytics";
import { authenticateApiKey } from "@/application/use-cases/api-keys";
import { recordApiRequest } from "@/application/use-cases/api-requests";
import type { RequestOutcome } from "@/domain/api-requests";
import type { ApiKey } from "@/domain/entities";
import { isDomainError, ValidationError } from "@/domain/errors";
import { container } from "@/infrastructure/container";
import { MemoryRateLimiter } from "@/infrastructure/rate-limit";

// 600 requests / minute per API key (each request may carry up to 100 events).
const limiter = new MemoryRateLimiter(600, 60_000);
const MAX_BODY_BYTES = 256 * 1024;

function error(status: number, code: string, message: string, extra?: Record<string, unknown>, headers?: HeadersInit) {
  return Response.json({ error: { code, message, ...extra } }, { status, headers });
}

/**
 * Event ingestion endpoint.
 *
 *   curl -X POST $APP_URL/api/v1/events \
 *     -H "Authorization: Bearer ak_..." -H "Content-Type: application/json" \
 *     -d '{"name":"signup","properties":{"plan":"pro"}}'
 */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const apiKey = await authenticateApiKey(container, token);
  if (!apiKey) return error(401, "unauthorized", "Missing or invalid API key.");

  // Every call made with a valid key is logged, accepted or not, for the API requests page.
  const started = Date.now();
  const { response, outcome, message, body, events = 0, accepted = 0 } = await handle(request, apiKey);
  await recordApiRequest(container, {
    organizationId: apiKey.organizationId,
    apiKeyId: apiKey.id,
    status: response.status,
    outcome,
    message: message ?? null,
    events,
    accepted,
    durationMs: Date.now() - started,
    body: body ?? null,
  });
  return response;
}

interface Handled {
  response: Response;
  outcome: RequestOutcome;
  message?: string;
  body?: string;
  events?: number;
  accepted?: number;
}

async function handle(request: Request, apiKey: ApiKey): Promise<Handled> {
  const rate = limiter.check(apiKey.id);
  const rateHeaders = { "X-RateLimit-Remaining": String(rate.remaining), "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)) };
  if (!rate.allowed) {
    const message = "Too many requests.";
    const retry = String(Math.ceil((rate.resetAt - Date.now()) / 1000));
    return { response: error(429, "rate_limited", message, undefined, { ...rateHeaders, "Retry-After": retry }), outcome: "rate_limited", message };
  }

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    const message = "Request body exceeds 256 KB.";
    return { response: error(413, "payload_too_large", message), outcome: "payload_too_large", message };
  }

  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
    const message = "Request body exceeds 256 KB.";
    return { response: error(413, "payload_too_large", message), outcome: "payload_too_large", message, body };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    const message = "Request body must be valid JSON.";
    return { response: error(400, "invalid_json", message), outcome: "invalid_json", message, body };
  }
  const events = payload !== null && typeof payload === "object" && "events" in payload && Array.isArray(payload.events) ? payload.events.length : 1;

  try {
    const result = await ingestEvents(container, apiKey, payload);
    return { response: Response.json(result, { status: 202, headers: rateHeaders }), outcome: "accepted", body, events, accepted: result.accepted };
  } catch (err) {
    if (err instanceof ValidationError) {
      return { response: error(400, "invalid_request", err.message, { fields: err.fieldErrors }), outcome: "invalid_request", message: err.message, body, events };
    }
    if (isDomainError(err) && err.code === "PLAN_LIMIT") {
      return { response: error(429, "quota_exceeded", err.message), outcome: "quota_exceeded", message: err.message, body, events };
    }
    container.logger.error("Event ingestion failed", { error: String(err), organizationId: apiKey.organizationId });
    return { response: error(500, "internal_error", "Something went wrong."), outcome: "internal_error", message: "Something went wrong.", body, events };
  }
}
