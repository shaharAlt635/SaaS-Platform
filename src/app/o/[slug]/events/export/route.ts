import type { NextRequest } from "next/server";
import { resolveOrgContext } from "@/application/context";
import { exportEvents } from "@/application/use-cases/analytics";
import type { StoredEvent } from "@/domain/entities";
import { isDomainError } from "@/domain/errors";
import { container } from "@/infrastructure/container";
import { csvRow } from "@/lib/csv";
import { getActor } from "@/server/session";

const BASE_COLUMNS = ["id", "event", "occurred_at", "received_at"];

/**
 * Downloads the events the explorer shows for the same query parameters (filters, time range, sort),
 * as CSV (one column per property) or JSON. Streams, so large exports don't sit in memory.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/o/[slug]/events/export">) {
  const actor = await getActor();
  if (!actor) return new Response("Sign in to export events.", { status: 401 });

  let ctx;
  let result;
  try {
    ctx = await resolveOrgContext(container, actor, (await params).slug);
    result = await exportEvents(container, ctx, Object.fromEntries(request.nextUrl.searchParams));
  } catch (error) {
    if (isDomainError(error) && error.code === "NOT_FOUND") return new Response("Not found.", { status: 404 });
    if (isDomainError(error) && error.code === "FORBIDDEN") return new Response("You don't have access to these events.", { status: 403 });
    throw error;
  }

  const { format, propertyKeys, batches } = result;
  const columns = new Set(propertyKeys);
  const encoder = new TextEncoder();
  const csvLine = (event: StoredEvent) => {
    const properties = event.properties ?? {};
    const other = Object.fromEntries(Object.entries(properties).filter(([key]) => !columns.has(key)));
    return csvRow([
      event.id,
      event.name,
      event.occurredAt,
      event.receivedAt,
      ...propertyKeys.map((key) => properties[key]),
      Object.keys(other).length > 0 ? other : null,
    ]);
  };
  const jsonLine = (event: StoredEvent) =>
    JSON.stringify({
      id: event.id,
      event: event.name,
      occurredAt: event.occurredAt,
      receivedAt: event.receivedAt,
      properties: event.properties,
    });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        let first = true;
        // The byte-order mark makes Excel read the CSV as UTF-8.
        controller.enqueue(encoder.encode(format === "csv" ? `\uFEFF${csvRow([...BASE_COLUMNS, ...propertyKeys, "other_properties"])}` : "[\n"));
        for await (const batch of batches()) {
          let text = "";
          for (const event of batch) {
            if (format === "csv") {
              text += csvLine(event);
            } else {
              text += `${first ? "" : ",\n"}${jsonLine(event)}`;
              first = false;
            }
          }
          controller.enqueue(encoder.encode(text));
        }
        if (format === "json") controller.enqueue(encoder.encode("\n]\n"));
        controller.close();
      } catch (error) {
        container.logger.error("Event export failed", { error: String(error), organizationId: ctx.organization.id });
        controller.error(error);
      }
    },
  });

  const date = new Date().toISOString().slice(0, 10);
  return new Response(stream, {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ctx.organization.slug}-events-${date}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
}
