/**
 * The request log: every call to the events API made with an organization's key, and its outcome.
 */

export const REQUEST_OUTCOMES = [
  "accepted",
  "invalid_request",
  "invalid_json",
  "payload_too_large",
  "rate_limited",
  "quota_exceeded",
  "internal_error",
] as const;
export type RequestOutcome = (typeof REQUEST_OUTCOMES)[number];

export const REQUEST_OUTCOME_META: Readonly<Record<RequestOutcome, { label: string; description: string; tone: "success" | "warning" | "destructive" }>> = {
  accepted: { label: "Accepted", description: "The events were stored.", tone: "success" },
  invalid_request: {
    label: "Invalid events",
    description: "The payload didn't validate, or (with custom types off) an event didn't match its event type.",
    tone: "destructive",
  },
  invalid_json: { label: "Invalid JSON", description: "The request body wasn't valid JSON.", tone: "destructive" },
  payload_too_large: { label: "Too large", description: "The request body was over 256 KB.", tone: "destructive" },
  rate_limited: { label: "Rate limited", description: "More than 600 requests in a minute with this key.", tone: "warning" },
  quota_exceeded: { label: "Quota reached", description: "The plan's monthly event quota is used up.", tone: "warning" },
  internal_error: { label: "Server error", description: "Something failed on our side; the events weren't stored.", tone: "destructive" },
};

export function isRequestOutcome(value: unknown): value is RequestOutcome {
  return typeof value === "string" && (REQUEST_OUTCOMES as readonly string[]).includes(value);
}

/** Only the start of each request body is kept. */
export const MAX_LOGGED_BODY_LENGTH = 4_096;

export interface ApiRequestEntry {
  id: string;
  organizationId: string;
  apiKey: { id: string; name: string; prefix: string } | null;
  status: number;
  outcome: RequestOutcome;
  message: string | null;
  /** Events in the payload, and how many were stored. */
  events: number;
  accepted: number;
  durationMs: number;
  body: string | null;
  createdAt: Date;
}

export type NewApiRequest = Omit<ApiRequestEntry, "id" | "apiKey" | "createdAt"> & { apiKeyId: string | null };

export interface ApiRequestFilter {
  /** Accepted requests, or every other outcome. */
  result?: "accepted" | "rejected";
  outcome?: RequestOutcome;
  apiKeyId?: string;
}
