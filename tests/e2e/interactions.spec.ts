import { test, expect, activateMeridianBank } from "./fixtures";

/**
 * Interaction regression tests for the code paths restructured by the React Hooks v7
 * (React Compiler) lint migration: URL -> input syncing, refresh/retry loaders,
 * preset-driven re-runs, hash-driven chunk selection and form seeding.
 * Written against, and passing on, the Next.js 14 baseline before the migration.
 */

test.describe("URL-driven filters keep their inputs in sync", () => {
  test("cases: search input follows the URL on back navigation", async ({ page }) => {
    await page.goto("/cases");
    const search = page.locator("#search-case-id");
    await search.fill("case-bk-1007");
    await search.press("Enter");
    await expect(page).toHaveURL(/[?&]search=case-bk-1007/);
    await expect(page.locator("tbody tr").first()).toContainText("case-bk-1007");

    await page.goBack();
    await expect(page).toHaveURL(/\/cases$/);
    await expect(search).toHaveValue("");
  });

  test("audit: case ID input follows the URL on back navigation", async ({ page }) => {
    await page.goto("/audit");
    const caseId = page.locator("#filter-case-id");
    await caseId.fill("case-bk-1007");
    await caseId.press("Enter");
    await expect(page).toHaveURL(/[?&]caseId=case-bk-1007/);

    await page.goBack();
    await expect(page).toHaveURL(/\/audit$/);
    await expect(caseId).toHaveValue("");
  });
});

test.describe("refresh buttons reload data", () => {
  test("cases: refresh repopulates the table", async ({ page }) => {
    await page.goto("/cases");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await page.getByRole("button", { name: "Refresh case table" }).click();
    await expect(page.locator("tbody tr").first()).toBeVisible();
  });

  test("audit: refresh repopulates the log", async ({ page }) => {
    await page.goto("/audit");
    await expect(page.getByRole("heading", { name: "Audit log", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Refresh audit records" }).click();
    await expect(page.getByRole("heading", { name: "Audit log", exact: true })).toBeVisible();
  });

  test("reviews: refresh keeps the queue rendered", async ({ page }) => {
    await page.goto("/reviews");
    await expect(page.getByRole("heading", { name: "Human review queue", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Human review queue", exact: true })).toBeVisible();
  });

  test("security lab: reset telemetry reloads the summary", async ({ page }) => {
    await page.goto("/security-lab");
    await expect(page.getByRole("heading", { name: "Security lab", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /reset telemetry/i }).click();
    await expect(page.getByRole("heading", { name: "Security lab", exact: true })).toBeVisible();
  });
});

test.describe("architecture comparison", () => {
  test("initial run completes, and changing the preset re-runs it", async ({ page }) => {
    await page.goto("/compare");
    await expect(page.getByText("Scenario: Failed UPI payment (Rs 2,500) — Valid")).toBeVisible();
    await expect(page.getByRole("button", { name: "Run comparison" })).toBeEnabled();

    await page.locator("#scenario-select").selectOption("bk-hitl-large");
    await expect(page.getByText("Scenario: Unauthorized transaction (Rs 42,000) — Needs human")).toBeVisible();
    await expect(page.getByRole("button", { name: "Run comparison" })).toBeEnabled();
  });
});

test.describe("policy viewer chunk selection", () => {
  const chunk = (page: import("@playwright/test").Page, pageNo: number) =>
    page.getByRole("button").filter({ hasText: new RegExp(`Page ${pageNo}(?!\\d)`) });

  test("a #page=N hash selects that page's chunk on load", async ({ page }) => {
    await page.goto("/policies/pol-banking-v1#page=3");
    await expect(chunk(page, 3)).toHaveAttribute("aria-pressed", "true");
    await expect(chunk(page, 1)).toHaveAttribute("aria-pressed", "false");
  });

  test("clicking a chunk selects it and records the page in the URL hash", async ({ page }) => {
    await page.goto("/policies/pol-banking-v1");
    await expect(chunk(page, 1)).toHaveAttribute("aria-pressed", "true");

    await chunk(page, 5).click();
    await expect(page).toHaveURL(/#page=5$/);
    await expect(chunk(page, 5)).toHaveAttribute("aria-pressed", "true");
    await expect(chunk(page, 1)).toHaveAttribute("aria-pressed", "false");

    // A history entry is pushed for the fragment, as before.
    await page.goBack();
    await expect(page).toHaveURL(/\/policies\/pol-banking-v1$/);
  });

  const historyLength = (page: import("@playwright/test").Page) =>
    page.evaluate(() => window.history.length);

  test("selecting the same chunk repeatedly adds only one history entry", async ({ page }) => {
    await page.goto("/policies/pol-banking-v1");
    await expect(chunk(page, 1)).toHaveAttribute("aria-pressed", "true");
    const initial = await historyLength(page);

    await chunk(page, 5).click();
    await expect(page).toHaveURL(/#page=5$/);
    expect(await historyLength(page)).toBe(initial + 1);

    await chunk(page, 5).click();
    await chunk(page, 5).click();
    await expect(chunk(page, 5)).toHaveAttribute("aria-pressed", "true");
    expect(await historyLength(page)).toBe(initial + 1);

    // One Back leaves the chunk, however often it was clicked.
    await page.goBack();
    await expect(page).toHaveURL(/\/policies\/pol-banking-v1$/);
  });

  test("selecting the chunk already in the URL hash on load adds no history entry", async ({ page }) => {
    await page.goto("/policies/pol-banking-v1#page=3");
    await expect(chunk(page, 3)).toHaveAttribute("aria-pressed", "true");
    const initial = await historyLength(page);

    await chunk(page, 3).click();
    expect(await historyLength(page)).toBe(initial);

    await chunk(page, 5).click();
    await expect(page).toHaveURL(/#page=5$/);
    expect(await historyLength(page)).toBe(initial + 1);
  });

  // Only the URL is asserted after Back: the highlighted chunk does not follow it, on
  // Next.js 14 either.
  test("each different chunk adds one history entry and Back restores the previous URL", async ({ page }) => {
    await page.goto("/policies/pol-banking-v1");
    await expect(chunk(page, 1)).toHaveAttribute("aria-pressed", "true");
    const initial = await historyLength(page);

    await chunk(page, 3).click();
    await expect(page).toHaveURL(/#page=3$/);
    expect(await historyLength(page)).toBe(initial + 1);

    await chunk(page, 5).click();
    await expect(page).toHaveURL(/#page=5$/);
    await expect(chunk(page, 5)).toHaveAttribute("aria-pressed", "true");
    expect(await historyLength(page)).toBe(initial + 2);

    await page.goBack();
    await expect(page).toHaveURL(/#page=3$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/policies\/pol-banking-v1$/);
  });
});

test.describe("settings", () => {
  test("starts unauthenticated with the configured endpoints", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByText("Unauthenticated", { exact: true })).toBeVisible();
    await expect(page.getByPlaceholder("http://localhost:8080")).toHaveValue("http://localhost:8080");
    await expect(page.getByPlaceholder("ws://localhost:8080")).toHaveValue(/^ws:\/\/localhost:8080/);
  });
});

test.describe("customer form seeding", () => {
  test("seeds the first customer's first transaction amount", async ({ page }) => {
    await activateMeridianBank(page);
    await page.locator('a[href="/customer"]').first().click();
    await page.waitForURL("**/customer");
    // Banking fixtures: cust-bk-01's first transaction (txn-bk-01) is Rs 2,500.
    await expect(page.locator("#requestedAmount")).toHaveValue("2500");
  });
});
