import { expect, test } from "@playwright/test";
import { demoUsers, mainNav, signIn } from "./helpers";

test.describe("role-based access in the UI", () => {
  test("viewers get read-only analytics and no admin surfaces", async ({ page }) => {
    await signIn(page, demoUsers.viewer);
    const nav = mainNav(page);
    await expect(nav.getByRole("link", { name: "Analytics" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Events" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toBeVisible();
    for (const name of ["API keys", "Billing"]) {
      await expect(nav.getByRole("link", { name })).toHaveCount(0);
    }

    // Typing the URL directly doesn't help: the server checks permissions too.
    for (const path of ["billing", "api-keys"]) {
      await page.goto(`/o/acme/${path}`);
      await expect(page.getByText("You don't have access to this page")).toBeVisible();
    }

    // The organization page shows members read-only and leaves out the audit log.
    await page.goto("/o/acme/settings");
    await expect(page.getByRole("heading", { name: "Members" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Invite member" })).toHaveCount(0);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(page.getByText("Only admins can change settings.")).toBeVisible();
    await expect(page.locator("#name")).toBeDisabled();
    await expect(page.getByRole("heading", { name: "Recent activity" })).toHaveCount(0);
  });

  test("admins manage members below them but can't touch owners or billing", async ({ page }) => {
    await signIn(page, demoUsers.admin);
    await page.goto("/o/acme/settings");
    await expect(page.getByRole("button", { name: "Invite member" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Role for Sam Rivera" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Role for Riley Chen" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Role for Alex Morgan" })).toHaveCount(0);

    // Admins can only grant roles up to their own.
    const options = page.getByRole("combobox", { name: "Role for Sam Rivera" }).locator("option");
    await expect(options).toHaveText(["Admin", "Member", "Viewer"]);

    await page.goto("/o/acme/billing");
    await expect(page.getByText("Only owners can change the plan.")).toBeVisible();
  });

  test("owners see every section", async ({ page }) => {
    await signIn(page, demoUsers.owner);
    const nav = mainNav(page);
    const groups = { Insights: ["Overview", "Analytics", "Events"], Organization: ["Settings", "Billing", "API keys"] };
    for (const [group, links] of Object.entries(groups)) {
      for (const name of links) {
        await expect(nav.getByRole("group", { name: group }).getByRole("link", { name })).toBeVisible();
      }
    }
    await expect(page.getByRole("heading", { name: "Organization Recent Activity" })).toBeVisible();

    // Members, recent activity and settings share one page; the old URLs land on their section.
    await page.goto("/o/acme/activity");
    await expect(page).toHaveURL(/\/o\/acme\/settings#activity$/);
    await expect(page.getByRole("heading", { name: "Recent activity" })).toBeVisible();
    await expect(page.getByText("invited taylor@acme.test")).toBeVisible();
    await page.goto("/o/acme/members");
    await expect(page).toHaveURL(/\/o\/acme\/settings#members$/);
  });
});
