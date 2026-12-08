import { ArrowLeft, Filter, Shapes } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type * as React from "react";
import { can } from "@/application/context";
import { getEvent } from "@/application/use-cases/analytics";
import { CopyButton } from "@/components/client";
import { RelativeTime } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NotFoundError } from "@/domain/errors";
import { matchesPropertyType, PROPERTY_TYPE_META, type PropertyType, propertyTypeOf } from "@/domain/event-types";
import { eventsHref, filterableValue } from "@/features/analytics/events-url";
import { container } from "@/infrastructure/container";
import { cn, formatDate, formatNumber } from "@/lib/utils";
import { getOrgContext } from "@/server/session";

export const metadata: Metadata = { title: "Event" };

const exactTime = (date: Date) => `${formatDate(date, { dateStyle: "medium", timeStyle: "medium" })} UTC`;
const typeLabel = (type: PropertyType | null) => (type ? PROPERTY_TYPE_META[type].label : "Null");
const linkClass = "rounded-sm hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none";

/** How long after it happened the event arrived, when that's worth mentioning. */
function delay(occurredAt: Date, receivedAt: Date): string | null {
  const seconds = Math.round((receivedAt.getTime() - occurredAt.getTime()) / 1000);
  if (seconds < 2) return null;
  if (seconds < 120) return `${seconds} seconds later`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} minutes later`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} hours later`;
  return `${Math.round(seconds / 86_400)} days later`;
}

export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; eventId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, eventId } = await params;
  const ctx = await getOrgContext(slug);
  // Unknown, another organization's, or older than the plan's history: all the same 404.
  const view = await getEvent(container, ctx, eventId).catch((error: unknown) => {
    if (error instanceof NotFoundError) notFound();
    throw error;
  });
  const { event, eventType, customEvents, sameName } = view;
  const path = `/o/${ctx.organization.slug}/events`;
  // Back to the list view the event was opened from; only links within the events page are followed.
  const from = (await searchParams).from;
  const back = typeof from === "string" && (from === path || from.startsWith(`${path}?`)) ? from : path;
  const backQuery = back === path ? "" : `?from=${encodeURIComponent(back)}`;

  const sent = Object.entries(event.properties ?? {});
  const declared = new Map((eventType?.properties ?? []).map((property) => [property.key, property.type]));
  const missing = [...declared.keys()].filter((key) => !(event.properties && key in event.properties));
  const json = JSON.stringify(event.properties ?? {}, null, 2);
  const late = delay(event.occurredAt, event.receivedAt);

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2 text-muted-foreground">
        <Link href={back}>
          <ArrowLeft /> Events
        </Link>
      </Button>

      <div className="mb-6 flex flex-col gap-3 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid min-w-0 gap-1">
          <h1 className="truncate font-mono text-2xl font-semibold tracking-tight">{event.name}</h1>
          <p className="text-sm text-muted-foreground">
            Received <RelativeTime date={event.receivedAt} />
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={eventsHref(path, { name: event.name })}>
              <Filter /> All {event.name} events
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="grid min-w-0 content-start gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Properties</CardTitle>
              <CardDescription>
                {sent.length === 0 ? "This event was sent without properties." : `${sent.length} sent with the event.`}{" "}
                {eventType
                  ? `Checked against the ${event.name} event type.`
                  : customEvents
                    ? "No event type is defined for this name; custom types are on, so it was accepted as sent."
                    : null}
              </CardDescription>
            </CardHeader>
            {(sent.length > 0 || missing.length > 0) && (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Key</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">Filter</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sent.map(([key, value]) => {
                    const expected = declared.get(key);
                    const text = filterableValue(value);
                    return (
                      <TableRow key={key}>
                        <TableCell className="max-w-48 truncate align-top font-mono text-xs font-medium">{key}</TableCell>
                        <TableCell className="align-top">
                          <TypeBadge actual={propertyTypeOf(value)} expected={expected} value={value} undeclared={Boolean(eventType) && !expected} />
                        </TableCell>
                        <TableCell className="max-w-96 align-top font-mono text-xs whitespace-pre-wrap break-all">
                          {text ?? JSON.stringify(value, null, 2)}
                        </TableCell>
                        <TableCell className="align-top">
                          <Button asChild variant="ghost" size="icon-sm">
                            <Link
                              href={eventsHref(path, { prop: key, value: text })}
                              aria-label={text === null ? `Events with ${key}` : `Events where ${key} is ${text}`}
                              title={text === null ? `Events with ${key}` : `Events where ${key} is ${text}`}
                            >
                              <Filter />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {missing.map((key) => (
                    <TableRow key={key} className="text-muted-foreground">
                      <TableCell className="font-mono text-xs">{key}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{typeLabel(declared.get(key)!)}</Badge>
                      </TableCell>
                      <TableCell colSpan={2} className="text-xs italic">
                        Not sent
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>Raw JSON</CardTitle>
              <CopyButton value={json} label="Copy properties as JSON" />
            </CardHeader>
            <CardContent>
              <pre className="max-h-[32rem] overflow-auto rounded-md bg-muted/60 p-3 font-mono text-xs leading-relaxed">{json}</pre>
            </CardContent>
          </Card>
        </div>

        <div className="grid min-w-0 content-start gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm">
                <Detail label="Event ID">
                  <code className="truncate font-mono text-xs">{event.id}</code>
                  <CopyButton value={event.id} label="Copy event ID" className="size-6" />
                </Detail>
                <Detail label="Occurred">{exactTime(event.occurredAt)}</Detail>
                <Detail label="Received">
                  <span>
                    {exactTime(event.receivedAt)}
                    {late && <span className="block text-xs text-muted-foreground">{late}</span>}
                  </span>
                </Detail>
                <Detail label="Event type">
                  {eventType ? (
                    <span className="grid gap-0.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Shapes className="size-3.5 text-muted-foreground" /> Defined
                        {can(ctx, "api_keys:read") && (
                          <Link href={`/o/${ctx.organization.slug}/api-keys#event-types`} className={cn(linkClass, "text-xs text-muted-foreground")}>
                            Manage
                          </Link>
                        )}
                      </span>
                      {eventType.description && <span className="text-xs text-muted-foreground">{eventType.description}</span>}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Custom (not defined)</span>
                  )}
                </Detail>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Latest {event.name} events</CardTitle>
              <CardDescription>
                {formatNumber(sameName.total)} in your history.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="grid gap-1 text-sm">
                {sameName.items.map((other) => {
                  const current = other.id === event.id;
                  const summary = Object.entries(other.properties ?? {})
                    .slice(0, 2)
                    .map(([key, value]) => `${key}: ${filterableValue(value) ?? JSON.stringify(value)}`)
                    .join(", ");
                  return (
                    <li key={other.id}>
                      <Link
                        href={`${path}/${encodeURIComponent(other.id)}${backQuery}`}
                        aria-current={current ? "page" : undefined}
                        className={cn(
                          "flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none",
                          current && "bg-muted font-medium",
                        )}
                      >
                        <span className="truncate font-mono text-xs">{summary || "No properties"}</span>
                        <RelativeTime date={other.receivedAt} className="shrink-0 text-xs text-muted-foreground" />
                      </Link>
                    </li>
                  );
                })}
              </ol>
              {sameName.total > sameName.items.length && (
                <Link href={eventsHref(path, { name: event.name })} className={cn(linkClass, "mt-3 inline-block text-sm")}>
                  See all {formatNumber(sameName.total)}
                </Link>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5">{children}</dd>
    </div>
  );
}

/** The value's type, checked against the event type's declaration when there is one. */
function TypeBadge({ actual, expected, value, undeclared }: { actual: PropertyType | null; expected?: PropertyType; value: unknown; undeclared: boolean }) {
  if (expected) {
    const ok = value === null || matchesPropertyType(value, expected);
    return (
      <Badge variant={ok ? "secondary" : "destructive"} title={ok ? `Declared as ${typeLabel(expected).toLowerCase()}` : `Declared as ${typeLabel(expected).toLowerCase()}, sent as ${typeLabel(actual).toLowerCase()}`}>
        {ok ? typeLabel(expected) : `${typeLabel(actual)} (expected ${typeLabel(expected).toLowerCase()})`}
      </Badge>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge variant="outline">{typeLabel(actual)}</Badge>
      {undeclared && (
        <Badge variant="warning" title="Not part of the event type">
          Not declared
        </Badge>
      )}
    </span>
  );
}
