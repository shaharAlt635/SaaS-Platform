import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("there's no landing page: visitors go straight to sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("protected pages redirect to sign-in and come back afterwards", async ({ page }) => {
  await page.goto("/o/acme/analytics");
  await expect(page).toHaveURL(/\/sign-in\?callbackUrl=%2Fo%2Facme%2Fanalytics/);
});

test("a new user signs up, creates an organization, sends events and sees them", async ({ page, request }) => {
  const suffix = `${Date.now()}`;

  await page.goto("/sign-up");
  await page.locator("#name").fill("E2E Tester");
  await page.locator("#email").fill(`e2e-${suffix}@example.com`);
  await page.locator("#password").fill("e2e-password-123");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/onboarding/);
  await page.locator("#org-name").fill(`E2E Org ${suffix}`);
  await expect(page.locator("#org-slug")).toHaveValue(`e2e-org-${suffix}`);
  await page.getByRole("button", { name: "Create organization" }).click();

  // An organization opens on its analytics, which point to API keys until events arrive.
  const orgUrl = new RegExp(`/o/e2e-org-${suffix}/analytics$`);
  await expect(page).toHaveURL(orgUrl);
  await expect(page.getByText("No events in this period")).toBeVisible();

  // Signed in, the root goes straight to the dashboard.
  await page.goto("/");
  await expect(page).toHaveURL(orgUrl);

  // Create an API key; the secret is shown exactly once.
  await page.goto(`/o/e2e-org-${suffix}/api-keys`);
  await page.getByRole("button", { name: "Create key" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#key-name").fill("E2E key");
  await dialog.getByRole("button", { name: "Create key" }).click();
  await expect(dialog.getByText("You won't be able to see this key again.")).toBeVisible();
  const secret = (await dialog.locator("code").textContent())?.trim() ?? "";
  expect(secret).toMatch(/^ak_/);
  await dialog.getByRole("button", { name: "I've saved it" }).click();

  // Ingest through the public API, then see the data in the dashboard.
  const response = await request.post("/api/v1/events", {
    headers: { Authorization: `Bearer ${secret}` },
    data: { events: [{ name: "signup" }, { name: "page_view" }, { name: "page_view" }] },
  });
  expect(response.status()).toBe(202);

  await page.goto(`/o/e2e-org-${suffix}/analytics`);
  await expect(page.getByText("Top events")).toBeVisible();
  await expect(page.locator("li", { hasText: "page_view" })).toContainText("2");

  // The event explorer lists individual events; Refresh pulls in new ones without a page reload.
  await page.goto(`/o/e2e-org-${suffix}/events`);
  await expect(page.getByRole("row")).toHaveCount(4); // header + 3 events
  await page.evaluate(() => ((window as unknown as { __marker: boolean }).__marker = true));
  const late = await request.post("/api/v1/events", {
    headers: { Authorization: `Bearer ${secret}` },
    data: { name: "my_test", properties: { source: "e2e" } },
  });
  expect(late.status()).toBe(202);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("row").nth(1)).toContainText("my_test");
  await expect(page.getByRole("row").nth(1)).toContainText("source: e2e");
  expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true);

  // Each event has its own page, which links back to the list.
  await page.getByRole("link", { name: "my_test" }).first().click();
  await expect(page).toHaveURL(/\/events\/[^/?]+$/);
  await expect(page.getByRole("heading", { name: "my_test", exact: true })).toBeVisible();
  await expect(page.getByText('"source": "e2e"')).toBeVisible();
  await expect(page.getByText("1 in your history.")).toBeVisible();
  await page.getByRole("link", { name: "Events", exact: true }).first().click();
  await expect(page).toHaveURL(/\/events$/);

  // Property chips narrow the list to that value; active filters show as removable chips.
  await page.getByRole("link", { name: "source: e2e" }).click();
  await expect(page).toHaveURL(/prop=source&value=e2e/);
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("1 matching event from the last 7 days")).toBeVisible();
  await page.getByRole("link", { name: "Remove filter Property: source = e2e" }).click();
  await expect(page.getByRole("row")).toHaveCount(5);

  // Search covers event names and properties, case-insensitively.
  await page.getByLabel("Search", { exact: true }).fill("E2E");
  await page.getByLabel("Search", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/q=E2E/);
  await expect(page.getByRole("row")).toHaveCount(2);

  await page.getByRole("link", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/events$/);
  await page.getByLabel("Event", { exact: true }).selectOption("page_view");
  await expect(page).toHaveURL(/name=page_view/);
  await expect(page.getByRole("row")).toHaveCount(3);

  // Sort by any property: it gets its own column, and events without it come last.
  await page.getByRole("link", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/events$/);
  await page.getByLabel("Sort by").selectOption("p:source");
  await expect(page).toHaveURL(/sort=p%3Asource/);
  await expect(page.getByRole("columnheader", { name: /source/ })).toBeVisible();
  await expect(page.getByRole("row").nth(1)).toContainText("my_test");

  // Export what's shown: the dialog says the filters apply and asks whether to keep the sort.
  await page.getByRole("button", { name: "Export" }).click();
  const exportDialog = page.getByRole("dialog");
  await expect(exportDialog).toContainText("The file contains what you see: 4 events");
  await expect(exportDialog).toContainText("Export in your selected sort order (Property “source”, lowest first)?");
  const downloading = page.waitForEvent("download");
  await exportDialog.getByRole("link", { name: "Download CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(new RegExp(`^e2e-org-${suffix}-events-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
  const csv = (await readFile(await download.path(), "utf8")).trim().split("\r\n");
  expect(csv).toHaveLength(5); // header + 4 events
  expect(csv[1]).toContain("my_test");

  // Event types: define one, then turn custom types off so only it is accepted.
  await page.goto(`/o/e2e-org-${suffix}/api-keys#event-types`);
  await page.getByRole("button", { name: "New event type" }).click();
  const typeDialog = page.getByRole("dialog");
  await typeDialog.getByLabel("Event name").fill("page_view");
  await typeDialog.getByLabel("Property 1 key").fill("path");
  await typeDialog.getByRole("button", { name: "Create event type" }).click();
  await expect(page.getByRole("list", { name: "Properties of page_view" })).toContainText("path");

  const customTypes = page.getByRole("switch", { name: /Custom types/ });
  await expect(customTypes).toBeChecked();
  await customTypes.click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("would be rejected: my_test, signup");
  await confirm.getByRole("button", { name: "Turn off custom types" }).click();
  await expect(customTypes).not.toBeChecked();

  const headers = { Authorization: `Bearer ${secret}` };
  const rejected = await request.post("/api/v1/events", { headers, data: { name: "signup" } });
  expect(rejected.status()).toBe(400);
  expect((await rejected.json()).error.message).toContain('"signup" is not a defined event type');
  expect((await request.post("/api/v1/events", { headers, data: { name: "page_view", properties: { path: "/x" } } })).status()).toBe(202);

  // The explorer now shows only the defined event types.
  await page.goto(`/o/e2e-org-${suffix}/events`);
  await expect(page.getByText("Custom types are off")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(4); // header + 3 page views

  // The request log shows every call, and why the rejected one failed.
  await page.getByRole("link", { name: "API requests" }).click();
  await expect(page.getByRole("heading", { name: "API requests" })).toBeVisible();
  await page.getByLabel("Result").selectOption("rejected");
  await expect(page).toHaveURL(/result=rejected/);
  await expect(page.getByRole("row")).toHaveCount(2); // header + the rejected signup
  await page.getByRole("button", { name: /Show details for the invalid events request/ }).click();
  await expect(page.getByText('"signup" is not a defined event type').first()).toBeVisible();

  // Free plan: the audit log is gated, longer analytics ranges are locked.
  await page.goto(`/o/e2e-org-${suffix}/analytics`);
  await expect(page.getByRole("link", { name: "Last 90 days (requires upgrade)" })).toBeVisible();
  await page.goto(`/o/e2e-org-${suffix}/members`);
  await expect(page.getByText("Unlock the audit log")).toBeVisible();

  // Tenant isolation: this user isn't a member of the demo organization.
  const foreign = await page.goto("/o/acme");
  expect(foreign?.status()).toBe(404);
});
