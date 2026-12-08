"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, Download, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import type * as React from "react";
import { toast } from "sonner";
import type { EventFilters, EventPropertyOption } from "@/application/use-cases/analytics";
import { RelativeTime } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/form-controls";
import { Alert } from "@/components/ui/misc";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  defaultSortDirection,
  EVENT_RANGE_LABELS,
  EVENT_SORT_FIELDS,
  EVENT_SORT_LABELS,
  type EventRange,
  type EventSort,
  type EventSortField,
  eventSortParam,
  type SortDirection,
  sortDirectionLabel,
} from "@/domain/analytics";
import type { StoredEvent } from "@/domain/entities";
import { PROPERTY_TYPE_META } from "@/domain/event-types";
import { cn, formatNumber } from "@/lib/utils";
import { type EventsParams, eventsHref, filterableValue } from "../events-url";

const FILTER_FIELDS = ["q", "name", "prop", "value", "range"] as const;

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
  current,
  filters,
  names,
  properties,
  ranges,
  historyDays,
}: {
  path: string;
  /** Every parameter of the current view; filter changes keep its sort and go back to page 1. */
  current: EventsParams;
  filters: EventFilters;
  names: string[];
  properties: EventPropertyOption[];
  ranges: EventRange[];
  historyDays: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [prop, setProp] = useState(filters.prop ?? "");
  const propType = properties.find((property) => property.key === prop)?.type;

  function apply(form: HTMLFormElement | null) {
    if (!form) return;
    const data = new FormData(form);
    const params = Object.fromEntries(FILTER_FIELDS.map((field) => [field, String(data.get(field) ?? "").trim()]));
    startTransition(() => router.push(eventsHref(path, { sort: current.sort, order: current.order, ...params })));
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
                placeholder="Event names, property keys and values"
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
              {withCurrent(
                properties.map((property) => property.key),
                filters.prop,
              ).map((key) => (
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
              placeholder={prop ? (propType ? `Any ${PROPERTY_TYPE_META[propType].label.toLowerCase()}` : "Any value") : "Pick a property"}
              className="font-mono text-xs"
            />
          )}
        </FilterField>
      </div>
    </form>
  );
}

const linkClass = "rounded-sm hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none";

/** Links for sorting: the same field flips the direction, a new one starts from its default direction. */
function useSortHref(path: string, current: EventsParams, sort: EventSort) {
  return (field: EventSortField, key?: string) => {
    const same = sort.field === field && sort.key === key;
    const direction: SortDirection = same ? (sort.direction === "asc" ? "desc" : "asc") : defaultSortDirection(field);
    return eventsHref(path, {
      ...current,
      page: null,
      sort: eventSortParam({ field, key }),
      order: direction === defaultSortDirection(field) ? null : direction,
    });
  };
}

function SortableHead({
  label,
  field,
  sortKey,
  sort,
  href,
  className,
}: {
  label: string;
  field: EventSortField;
  sortKey?: string;
  sort: EventSort;
  href: string;
  className?: string;
}) {
  const active = sort.field === field && sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className} aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}>
      <Link
        href={href}
        className={cn("inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none", active && "text-foreground")}
      >
        {label}
        <Icon className={cn("size-3.5", !active && "opacity-40")} aria-hidden />
        <span className="sr-only">{active ? `, sorted ${sortDirectionLabel(field, sort.direction).toLowerCase()}` : ", sort"}</span>
      </Link>
    </TableHead>
  );
}

const displayValue = (value: unknown) => (value === undefined ? "—" : (filterableValue(value) ?? JSON.stringify(value)));

/**
 * Event names open the event's page; property chips narrow the current filters to that value, and
 * column headers sort. Sorting by a property adds a column for it.
 */
export function EventsTable({ path, current, sort, events }: { path: string; current: EventsParams; sort: EventSort; events: StoredEvent[] }) {
  // Changing a filter keeps the sort and starts again from page 1.
  const narrow = (changes: EventsParams) => eventsHref(path, { ...current, page: null, ...changes });
  const sortHref = useSortHref(path, current, sort);
  const sortedKey = sort.field === "property" ? sort.key : undefined;
  // The event's page links back to this exact view.
  const list = eventsHref(path, current);
  const detail = (id: string) => `${path}/${encodeURIComponent(id)}${list === path ? "" : `?from=${encodeURIComponent(list)}`}`;

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <SortableHead label="Event" field="name" sort={sort} href={sortHref("name")} />
          {sortedKey !== undefined && <SortableHead label={sortedKey} field="property" sortKey={sortedKey} sort={sort} href={sortHref("property", sortedKey)} className="font-mono" />}
          <TableHead className="hidden md:table-cell">Properties</TableHead>
          <SortableHead label="Occurred" field="occurred" sort={sort} href={sortHref("occurred")} className="hidden sm:table-cell" />
          <SortableHead label="Received" field="received" sort={sort} href={sortHref("received")} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {events.map((event) => {
          const properties = Object.entries(event.properties ?? {});
          return (
            <TableRow key={event.id}>
                <TableCell className="max-w-56 truncate">
                  <Link href={detail(event.id)} title={`Open this ${event.name} event`} className={cn(linkClass, "font-mono text-xs font-medium")}>
                    {event.name}
                  </Link>
                </TableCell>
                {sortedKey !== undefined && (
                  <TableCell className="max-w-48 truncate font-mono text-xs">{displayValue(event.properties?.[sortedKey])}</TableCell>
                )}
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
                        <Link href={detail(event.id)} className={cn(linkClass, "text-xs text-muted-foreground")}>
                          +{properties.length - 4} more
                        </Link>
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
          );
        })}
      </TableBody>
    </Table>
  );
}

/** Sort by any column, or by any property: from the event types when custom types are off, else from the data. */
export function EventSortControl({
  path,
  current,
  sort,
  properties,
}: {
  path: string;
  current: EventsParams;
  sort: EventSort;
  properties: EventPropertyOption[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fieldId = useId();
  const go = (sortParam: string | null, direction: SortDirection | null) =>
    startTransition(() => router.push(eventsHref(path, { ...current, page: null, sort: sortParam, order: direction })));
  const value = eventSortParam(sort) ?? "received";
  const keys = properties.map((property) => property.key);
  if (sort.key !== undefined && !keys.includes(sort.key)) keys.unshift(sort.key);

  return (
    <div className="flex items-center gap-2" aria-busy={pending}>
      <label htmlFor={fieldId} className="text-xs whitespace-nowrap text-muted-foreground">
        Sort by
      </label>
      <NativeSelect id={fieldId} value={value} onChange={(event) => go(event.target.value === "received" ? null : event.target.value, null)} className="h-8 w-40 text-xs">
        {EVENT_SORT_FIELDS.map((field) => (
          <option key={field} value={field}>
            {EVENT_SORT_LABELS[field]}
          </option>
        ))}
        {keys.length > 0 && (
          <optgroup label="Properties">
            {keys.map((key) => (
              <option key={key} value={`p:${key}`}>
                {key}
              </option>
            ))}
          </optgroup>
        )}
      </NativeSelect>
      <NativeSelect
        aria-label="Sort order"
        value={sort.direction}
        onChange={(event) => {
          const direction = event.target.value as SortDirection;
          go(eventSortParam(sort), direction === defaultSortDirection(sort.field) ? null : direction);
        }}
        className="h-8 w-36 text-xs"
      >
        {(["desc", "asc"] as const).map((direction) => (
          <option key={direction} value={direction}>
            {sortDirectionLabel(sort.field, direction)}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/**
 * Exports exactly what the explorer shows: the same filters and time range. With a sort other than
 * newest first, it asks whether the file should keep that order.
 */
export function ExportEventsDialog({
  path,
  current,
  total,
  limit,
  activeFilters,
  sortDescription,
  customSort,
}: {
  path: string;
  current: EventsParams;
  total: number;
  limit: number;
  activeFilters: string[];
  /** The selected sort in words, for example “Event name, a → z”. */
  sortDescription: string;
  customSort: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<"csv" | "json">("csv");
  const [keepSort, setKeepSort] = useState(true);
  const rows = Math.min(total, limit);
  const sorted = customSort && keepSort;
  const href = eventsHref(`${path}/export`, {
    ...current,
    page: null,
    sort: sorted ? current.sort : null,
    order: sorted ? current.order : null,
    format,
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={total === 0} title={total === 0 ? "No events to export" : undefined}>
          <Download />
          <span className="max-sm:sr-only">Export</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Export events</DialogTitle>
          <DialogDescription>Download the events as a file.</DialogDescription>
        </DialogHeader>

        <Alert variant="info" title={`The file contains what you see: ${formatNumber(rows)} event${rows === 1 ? "" : "s"}`}>
          {activeFilters.length > 0 ? (
            <>
              Only events matching your current filters are exported: {activeFilters.join(" · ")}. Clear filters on the page to export everything.
            </>
          ) : (
            "No filters are applied, so every event in this time range is exported."
          )}
          {total > limit && (
            <p className="mt-1 font-medium text-foreground">
              {formatNumber(total)} events match, but an export holds at most {formatNumber(limit)}. Narrow the filters to get the rest.
            </p>
          )}
        </Alert>

        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Format</legend>
          <Choice name="export-format" checked={format === "csv"} onChange={() => setFormat("csv")} label="CSV">
            For Excel, Google Sheets or Numbers. One column per property.
          </Choice>
          <Choice name="export-format" checked={format === "json"} onChange={() => setFormat("json")} label="JSON">
            For code and other tools. Keeps nested properties as they are.
          </Choice>
        </fieldset>

        {customSort ? (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Export in your selected sort order ({sortDescription})?</legend>
            <Choice name="export-sort" checked={keepSort} onChange={() => setKeepSort(true)} label="Yes, keep my sort order">
              Rows appear in the file as they do on the page.
            </Choice>
            <Choice name="export-sort" checked={!keepSort} onChange={() => setKeepSort(false)} label="No, newest first">
              The default order: most recently received first.
            </Choice>
          </fieldset>
        ) : (
          <p className="text-sm text-muted-foreground">Rows are sorted newest first, as on the page.</p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button asChild>
            <a
              href={href}
              download
              onClick={() => {
                setOpen(false);
                toast.success(`Exporting ${formatNumber(rows)} event${rows === 1 ? "" : "s"} as ${format.toUpperCase()}`, {
                  description: activeFilters.length > 0 ? "Only the events matching your filters are included." : undefined,
                });
              }}
            >
              <Download /> Download {format.toUpperCase()}
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Choice({
  name,
  checked,
  onChange,
  label,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors has-focus-visible:ring-[3px] has-focus-visible:ring-ring/30",
        checked ? "border-primary/50 bg-primary/5" : "hover:bg-muted/50",
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-0.5 accent-primary" />
      <span className="grid gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </span>
    </label>
  );
}
