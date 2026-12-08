"use client";

import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useId, useState, useTransition } from "react";
import type * as React from "react";
import type { EventFilters } from "@/application/use-cases/analytics";
import { CopyButton } from "@/components/client";
import { RelativeTime } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/form-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EVENT_RANGE_LABELS, type EventRange } from "@/domain/analytics";
import type { StoredEvent } from "@/domain/entities";
import { cn, formatDate } from "@/lib/utils";
import { eventsHref, filterableValue } from "../events-url";

const FILTER_FIELDS = ["q", "name", "user", "prop", "value", "range"] as const;

function FilterField({ label, className, children }: { label: string; className?: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** Keeps a filter that is in effect selectable even when it no longer appears in the list. */
const withCurrent = (options: string[], current: string | null) => (current && !options.includes(current) ? [current, ...options] : options);

/**
 * Filters live in the URL, so every view can be shared and the back button works.
 * Lists apply as soon as they change; text fields apply on Enter or with the Apply button.
 */
export function EventFilterBar({
  path,
  filters,
  names,
  propertyKeys,
  ranges,
  historyDays,
}: {
  path: string;
  filters: EventFilters;
  names: string[];
  propertyKeys: string[];
  ranges: EventRange[];
  historyDays: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [prop, setProp] = useState(filters.prop ?? "");

  function apply(form: HTMLFormElement | null) {
    if (!form) return;
    const data = new FormData(form);
    const params = Object.fromEntries(FILTER_FIELDS.map((field) => [field, String(data.get(field) ?? "").trim()]));
    startTransition(() => router.push(eventsHref(path, params)));
  }
  const applyOnChange = (event: React.ChangeEvent<HTMLSelectElement>) => apply(event.currentTarget.form);

  return (
    <form
      role="search"
      aria-label="Filter events"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        apply(event.currentTarget);
      }}
      className="grid gap-3"
    >
      {/* Rows wrap by the space the form actually has, which the sidebar narrows. */}
      <div className="flex flex-wrap items-end gap-3">
        <FilterField label="Search" className="flex-[3] basis-64">
          {(id) => (
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id={id}
                name="q"
                type="search"
                defaultValue={filters.q ?? ""}
                maxLength={100}
                placeholder="Event names, user IDs, property keys and values"
                className="pl-9"
              />
            </div>
          )}
        </FilterField>
        <FilterField label="Time" className="flex-1 basis-44">
          {(id) => (
            <NativeSelect id={id} name="range" defaultValue={filters.range ?? ""} onChange={applyOnChange}>
              <option value="">All history ({historyDays} days)</option>
              {ranges.map((range) => (
                <option key={range} value={range}>
                  {EVENT_RANGE_LABELS[range]}
                </option>
              ))}
            </NativeSelect>
          )}
        </FilterField>
        <Button type="submit" disabled={pending} className="max-sm:w-full">
          {pending ? "Applying…" : "Apply"}
        </Button>
      </div>

      <div className="flex flex-wrap gap-3">
        <FilterField label="Event" className="flex-1 basis-36">
          {(id) => (
            <NativeSelect id={id} name="name" defaultValue={filters.name ?? ""} onChange={applyOnChange}>
              <option value="">All events</option>
              {withCurrent(names, filters.name).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          )}
        </FilterField>
        <FilterField label="User ID" className="flex-1 basis-36">
          {(id) => <Input id={id} name="user" defaultValue={filters.user ?? ""} maxLength={128} placeholder="Any user" className="font-mono text-xs" />}
        </FilterField>
        <FilterField label="Property" className="flex-1 basis-36">
          {(id) => (
            <NativeSelect
              id={id}
              name="prop"
              value={prop}
              onChange={(event) => {
                setProp(event.target.value);
                applyOnChange(event);
              }}
            >
              <option value="">Any property</option>
              {withCurrent(propertyKeys, filters.prop).map((key) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </NativeSelect>
          )}
        </FilterField>
        <FilterField label="Value" className="flex-1 basis-36">
          {(id) => (
            <Input
              id={id}
              name="value"
              defaultValue={filters.value ?? ""}
              maxLength={1024}
              disabled={!prop}
              placeholder={prop ? "Any value" : "Pick a property"}
              className="font-mono text-xs"
            />
          )}
        </FilterField>
      </div>
    </form>
  );
}

const linkClass = "rounded-sm hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none";

/** Every name, user, and property in the table is a link that narrows the current filters to it. */
export function EventsTable({ path, filters, events }: { path: string; filters: EventFilters; events: StoredEvent[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // Changing a filter starts again from the newest events.
  const narrow = (changes: Partial<EventFilters>) => eventsHref(path, { ...filters, ...changes });

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-12 pr-0">
            <span className="sr-only">Details</span>
          </TableHead>
          <TableHead>Event</TableHead>
          <TableHead>User</TableHead>
          <TableHead className="hidden md:table-cell">Properties</TableHead>
          <TableHead className="hidden sm:table-cell">Occurred</TableHead>
          <TableHead>Received</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {events.map((event) => {
          const expanded = open.has(event.id);
          const detailsId = `event-${event.id}`;
          const properties = Object.entries(event.properties ?? {});
          return (
            <Fragment key={event.id}>
              <TableRow className={cn(expanded && "border-b-0 bg-muted/40")}>
                <TableCell className="pr-0">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={expanded}
                    aria-controls={expanded ? detailsId : undefined}
                    aria-label={`${expanded ? "Hide" : "Show"} details for ${event.name}`}
                    onClick={() => toggle(event.id)}
                  >
                    <ChevronRight className={cn("transition-transform", expanded && "rotate-90")} />
                  </Button>
                </TableCell>
                <TableCell>
                  <Link href={narrow({ name: event.name })} title={`Only ${event.name} events`} className={cn(linkClass, "font-mono text-xs")}>
                    {event.name}
                  </Link>
                </TableCell>
                <TableCell className="max-w-40 truncate font-mono text-xs text-muted-foreground">
                  {event.distinctId ? (
                    <Link href={narrow({ user: event.distinctId })} title={`Only events from ${event.distinctId}`} className={linkClass}>
                      {event.distinctId}
                    </Link>
                  ) : (
                    <span className="font-sans italic">anonymous</span>
                  )}
                </TableCell>
                <TableCell className="hidden max-w-80 md:table-cell">
                  {properties.length === 0 ? (
                    <span className="text-xs text-muted-foreground">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {properties.slice(0, 4).map(([key, value]) => {
                        const text = filterableValue(value);
                        return (
                          <Link
                            key={key}
                            href={narrow({ prop: key, value: text })}
                            title={text === null ? `Only events with ${key}` : `Only events where ${key} is ${text}`}
                            className="max-w-56 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] hover:bg-primary/10 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
                          >
                            {key}: {text ?? JSON.stringify(value)}
                          </Link>
                        );
                      })}
                      {properties.length > 4 && (
                        <button type="button" onClick={() => toggle(event.id)} className="text-xs text-muted-foreground hover:text-foreground">
                          +{properties.length - 4} more
                        </button>
                      )}
                    </div>
                  )}
                </TableCell>
                <TableCell className="hidden text-xs text-muted-foreground sm:table-cell">
                  <RelativeTime date={event.occurredAt} />
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  <RelativeTime date={event.receivedAt} />
                </TableCell>
              </TableRow>
              {expanded && (
                <TableRow id={detailsId} className="bg-muted/40 hover:bg-muted/40">
                  <TableCell colSpan={6} className="pt-0 pb-5 whitespace-normal">
                    <EventDetails event={event} />
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

const exactTime = (date: Date) => `${formatDate(date, { dateStyle: "medium", timeStyle: "medium" })} UTC`;

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5">{children}</dd>
    </div>
  );
}

function EventDetails({ event }: { event: StoredEvent }) {
  const json = JSON.stringify(event.properties ?? {}, null, 2);
  return (
    <div className="grid gap-4 rounded-lg border bg-card p-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <dl className="grid content-start gap-3 text-xs">
        <Detail label="Event ID">
          <code className="truncate font-mono">{event.id}</code>
          <CopyButton value={event.id} label="Copy event ID" className="size-6" />
        </Detail>
        <Detail label="User ID">
          {event.distinctId ? (
            <>
              <code className="truncate font-mono">{event.distinctId}</code>
              <CopyButton value={event.distinctId} label="Copy user ID" className="size-6" />
            </>
          ) : (
            <span className="italic">anonymous</span>
          )}
        </Detail>
        <Detail label="Occurred">{exactTime(event.occurredAt)}</Detail>
        <Detail label="Received">{exactTime(event.receivedAt)}</Detail>
      </dl>
      <div className="grid min-w-0 content-start gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Properties</p>
          {event.properties && <CopyButton value={json} label="Copy properties as JSON" className="size-6" />}
        </div>
        {event.properties ? (
          <pre className="max-h-72 overflow-auto rounded-md bg-muted/60 p-3 font-mono text-xs leading-relaxed">{json}</pre>
        ) : (
          <p className="text-xs text-muted-foreground">No properties.</p>
        )}
      </div>
    </div>
  );
}
