/** URL parameters of the events page (and its export), in the order they appear in links. */
const EVENTS_PARAMS = ["q", "name", "prop", "value", "range", "sort", "order", "page", "format"] as const;

export type EventsParams = { [Key in (typeof EVENTS_PARAMS)[number]]?: string | number | null };

/** Link to the events page with these parameters; empty ones are left out. */
export function eventsHref(path: string, params: EventsParams): string {
  const search = new URLSearchParams();
  for (const key of EVENTS_PARAMS) {
    const value = params[key];
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.size ? `${path}?${search}` : path;
}

/**
 * A property value as text the property filter can match exactly, or null for values it can't
 * (objects, arrays, null), which are filtered by key only.
 */
export function filterableValue(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : null;
}
