import { test as base, expect, type Page } from "@playwright/test";

/**
 * Extends Playwright's `test` with a browser-health guard: every test fails if the
 * page logged a console error or warning, threw an uncaught exception, or a
 * same-origin request (JS/CSS chunk, route payload) returned HTTP >= 400.
 * The baseline (Next.js 14) produced none of these, so any occurrence is a regression.
 */
export const test = base.extend<{ browserIssues: string[] }>({
  browserIssues: [
    async ({ page, baseURL }, use) => {
      const issues: string[] = [];
      page.on("pageerror", (err) => issues.push(`pageerror: ${err.message}`));
      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.type() === "warning") {
          issues.push(`console.${msg.type()}: ${msg.text()}`);
        }
      });
      page.on("response", (res) => {
        if (baseURL && res.url().startsWith(baseURL) && res.status() >= 400) {
          issues.push(`HTTP ${res.status()}: ${res.url()}`);
        }
      });
      await use(issues);
      expect(issues, "browser errors, warnings or failed same-origin requests").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/**
 * Non-empty alert texts rendered by the app. Excludes Next.js' route announcer
 * (`#__next-route-announcer__`, role=alert): it was empty in these flows on Next 14,
 * but Next 16 fills it with the document title after client-side navigation.
 */
export async function alertTexts(page: Page): Promise<string[]> {
  const texts = await page
    .locator('[role="alert"]:not(#__next-route-announcer__)')
    .allInnerTexts();
  return texts.map((t) => t.trim()).filter(Boolean);
}

/**
 * Walks the real in-app flow: domain -> company -> sample policy -> thresholds step.
 * Session state is held in memory, so the forms are only reachable via client navigation.
 */
export async function openThresholdsStep(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: /banking/i }).first().click();
  await page.waitForURL("**/setup");
  await page.locator("select").first().selectOption("meridian-bank");
  await page.getByRole("button", { name: /continue to policy upload/i }).click();
  await page.getByRole("button", { name: /use sample policy/i }).click();
  const toReview = page.getByRole("button", { name: /continue to review/i });
  await expect(toReview).toBeEnabled({ timeout: 15_000 });
  await toReview.click();
  await expect(page.getByRole("heading", { name: "Calibrate decision thresholds" })).toBeVisible();
}

/** Completes setup with default thresholds and returns on the dashboard. */
export async function activateMeridianBank(page: Page): Promise<void> {
  await openThresholdsStep(page);
  await page.getByRole("button", { name: /activate policy/i }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Meridian Bank dashboard" })).toBeVisible();
}
