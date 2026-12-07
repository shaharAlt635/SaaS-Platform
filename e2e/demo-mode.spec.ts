import { expect, test } from "@playwright/test";
import { DEMO } from "../src/config/demo";
import { signIn } from "./helpers";

/**
 * Public-demo protections. Runs only against a server started with DEMO_MODE=true:
 *   E2E_DEMO_MODE=1 npx playwright test demo-mode
 * Also works as a smoke test for the live deployment (set E2E_BASE_URL).
 */
test.skip(!process.env.E2E_DEMO_MODE, "requires a server running with DEMO_MODE=true");

test("sign-in lists the demo accounts as text, and there's no way to add accounts", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
  const accounts = page.getByRole("region", { name: "Demo accounts" });
  await expect(accounts).toContainText(DEMO.password);
  for (const { email } of DEMO.accounts) await expect(accounts).toContainText(email);
  await expect(page.getByRole("link", { name: "Sign up" })).toHaveCount(0);

  await page.goto("/sign-up");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("the demo workspace is read-only and can't invite anyone", async ({ page }) => {
  await signIn(page, DEMO.ownerEmail);
  await expect(page.getByText("Shared demo workspace")).toBeVisible();

  // Mutations are rejected by the server even for the owner, and nothing changes.
  await page.goto("/o/acme/members");
  await expect(page.getByRole("button", { name: "Invite member" })).toBeDisabled();
  await page.goto("/o/acme/settings");
  await page.locator("#name").fill("Hijacked Inc");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/shared demo workspace, so changes are disabled/)).toBeVisible();
  await page.reload();
  await expect(page.locator("#name")).toHaveValue("Acme Inc");

  // Demo accounts can't be modified or locked out.
  await page.goto("/account");
  await page.locator("#name").fill("Someone Else");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Demo accounts can't be changed")).toBeVisible();
});

test("nobody can sign up, reset passwords on demo addresses, or trigger the reset job", async ({ request }) => {
  for (const email of ["taylor@acme.test", `visitor-${Date.now()}@example.com`]) {
    const signUp = await request.post("/api/auth/sign-up/email", { data: { name: "Visitor", email, password: "visitor-password" } });
    expect(signUp.status()).toBe(403);
  }

  const reset = await request.post("/api/auth/request-password-reset", { data: { email: "demo@acme.test", redirectTo: "/reset-password" } });
  expect(reset.status()).toBe(403);

  const cron = await request.get("/api/cron/reset-demo", { headers: { Authorization: "Bearer guess" } });
  expect([401, 404]).toContain(cron.status());
});
