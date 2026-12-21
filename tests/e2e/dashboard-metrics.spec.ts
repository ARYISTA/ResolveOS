import type { Page } from "@playwright/test";
import { test as mockTest, expect, activateMeridianBank } from "./fixtures";
import { test as liveTest, caseDto, navigate, signInLive } from "./stub/backend";

/** "Auto-resolved" counts only cases that no person decided. */

const tile = (page: Page, label: string) =>
  page.getByText(label, { exact: true }).locator("xpath=../following-sibling::div");
const outcome = (page: Page, label: string) =>
  page.getByText(label, { exact: true }).locator("xpath=following-sibling::span");

mockTest("mock mode: a reviewer's decision does not raise Auto-resolved", async ({ page }) => {
  await activateMeridianBank(page);
  const auto = Number(await tile(page, "Auto-resolved").innerText());
  const rejected = Number(await tile(page, "Rejected").innerText());
  const approved = parseInt(await outcome(page, "Resolved (allow)").innerText(), 10);
  expect(auto).toBeGreaterThan(0);
  expect(approved).toBe(auto);

  await navigate(page, "/reviews");
  await page.locator('a[href="/reviews/case-bk-1007"]').first().click();
  await page.getByRole("button", { name: /Approve full/ }).click();
  await page.getByRole("button", { name: "Confirm full approval" }).click();
  await page.waitForURL("**/reviews");

  await page.locator('a[href="/reviews/case-bk-1009"]').first().click();
  await page.getByRole("button", { name: "Reject..." }).click();
  await page.locator("#reject-comment").fill("The evidence does not support the claim.");
  await page.getByRole("button", { name: "Confirm dispute rejection" }).click();
  await page.getByRole("button", { name: "Confirm rejection" }).click();
  await page.waitForURL("**/reviews");

  await navigate(page, "/dashboard");
  await expect(tile(page, "Rejected")).toHaveText(String(rejected + 1));
  await expect(outcome(page, "Resolved (allow)")).toHaveText(new RegExp(`^${approved + 1} `));
  await expect(tile(page, "Auto-resolved")).toHaveText(String(auto));
});

liveTest("Live mode: shows the backend's automated count apart from all approved cases", async ({ page, backend }) => {
  // One automatic refund, one approved and one rejected by a reviewer.
  Object.assign(backend.metrics, {
    totalCases: 3,
    autoResolved: 1,
    rejected: 1,
    casesByOutcome: [
      { outcome: "ALLOW", label: "Resolved (allow)", count: 2, percentage: 67, color: "var(--success)" },
      { outcome: "DENY", label: "Rejected (deny)", count: 1, percentage: 33, color: "var(--danger)" },
    ],
  });
  const id = "3d8e1f20-bbbb-4ccc-8ddd-000000000051";
  backend.cases.set(id, caseDto(id));
  await signInLive(page);
  await navigate(page, "/dashboard");
  await expect(tile(page, "Auto-resolved")).toHaveText("1");
  await expect(outcome(page, "Resolved (allow)")).toHaveText("2 (67%)");
});
