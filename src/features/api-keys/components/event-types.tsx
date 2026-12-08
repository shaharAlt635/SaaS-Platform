"use client";

import { Pencil, Plus, Shapes, Trash2, X } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, NativeSelect } from "@/components/ui/form-controls";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MAX_PROPERTIES_PER_TYPE, PROPERTY_TYPE_META, PROPERTY_TYPES, type PropertyType } from "@/domain/event-types";
import { useAction } from "@/lib/use-action";
import { deleteEventTypeAction, saveEventTypeAction, setCustomEventsAction } from "../actions";

export interface EventTypeRow {
  id: string;
  name: string;
  description: string | null;
  properties: Array<{ key: string; type: PropertyType }>;
}

/** Explains event types, holds the custom types switch, and lists the event types. */
export function EventTypesSection({
  slug,
  canManage,
  customEvents,
  types,
  undefinedNames,
}: {
  slug: string;
  canManage: boolean;
  customEvents: boolean;
  types: EventTypeRow[];
  undefinedNames: string[];
}) {
  const [editing, setEditing] = useState<EventTypeRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<EventTypeRow | null>(null);
  const remove = useAction(deleteEventTypeAction, { successMessage: "Event type deleted" });

  return (
    <div className="grid gap-5">
      <CustomTypesSwitch slug={slug} canManage={canManage} enabled={customEvents} typeCount={types.length} undefinedNames={undefinedNames} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-medium">
          {types.length} event type{types.length === 1 ? "" : "s"}
        </h3>
        {canManage && (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus /> New event type
          </Button>
        )}
      </div>

      {types.length === 0 ? (
        <EmptyState
          icon={Shapes}
          className="rounded-lg border border-dashed py-8"
          title="No event types yet"
          description="Define the events you send, like signup with a plan property of type Text, to document them and to accept only those when custom types are off."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Event name</TableHead>
                <TableHead>Properties</TableHead>
                {canManage && (
                  <TableHead className="w-24">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {types.map((type) => (
                <TableRow key={type.id}>
                  <TableCell className="align-top">
                    <p className="font-mono text-xs font-medium">{type.name}</p>
                    {type.description && <p className="mt-1 max-w-64 text-xs text-muted-foreground">{type.description}</p>}
                  </TableCell>
                  <TableCell className="align-top">
                    {type.properties.length === 0 ? (
                      <span className="text-xs text-muted-foreground">No properties</span>
                    ) : (
                      <ul className="flex flex-wrap gap-1" aria-label={`Properties of ${type.name}`}>
                        {type.properties.map((property) => (
                          <li key={property.key} className="inline-flex items-center gap-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px]">
                            <code className="font-mono">{property.key}</code>
                            <span className="text-muted-foreground">{PROPERTY_TYPE_META[property.type].label}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </TableCell>
                  {canManage && (
                    <TableCell className="text-right align-top whitespace-nowrap">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${type.name}`} onClick={() => setEditing(type)}>
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:text-destructive"
                        aria-label={`Delete ${type.name}`}
                        onClick={() => setDeleting(type)}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <ValueTypesReference />

      {editing && <EventTypeDialog slug={slug} type={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete “{deleting?.name}”?</DialogTitle>
            <DialogDescription>
              {customEvents
                ? "Events already received stay. New ones are still accepted, because custom types are on."
                : `Events already received stay, but new “${deleting?.name}” events will be rejected, because custom types are off.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={remove.pending}
              onClick={() => {
                if (deleting) remove.execute(slug, deleting.id);
                setDeleting(null);
              }}
            >
              Delete event type
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CustomTypesSwitch({
  slug,
  canManage,
  enabled,
  typeCount,
  undefinedNames,
}: {
  slug: string;
  canManage: boolean;
  enabled: boolean;
  typeCount: number;
  undefinedNames: string[];
}) {
  const [confirming, setConfirming] = useState(false);
  const toggle = useAction(setCustomEventsAction, {
    successMessage: ({ enabled }) => (enabled ? "Custom types turned on" : "Custom types turned off"),
    onSuccess: () => setConfirming(false),
  });
  const cannotTurnOff = enabled && typeCount === 0;

  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border bg-muted/30 p-4">
      <div className="grid gap-1.5">
        <label htmlFor="custom-types" className="text-sm font-medium">
          Custom types <span className="font-normal text-muted-foreground">· {enabled ? "On" : "Off"}</span>
        </label>
        <div id="custom-types-hint" className="grid gap-1 text-sm text-muted-foreground">
          {enabled ? (
            <>
              <p>Any event is accepted as you send it: any name, any properties, nested values included.</p>
              <p>The Events page shows every event and builds its filters and sorting from the data you&apos;ve received. Event types below only document your events.</p>
            </>
          ) : (
            <>
              <p>Only the event types below are accepted. An event with another name, a property its type doesn&apos;t define, or a value of the wrong type is rejected with a 400 error.</p>
              <p>The Events page shows only these event types, and filters and sorts by their properties.</p>
            </>
          )}
          {cannotTurnOff && canManage && <p className="text-xs">Define at least one event type before turning custom types off.</p>}
        </div>
      </div>
      <Switch
        id="custom-types"
        aria-describedby="custom-types-hint"
        checked={enabled}
        disabled={!canManage || cannotTurnOff || toggle.pending}
        onCheckedChange={(checked) => (checked ? toggle.execute(slug, true) : setConfirming(true))}
      />

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Turn off custom types?</DialogTitle>
            <DialogDescription>
              Only your {typeCount} event type{typeCount === 1 ? "" : "s"} will be accepted from now on. Any other event your apps send will be rejected and not stored.
            </DialogDescription>
          </DialogHeader>
          {undefinedNames.length > 0 && (
            <Alert variant="warning" title="Some events you receive aren't defined">
              These were received recently and would be rejected: {undefinedNames.slice(0, 8).join(", ")}
              {undefinedNames.length > 8 ? `, and ${undefinedNames.length - 8} more` : ""}.
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button loading={toggle.pending} onClick={() => toggle.execute(slug, false)}>
              Turn off custom types
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

let nextRowId = 0;
type PropertyDraft = { id: number; key: string; type: PropertyType };
const draft = (key = "", type: PropertyType = "string"): PropertyDraft => ({ id: ++nextRowId, key, type });

function EventTypeDialog({ slug, type, onClose }: { slug: string; type: EventTypeRow | null; onClose: () => void }) {
  const [name, setName] = useState(type?.name ?? "");
  const [description, setDescription] = useState(type?.description ?? "");
  const [properties, setProperties] = useState<PropertyDraft[]>(() => type?.properties.map((p) => draft(p.key, p.type)) ?? [draft()]);
  const save = useAction(saveEventTypeAction, {
    successMessage: ({ name }) => (type ? `Saved “${name}”` : `Created “${name}”`),
    onSuccess: onClose,
  });
  const change = (id: number, patch: Partial<PropertyDraft>) => setProperties((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{type ? `Edit “${type.name}”` : "New event type"}</DialogTitle>
          <DialogDescription>The event name your apps send, and the properties it carries: each a key and the type of its value.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.execute(slug, {
              id: type?.id,
              name,
              description,
              // Rows left completely empty are ignored.
              properties: properties.filter((row) => row.key.trim()).map(({ key, type }) => ({ key: key.trim(), type })),
            });
          }}
        >
          <Field id="event-type-name" label="Event name" error={save.fieldError("name")} hint="Exactly as your apps send it, for example signup.">
            <Input id="event-type-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={128} autoFocus className="font-mono" />
          </Field>
          <Field id="event-type-description" label="Description (optional)" error={save.fieldError("description")}>
            <Input id="event-type-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={280} placeholder="When is it sent?" />
          </Field>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Properties</legend>
            {properties.length === 0 && <p className="text-xs text-muted-foreground">No properties: events of this type must not carry any.</p>}
            {properties.map((row, index) => (
              <div key={row.id} className="flex items-center gap-2">
                <Input
                  aria-label={`Property ${index + 1} key`}
                  value={row.key}
                  onChange={(e) => change(row.id, { key: e.target.value })}
                  placeholder="key, e.g. plan"
                  maxLength={128}
                  className="flex-1 font-mono text-xs"
                />
                <NativeSelect
                  aria-label={`Property ${index + 1} type`}
                  value={row.type}
                  onChange={(e) => change(row.id, { type: e.target.value as PropertyType })}
                  className="w-36"
                >
                  {PROPERTY_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {PROPERTY_TYPE_META[value].label}
                    </option>
                  ))}
                </NativeSelect>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove property ${index + 1}`}
                  onClick={() => setProperties((rows) => rows.filter((r) => r.id !== row.id))}
                >
                  <X />
                </Button>
              </div>
            ))}
            {save.fieldError("properties") && (
              <p className="text-xs text-destructive" role="alert">
                {save.fieldError("properties")}
              </p>
            )}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={properties.length >= MAX_PROPERTIES_PER_TYPE}
                onClick={() => setProperties((rows) => [...rows, draft()])}
              >
                <Plus /> Add property
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Every property is optional and may be null. Properties not listed here are rejected when custom types are off.</p>
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.pending}>
              {type ? "Save changes" : "Create event type"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ValueTypesReference() {
  return (
    <details className="group rounded-lg border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium select-none">Value types</summary>
      <p className="mt-2 text-muted-foreground">Like column types in a database or variable types in code, each property declares what its value holds.</p>
      <dl className="mt-3 grid gap-2 sm:grid-cols-[8rem_1fr_auto] sm:gap-x-4">
        {PROPERTY_TYPES.map((type) => (
          <div key={type} className="contents">
            <dt className="font-medium">{PROPERTY_TYPE_META[type].label}</dt>
            <dd className="text-muted-foreground">{PROPERTY_TYPE_META[type].description}</dd>
            <dd className="mb-2 sm:mb-0">
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{PROPERTY_TYPE_META[type].example}</code>
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
