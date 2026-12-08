"use client";

import { ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useId, useState, useTransition } from "react";
import type * as React from "react";
import type { ApiRequestFilters, ApiRequestsPage } from "@/application/use-cases/api-requests";
import { CopyButton } from "@/components/client";
import { RelativeTime } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/form-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EVENT_RANGE_LABELS, type EventRange } from "@/domain/analytics";
import { type ApiRequestEntry, MAX_LOGGED_BODY_LENGTH, REQUEST_OUTCOME_META, REQUEST_OUTCOMES } from "@/domain/api-requests";
import { cn, formatDate, formatNumber } from "@/lib/utils";
import { requestsHref } from "../requests-url";

function FilterField({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="grid min-w-0 flex-1 basis-44 gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** Filters live in the URL and apply as soon as they change. */
export function RequestFilterBar({
  path,
  filters,
  keys,
  ranges,
  historyDays,
}: {
  path: string;
  filters: ApiRequestFilters;
  keys: ApiRequestsPage["keys"];
  ranges: EventRange[];
  historyDays: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const go = (changes: Partial<Record<keyof ApiRequestFilters, string>>) =>
    startTransition(() => router.push(requestsHref(path, { ...filters, page: null, ...changes })));

  return (
    <form role="search" aria-label="Filter API requests" aria-busy={pending} className="flex flex-wrap items-end gap-3">
      <FilterField label="Result">
        {(id) => (
          <NativeSelect id={id} value={filters.result ?? ""} onChange={(e) => go({ result: e.target.value, outcome: "" })}>
            <option value="">All results</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
          </NativeSelect>
        )}
      </FilterField>
      <FilterField label="Problem">
        {(id) => (
          <NativeSelect id={id} value={filters.outcome ?? ""} onChange={(e) => go({ outcome: e.target.value, result: "" })}>
            <option value="">Any outcome</option>
            {REQUEST_OUTCOMES.map((outcome) => (
              <option key={outcome} value={outcome}>
                {REQUEST_OUTCOME_META[outcome].label}
              </option>
            ))}
          </NativeSelect>
        )}
      </FilterField>
      <FilterField label="API key">
        {(id) => (
          <NativeSelect id={id} value={filters.key ?? ""} onChange={(e) => go({ key: e.target.value })}>
            <option value="">All keys</option>
            {keys.map((key) => (
              <option key={key.id} value={key.id}>
                {key.name} ({key.prefix}…){key.revoked ? " · revoked" : ""}
              </option>
            ))}
          </NativeSelect>
        )}
      </FilterField>
      <FilterField label="Time">
        {(id) => (
          <NativeSelect id={id} value={filters.range ?? ""} onChange={(e) => go({ range: e.target.value })}>
            <option value="">All history ({historyDays} days)</option>
            {ranges.map((range) => (
              <option key={range} value={range}>
                {EVENT_RANGE_LABELS[range]}
              </option>
            ))}
          </NativeSelect>
        )}
      </FilterField>
    </form>
  );
}

export function OutcomeBadge({ request }: { request: Pick<ApiRequestEntry, "status" | "outcome"> }) {
  const meta = REQUEST_OUTCOME_META[request.outcome];
  return (
    <Badge variant={meta.tone} title={meta.description}>
      <span className="font-mono tabular-nums">{request.status}</span> {meta.label}
    </Badge>
  );
}

export function RequestsTable({ requests }: { requests: ApiRequestEntry[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((rows) => {
      const next = new Set(rows);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-12 pr-0">
            <span className="sr-only">Details</span>
          </TableHead>
          <TableHead>Result</TableHead>
          <TableHead className="hidden lg:table-cell">Message</TableHead>
          <TableHead className="hidden sm:table-cell">API key</TableHead>
          <TableHead className="text-right">Events</TableHead>
          <TableHead className="hidden text-right md:table-cell">Duration</TableHead>
          <TableHead>Received</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {requests.map((request) => {
          const expanded = open.has(request.id);
          const detailsId = `request-${request.id}`;
          return (
            <Fragment key={request.id}>
              <TableRow className={cn(expanded && "border-b-0 bg-muted/40")}>
                <TableCell className="pr-0">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={expanded}
                    aria-controls={expanded ? detailsId : undefined}
                    aria-label={`${expanded ? "Hide" : "Show"} details for the ${REQUEST_OUTCOME_META[request.outcome].label.toLowerCase()} request of ${formatDate(request.createdAt, { dateStyle: "medium", timeStyle: "medium" })}`}
                    onClick={() => toggle(request.id)}
                  >
                    <ChevronRight className={cn("transition-transform", expanded && "rotate-90")} />
                  </Button>
                </TableCell>
                <TableCell>
                  <OutcomeBadge request={request} />
                </TableCell>
                <TableCell className="hidden max-w-96 truncate text-xs text-muted-foreground lg:table-cell" title={request.message ?? undefined}>
                  {request.message ?? "—"}
                </TableCell>
                <TableCell className="hidden max-w-48 truncate text-xs sm:table-cell">
                  {request.apiKey ? (
                    <>
                      {request.apiKey.name} <span className="font-mono text-muted-foreground">{request.apiKey.prefix}…</span>
                    </>
                  ) : (
                    <span className="italic text-muted-foreground">deleted key</span>
                  )}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {request.outcome === "accepted" ? formatNumber(request.accepted) : request.events ? `0 of ${formatNumber(request.events)}` : "—"}
                </TableCell>
                <TableCell className="hidden text-right text-xs text-muted-foreground tabular-nums md:table-cell">{formatNumber(request.durationMs)} ms</TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  <RelativeTime date={request.createdAt} />
                </TableCell>
              </TableRow>
              {expanded && (
                <TableRow id={detailsId} className="bg-muted/40 hover:bg-muted/40">
                  <TableCell colSpan={7} className="pt-0 pb-5 whitespace-normal">
                    <RequestDetails request={request} />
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

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5">{children}</dd>
    </div>
  );
}

/** The body as sent, pretty-printed when it's complete JSON. */
function bodyText(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function RequestDetails({ request }: { request: ApiRequestEntry }) {
  const meta = REQUEST_OUTCOME_META[request.outcome];
  const body = request.body === null ? null : bodyText(request.body);
  return (
    <div className="grid gap-4 rounded-lg border bg-card p-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <dl className="grid content-start gap-3 text-xs">
        <Detail label="Outcome">
          <span>
            <span className="font-medium">{meta.label}</span> — {meta.description}
          </span>
        </Detail>
        {request.message && (
          <Detail label="Message">
            <span className="break-words">{request.message}</span>
          </Detail>
        )}
        <Detail label="Request ID">
          <code className="truncate font-mono">{request.id}</code>
          <CopyButton value={request.id} label="Copy request ID" className="size-6" />
        </Detail>
        <Detail label="Events">
          {formatNumber(request.accepted)} stored of {formatNumber(request.events)} sent
        </Detail>
        <Detail label="Received">{formatDate(request.createdAt, { dateStyle: "medium", timeStyle: "medium" })} UTC</Detail>
      </dl>
      <div className="grid min-w-0 content-start gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Request body{request.body && request.body.length >= MAX_LOGGED_BODY_LENGTH ? " (first 4 KB)" : ""}</p>
          {body && <CopyButton value={request.body!} label="Copy request body" className="size-6" />}
        </div>
        {body ? (
          <pre className="max-h-72 overflow-auto rounded-md bg-muted/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all">{body}</pre>
        ) : (
          <p className="text-xs text-muted-foreground">Not kept: the request was turned away before its body was read.</p>
        )}
      </div>
    </div>
  );
}
