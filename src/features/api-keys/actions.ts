"use server";

import { revalidatePath } from "next/cache";
import { createApiKey, revokeApiKey } from "@/application/use-cases/api-keys";
import { createEventType, deleteEventType, setCustomEvents, updateEventType } from "@/application/use-cases/event-types";
import type { PropertyType } from "@/domain/event-types";
import { container } from "@/infrastructure/container";
import { runAction } from "@/server/action";
import { getOrgContext } from "@/server/session";

export interface EventTypeFormInput {
  /** Set when editing an existing event type. */
  id?: string;
  name: string;
  description: string;
  properties: Array<{ key: string; type: PropertyType }>;
}

export async function createApiKeyAction(slug: string, name: string) {
  return runAction(async () => {
    const ctx = await getOrgContext(slug);
    const { secret, apiKey } = await createApiKey(container, ctx, { name });
    revalidatePath(`/o/${slug}/api-keys`);
    return { secret, name: apiKey.name };
  });
}

export async function revokeApiKeyAction(slug: string, id: string) {
  return runAction(async () => {
    const ctx = await getOrgContext(slug);
    await revokeApiKey(container, ctx, { id });
    revalidatePath(`/o/${slug}/api-keys`);
    return null;
  });
}

export async function saveEventTypeAction(slug: string, input: EventTypeFormInput) {
  return runAction(async () => {
    const ctx = await getOrgContext(slug);
    const type = input.id ? await updateEventType(container, ctx, input) : await createEventType(container, ctx, input);
    revalidateEventPages(slug);
    return { name: type.name };
  });
}

export async function deleteEventTypeAction(slug: string, id: string) {
  return runAction(async () => {
    const ctx = await getOrgContext(slug);
    await deleteEventType(container, ctx, { id });
    revalidateEventPages(slug);
    return null;
  });
}

export async function setCustomEventsAction(slug: string, enabled: boolean) {
  return runAction(async () => {
    const ctx = await getOrgContext(slug);
    await setCustomEvents(container, ctx, { enabled });
    revalidateEventPages(slug);
    return { enabled };
  });
}

function revalidateEventPages(slug: string) {
  revalidatePath(`/o/${slug}/api-keys`);
  revalidatePath(`/o/${slug}/events`);
}
