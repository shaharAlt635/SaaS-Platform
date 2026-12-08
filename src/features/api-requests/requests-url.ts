/** URL parameters of the API requests page, in the order they appear in links. */
const REQUESTS_PARAMS = ["result", "outcome", "key", "range", "page"] as const;

export type RequestsParams = { [Key in (typeof REQUESTS_PARAMS)[number]]?: string | number | null };

/** Link to the API requests page with these parameters; empty ones are left out. */
export function requestsHref(path: string, params: RequestsParams): string {
  const search = new URLSearchParams();
  for (const key of REQUESTS_PARAMS) {
    const value = params[key];
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.size ? `${path}?${search}` : path;
}
