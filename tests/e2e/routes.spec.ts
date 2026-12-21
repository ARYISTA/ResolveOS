import { test, expect } from "./fixtures";

/**
 * Route smoke: every page renders its primary heading/content from a cold load in
 * mock mode, with no browser errors (enforced by the fixture in ./fixtures.ts).
 * `/setup` and `/customer` render their documented empty states on a cold load
 * because session state is in-memory; their forms are covered in forms.spec.ts.
 */
const staticRoutes: { path: string; heading: string }[] = [
  { path: "/", heading: "Dispute and refund resolution" },
  { path: "/audit", heading: "Audit log" },
  { path: "/cases", heading: "Cases" },
  { path: "/compare", heading: "Architecture comparison" },
  { path: "/customer", heading: "No active company configured" },
  { path: "/dashboard", heading: "Meridian Bank dashboard" },
  { path: "/policies", heading: "Policy library" },
  { path: "/reviews", heading: "Human review queue" },
  { path: "/security-lab", heading: "Security lab" },
  { path: "/settings", heading: "Settings" },
  { path: "/setup", heading: "No domain selected" },
];

test.describe("static routes", () => {
  for (const { path, heading } of staticRoutes) {
    test(`${path} renders "${heading}"`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
    });
  }
});

test.describe("key page content", () => {
  test("dashboard shows outcome and latency charts", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Cases by outcome" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Average latency per pipeline stage" })).toBeVisible();
  });

  test("cases table lists cases and opens a case on row click", async ({ page }) => {
    await page.goto("/cases");
    const rows = page.locator("tbody tr");
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThan(0);
    await rows.first().click();
    await page.waitForURL(/\/cases\/[^/]+$/);
    await expect(page.getByText(/execution pipeline/i).first()).toBeVisible();
  });

  test("review queue links to a review", async ({ page }) => {
    await page.goto("/reviews");
    await page.locator('a[href^="/reviews/"]').first().click();
    await page.waitForURL(/\/reviews\/[^/]+$/);
    await expect(page.getByRole("heading", { name: "Reviewer Adjudication" })).toBeVisible();
  });

  test("security lab lists attack vectors", async ({ page }) => {
    await page.goto("/security-lab");
    await expect(page.getByRole("heading", { name: /attack simulation vectors/i })).toBeVisible();
  });

  test("settings shows mode and connectivity sections", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Runtime execution mode" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Backend endpoints & connectivity" })).toBeVisible();
  });
});

test.describe("dynamic routes (cold load)", () => {
  test("/cases/[id] renders the agent pipeline", async ({ page }) => {
    const res = await page.goto("/cases/case-bk-1007");
    expect(res?.status()).toBe(200);
    await expect(page.getByText("case-bk-1007").first()).toBeVisible();
    await expect(page.getByText(/agent roster/i).first()).toBeVisible();
    await expect(page.getByText(/execution pipeline/i).first()).toBeVisible();
  });

  test("/reviews/[id] renders the adjudication layout", async ({ page }) => {
    const res = await page.goto("/reviews/case-bk-1007");
    expect(res?.status()).toBe(200);
    // Structure only here. The panels show the case's own evidence since audit finding F-06
    // was fixed; stubbed-live.spec.ts and states.spec.ts check their content.
    for (const name of [
      "Reviewer Adjudication",
      "AI Recommendation & Confidence",
      "Deterministic Policy Enforcement Point (PEP)",
      "Policy Evidence & Regulatory Citations",
    ]) {
      await expect(page.getByRole("heading", { name })).toBeVisible();
    }
  });

  test("/policies/[id] renders the policy and its chunks", async ({ page }) => {
    const res = await page.goto("/policies/pol-banking-v1");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Refund & Dispute Policy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /extracted chunks/i })).toBeVisible();
  });
});
