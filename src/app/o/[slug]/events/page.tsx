import { ArrowLeft, ArrowRight, KeyRound, Rows3, SearchX, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/application/context";
import { EVENTS_PAGE_SIZE, type EventFilters, listEvents } from "@/application/use-cases/analytics";
import { RefreshButton } from "@/components/client";
import { EmptyState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EVENT_RANGE_LABELS } from "@/domain/analytics";
import { EventFilterBar, EventsTable } from "@/features/analytics/components/events";
import { eventsHref } from "@/features/analytics/events-url";
import { container } from "@/infrastructure/container";
import { formatNumber } from "@/lib/utils";
import { getOrgContext } from "@/server/session";

export const metadata: Metadata = { title: "Events" };

/** The filters in effect, each with the change that removes it. */
function activeFilters(filters: EventFilters): Array<{ label: string; remove: Partial<EventFilters> }> {
  const active: Array<{ label: string; remove: Partial<EventFilters> }> = [];
  if (filters.q) active.push({ label: `Search: “${filters.q}”`, remove: { q: null } });
  if (filters.name) active.push({ label: `Event: ${filters.name}`, remove: { name: null } });
  if (filters.user) active.push({ label: `User: ${filters.user}`, remove: { user: null } });
  if (filters.prop) {
    const label = filters.value ? `${filters.prop} = ${filters.value}` : `Has ${filters.prop}`;
    active.push({ label: `Property: ${label}`, remove: { prop: null, value: null } });
  }
  if (filters.range) active.push({ label: `Time: ${EVENT_RANGE_LABELS[filters.range]}`, remove: { range: null } });
  return active;
}

export default async function EventsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getOrgContext((await params).slug);
  const query = await searchParams;
  const page = await listEvents(container, ctx, query);
  const path = `/o/${ctx.organization.slug}/events`;
  const { filters } = page;
  const active = activeFilters(filters);

  // Position of this page in the results, carried in links for the "Showing 51–100" summary only.
  const requested = typeof query.at === "string" ? Number.parseInt(query.at, 10) : 0;
  const start = page.newerCursor === null || !Number.isSafeInteger(requested) ? 0 : Math.min(Math.max(requested, 0), Math.max(page.total - page.items.length, 0));
  const newestHref = page.newerCursor ? eventsHref(path, filters) : null;
  const newerHref = page.newerCursor
    ? eventsHref(path, { ...filters, cursor: page.newerCursor, dir: "newer", at: Math.max(start - EVENTS_PAGE_SIZE, 0) || null })
    : null;
  const olderHref = page.olderCursor ? eventsHref(path, { ...filters, cursor: page.olderCursor, at: start + page.items.length }) : null;
  const scope = filters.range ? `the ${EVENT_RANGE_LABELS[filters.range].toLowerCase()}` : `the last ${page.historyDays} days`;

  return (
    <>
      <PageHeader
        title="Events"
        description={`Every event your API keys have sent, newest first · ${page.historyDays} days of history on your plan.`}
        actions={<RefreshButton />}
      />

      <Card className="mb-4 p-4 sm:p-5">
        <EventFilterBar
          key={JSON.stringify(filters)}
          path={path}
          filters={filters}
          names={page.names}
          propertyKeys={page.propertyKeys}
          ranges={page.ranges}
          historyDays={page.historyDays}
        />
      </Card>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <p className="mr-1 text-muted-foreground" aria-live="polite">
          {page.items.length > 0 ? (
            <>
              Showing <span className="font-medium text-foreground tabular-nums">{formatNumber(start + 1)}–{formatNumber(start + page.items.length)}</span> of{" "}
            </>
          ) : null}
          <span className="font-medium text-foreground tabular-nums">{formatNumber(page.total)}</span> {active.length ? "matching " : ""}
          {page.total === 1 ? "event" : "events"} from {scope}
        </p>
        {active.length > 0 && (
          <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
            {active.map(({ label, remove }) => (
              <li key={label}>
                <Link
                  href={eventsHref(path, { ...filters, ...remove })}
                  aria-label={`Remove filter ${label}`}
                  className="inline-flex max-w-72 items-center gap-1 rounded-full border bg-card py-0.5 pr-1.5 pl-2.5 text-xs hover:border-primary/40 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
                >
                  <span className="truncate">{label}</span>
                  <X className="size-3.5 shrink-0" />
                </Link>
              </li>
            ))}
            <li>
              <Link href={path} className="px-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
                Clear all
              </Link>
            </li>
          </ul>
        )}
      </div>

      <Card className="overflow-hidden">
        {page.items.length > 0 ? (
          <EventsTable path={path} filters={filters} events={page.items} />
        ) : active.length > 0 ? (
          <EmptyState
            icon={SearchX}
            title="No events match these filters"
            description="Try a longer time range, or remove a filter above."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href={path}>Clear all filters</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={Rows3}
            title="No events yet"
            description="Send an event with an API key and it appears here — press Refresh to check."
            action={
              can(ctx, "api_keys:read") && (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/o/${ctx.organization.slug}/api-keys`}>
                    <KeyRound /> API keys
                  </Link>
                </Button>
              )
            }
          />
        )}
      </Card>

      {(newerHref || olderHref) && (
        <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center gap-2">
          {newestHref && (
            <Button asChild variant="outline" size="sm">
              <Link href={newestHref}>Newest</Link>
            </Button>
          )}
          {newerHref && (
            <Button asChild variant="outline" size="sm">
              <Link href={newerHref}>
                <ArrowLeft /> Newer
              </Link>
            </Button>
          )}
          {olderHref && (
            <Button asChild variant="outline" size="sm">
              <Link href={olderHref}>
                Older <ArrowRight />
              </Link>
            </Button>
          )}
        </nav>
      )}
    </>
  );
}
