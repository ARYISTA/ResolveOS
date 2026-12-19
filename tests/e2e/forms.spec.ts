import { test, expect, alertTexts, openThresholdsStep, activateMeridianBank } from "./fixtures";

/**
 * Form validation parity for the two Zod + react-hook-form forms. Expected messages
 * are the exact strings observed on the Next.js 14 / Zod 3 baseline; the upgrade
 * must reproduce them. Inputs are type="number", so non-numeric text cannot be
 * entered by a user; empty input coerces to 0 and hits the min/positive rule.
 */
test.describe("setup: decision thresholds form", () => {
  test("rejects empty limits with per-field messages", async ({ page }) => {
    await openThresholdsStep(page);
    await page.locator("#autoApproveLimit").fill("");
    await page.locator("#hitlLimit").fill("");
    await page.getByRole("button", { name: /activate policy/i }).click();
    await expect
      .poll(() => alertTexts(page))
      .toEqual(["Auto-approve limit must be at least ₹1", "HITL trigger limit must be at least ₹1"]);
    await expect(page).toHaveURL(/\/setup$/);
  });

  test("rejects auto-approve limit above HITL limit", async ({ page }) => {
    await openThresholdsStep(page);
    await page.locator("#autoApproveLimit").fill("90000");
    await page.locator("#hitlLimit").fill("1000");
    await page.getByRole("button", { name: /activate policy/i }).click();
    await expect.poll(() => alertTexts(page)).toEqual(["Auto-approve limit cannot exceed HITL trigger limit"]);
    await expect(page).toHaveURL(/\/setup$/);
  });

  test("accepts valid limits and activates the company", async ({ page }) => {
    await openThresholdsStep(page);
    await page.locator("#autoApproveLimit").fill("5000");
    await page.locator("#hitlLimit").fill("25000");
    await page.getByRole("button", { name: /activate policy/i }).click();
    await page.waitForURL("**/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Meridian Bank dashboard" })).toBeVisible();
  });
});

test.describe("customer: dispute form", () => {
  test.beforeEach(async ({ page }) => {
    await activateMeridianBank(page);
    await page.locator('a[href="/customer"]').first().click();
    await page.waitForURL("**/customer");
    await expect(page.getByRole("heading", { name: "Customer dispute simulator" })).toBeVisible();
  });

  test("rejects empty amount and empty message", async ({ page }) => {
    await page.locator("#requestedAmount").fill("");
    await page.locator("#dispute-message").fill("");
    await page.getByRole("button", { name: /submit dispute/i }).click();
    await expect
      .poll(() => alertTexts(page))
      .toEqual(["Requested amount must be greater than ₹0", "Please provide dispute details or description"]);
    await expect(page).toHaveURL(/\/customer$/);
  });

  test("rejects a negative amount and a whitespace-only message", async ({ page }) => {
    // -100 satisfies the input's native step="100", so validation reaches the Zod schema.
    await page.locator("#requestedAmount").fill("-100");
    await page.locator("#dispute-message").fill("   ");
    await page.getByRole("button", { name: /submit dispute/i }).click();
    await expect
      .poll(() => alertTexts(page))
      .toEqual(["Requested amount must be greater than ₹0", "Please provide dispute details or description"]);
  });

  test("native step validation blocks off-step amounts before Zod runs", async ({ page }) => {
    const amount = page.locator("#requestedAmount");
    await amount.fill("-5");
    await page.locator("#dispute-message").fill("Unauthorized debit on my account");
    await page.getByRole("button", { name: /submit dispute/i }).click();
    expect(await amount.evaluate((el: HTMLInputElement) => el.validity.stepMismatch)).toBe(true);
    expect(await alertTexts(page)).toEqual([]);
    await expect(page).toHaveURL(/\/customer$/);
  });
});
