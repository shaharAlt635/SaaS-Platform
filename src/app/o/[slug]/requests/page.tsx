import { CircleCheck, CircleX, KeyRound, Network, Percent, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/application/context";
import { listApiRequests } from "@/application/use-cases/api-requests";
import { RefreshButton } from "@/components/client";
import { AccessDenied, EmptyState, PageHeader, Pager, StatCard } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EVENT_RANGE_LABELS } from "@/domain/analytics";
import { REQUEST_OUTCOME_META, REQUEST_OUTCOMES } from "@/domain/api-requests";
import { OutcomeBadge, RequestFilterBar, RequestsTable } from "@/features/api-requests/components/requests";
import { requestsHref } from "@/features/api-requests/requests-url";
import { container } from "@/infrastructure/container";
import { formatNumber } from "@/lib/utils";
import { getOrgContext } from "@/server/session";

export const metadata: Metadata = { title: "API requests" };

export default async function ApiRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getOrgContext((await params).slug);
  if (!can(ctx, "api_keys:read")) return <AccessDenied title="API requests" />;
  const page = await listApiRequests(container, ctx, await searchParams);
  const path = `/o/${ctx.organization.slug}/requests`;
  const { filters, summary } = page;
  const filtered = Boolean(filters.result || filters.outcome || filters.key);
  const scope = filters.range ? `the ${EVENT_RANGE_LABELS[filters.range].toLowerCase()}` : `the last ${page.historyDays} days`;
  const start = (page.page - 1) * page.pageSize;
  const problems = REQUEST_OUTCOMES.filter((outcome) => outcome !== "accepted" && summary.outcomes[outcome] > 0);

  return (
    <>
      <PageHeader
        title="API requests"
        description="Every call your API keys made to the events API, and whether it was accepted or what went wrong."
        actions={<RefreshButton />}
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Requests" value={formatNumber(summary.total)} hint={`in ${scope}`} icon={Network} />
        <StatCard label="Accepted" value={formatNumber(summary.accepted)} hint="events stored" icon={CircleCheck} />
        <StatCard label="Rejected" value={formatNumber(summary.rejected)} hint="nothing stored" icon={CircleX} />
        <StatCard
          label="Success rate"
          value={summary.total ? `${((summary.accepted / summary.total) * 100).toFixed(summary.accepted === summary.total ? 0 : 1)}%` : "—"}
          hint="accepted ÷ requests"
          icon={Percent}
        />
      </div>

      {problems.length > 0 && (
        <ul aria-label="Problems" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <li className="text-muted-foreground">Problems:</li>
          {problems.map((outcome) => (
            <li key={outcome}>
              <Link
                href={requestsHref(path, { range: filters.range, outcome })}
                title={REQUEST_OUTCOME_META[outcome].description}
                aria-label={`${REQUEST_OUTCOME_META[outcome].label}: ${formatNumber(summary.outcomes[outcome])} — show only these`}
                className="inline-flex items-center gap-1.5 rounded-full border bg-card py-0.5 pr-2.5 pl-1 text-xs hover:border-primary/40 focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
              >
                <OutcomeBadge request={{ outcome, status: STATUS[outcome] }} />
                <span className="tabular-nums">{formatNumber(summary.outcomes[outcome])}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Card className="mb-4 p-4 sm:p-5">
        <RequestFilterBar path={path} filters={filters} keys={page.keys} ranges={page.ranges} historyDays={page.historyDays} />
      </Card>

      <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
        {page.items.length > 0 && (
          <>
            Showing{" "}
            <span className="font-medium text-foreground tabular-nums">
              {formatNumber(start + 1)}–{formatNumber(start + page.items.length)}
            </span>{" "}
            of{" "}
          </>
        )}
        <span className="font-medium text-foreground tabular-nums">{formatNumber(page.total)}</span> {filtered ? "matching " : ""}
        {page.total === 1 ? "request" : "requests"} from {scope}
        {filtered && (
          <>
            {" · "}
            <Link href={requestsHref(path, { range: filters.range })} className="text-foreground hover:underline">
              Clear filters
            </Link>
          </>
        )}
      </p>

      <Card className="overflow-hidden">
        {page.items.length > 0 ? (
          <RequestsTable requests={page.items} />
        ) : filtered ? (
          <EmptyState icon={SearchX} title="No requests match these filters" description="Try a longer time range, or clear the filters." />
        ) : (
          <EmptyState
            icon={Network}
            title="No requests yet"
            description="Calls to the events API made with one of your keys show up here, accepted or not — press Refresh to check."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href={`/o/${ctx.organization.slug}/api-keys`}>
                  <KeyRound /> API keys
                </Link>
              </Button>
            }
          />
        )}
      </Card>

      <Pager page={page.page} pageCount={page.pageCount} href={(n) => requestsHref(path, { ...filters, page: n === 1 ? null : n })} />
    </>
  );
}

/** The HTTP status each outcome is answered with. */
const STATUS = {
  accepted: 202,
  invalid_request: 400,
  invalid_json: 400,
  payload_too_large: 413,
  rate_limited: 429,
  quota_exceeded: 429,
  internal_error: 500,
} as const;
