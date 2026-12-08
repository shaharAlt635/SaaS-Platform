import { KeyRound, Rows3, SearchX, Shapes, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/application/context";
import { type EventFilters, listEvents } from "@/application/use-cases/analytics";
import { RefreshButton } from "@/components/client";
import { EmptyState, PageHeader, Pager } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { defaultSortDirection, describeEventSort, EVENT_RANGE_LABELS, eventSortParam, isDefaultEventSort } from "@/domain/analytics";
import { EventFilterBar, EventSortControl, EventsTable, ExportEventsDialog } from "@/features/analytics/components/events";
import { type EventsParams, eventsHref } from "@/features/analytics/events-url";
import { container } from "@/infrastructure/container";
import { formatNumber } from "@/lib/utils";
import { getOrgContext } from "@/server/session";

export const metadata: Metadata = { title: "Events" };

/** The filters in effect, each with the change that removes it. */
function activeFilters(filters: EventFilters): Array<{ label: string; remove: EventsParams }> {
  const active: Array<{ label: string; remove: EventsParams }> = [];
  if (filters.q) active.push({ label: `Search: “${filters.q}”`, remove: { q: null } });
  if (filters.name) active.push({ label: `Event: ${filters.name}`, remove: { name: null } });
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
  const page = await listEvents(container, ctx, await searchParams);
  const path = `/o/${ctx.organization.slug}/events`;
  const { filters, sort } = page;
  const active = activeFilters(filters);

  // The view as URL parameters; links change one thing and keep the rest.
  const sorting: EventsParams = {
    sort: eventSortParam(sort),
    order: sort.direction === defaultSortDirection(sort.field) ? null : sort.direction,
  };
  const current: EventsParams = { ...filters, ...sorting };
  const pageHref = (n: number) => eventsHref(path, { ...current, page: n === 1 ? null : n });
  const start = (page.page - 1) * page.pageSize;
  const scope = filters.range ? `the ${EVENT_RANGE_LABELS[filters.range].toLowerCase()}` : `the last ${page.historyDays} days`;

  return (
    <>
      <PageHeader
        title="Events"
        description={`Every event your API keys have sent · ${page.historyDays} days of history on your plan.`}
        actions={
          <>
            <ExportEventsDialog
              path={path}
              current={current}
              total={page.total}
              limit={page.exportLimit}
              activeFilters={active.map((filter) => filter.label)}
              sortDescription={describeEventSort(sort)}
              customSort={!isDefaultEventSort(sort)}
            />
            <RefreshButton />
          </>
        }
      />

      {!page.customEvents && (
        <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/30 px-4 py-2.5 text-sm text-muted-foreground">
          <Shapes className="size-4 shrink-0" aria-hidden />
          Custom types are off: only your {page.names.length} defined event type{page.names.length === 1 ? " is" : "s are"} shown, filtered and sorted
          by their properties.
          {can(ctx, "api_keys:read") && (
            <Link href={`/o/${ctx.organization.slug}/api-keys#event-types`} className="font-medium text-foreground hover:underline">
              Manage event types
            </Link>
          )}
        </p>
      )}

      <Card className="mb-4 p-4 sm:p-5">
        <EventFilterBar
          key={JSON.stringify(filters)}
          path={path}
          current={current}
          filters={filters}
          names={page.names}
          properties={page.properties}
          ranges={page.ranges}
          historyDays={page.historyDays}
        />
      </Card>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p className="mr-1 text-muted-foreground" aria-live="polite">
            {page.items.length > 0 ? (
              <>
                Showing{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {formatNumber(start + 1)}–{formatNumber(start + page.items.length)}
                </span>{" "}
                of{" "}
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
                    href={eventsHref(path, { ...current, ...remove })}
                    aria-label={`Remove filter ${label}`}
                    className="inline-flex max-w-72 items-center gap-1 rounded-full border bg-card py-0.5 pr-1.5 pl-2.5 text-xs hover:border-primary/40 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
                  >
                    <span className="truncate">{label}</span>
                    <X className="size-3.5 shrink-0" />
                  </Link>
                </li>
              ))}
              <li>
                <Link href={eventsHref(path, sorting)} className="px-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
                  Clear all
                </Link>
              </li>
            </ul>
          )}
        </div>
        <EventSortControl key={JSON.stringify(sorting)} path={path} current={current} sort={sort} properties={page.properties} />
      </div>

      <Card className="overflow-hidden">
        {page.items.length > 0 ? (
          <EventsTable path={path} current={current} sort={sort} events={page.items} />
        ) : active.length > 0 ? (
          <EmptyState
            icon={SearchX}
            title="No events match these filters"
            description="Try a longer time range, or remove a filter above."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href={eventsHref(path, sorting)}>Clear all filters</Link>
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

      <Pager page={page.page} pageCount={page.pageCount} href={pageHref} />
    </>
  );
}
