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
    data: { events: [{ name: "signup", distinctId: "u1" }, { name: "page_view", distinctId: "u2" }, { name: "page_view", distinctId: "u2" }] },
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
    data: { name: "my_test", distinctId: "me", properties: { source: "e2e" } },
  });
  expect(late.status()).toBe(202);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("row").nth(1)).toContainText("my_test");
  await expect(page.getByRole("row").nth(1)).toContainText("source: e2e");
  expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true);

  // Each event expands to its full details.
  await page.getByRole("button", { name: "Show details for my_test" }).click();
  await expect(page.getByText('"source": "e2e"')).toBeVisible();
  await page.getByRole("button", { name: "Hide details for my_test" }).click();

  // Property chips narrow the list to that value; active filters show as removable chips.
  await page.getByRole("link", { name: "source: e2e" }).click();
  await expect(page).toHaveURL(/prop=source&value=e2e/);
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("1 matching event from the last 7 days")).toBeVisible();
  await page.getByRole("link", { name: "Remove filter Property: source = e2e" }).click();
  await expect(page.getByRole("row")).toHaveCount(5);

  // Search covers user IDs and properties, case-insensitively.
  await page.getByLabel("Search", { exact: true }).fill("U2");
  await page.getByLabel("Search", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/q=U2/);
  await expect(page.getByRole("row")).toHaveCount(3);

  await page.getByRole("link", { name: "Clear all" }).click();
  await page.getByLabel("Event", { exact: true }).selectOption("page_view");
  await expect(page).toHaveURL(/name=page_view/);
  await expect(page.getByRole("row")).toHaveCount(3);

  // Free plan: the audit log is gated, longer analytics ranges are locked.
  await page.goto(`/o/e2e-org-${suffix}/analytics`);
  await expect(page.getByRole("link", { name: "Last 90 days (requires upgrade)" })).toBeVisible();
  await page.goto(`/o/e2e-org-${suffix}/members`);
  await expect(page.getByText("Unlock the audit log")).toBeVisible();

  // Tenant isolation: this user isn't a member of the demo organization.
  const foreign = await page.goto("/o/acme");
  expect(foreign?.status()).toBe(404);
});
