import { test, expect, openThresholdsStep } from "./fixtures";

/**
 * Mock mode: labelled simulations, not-found states, evidence taken from the case itself,
 * and keyboard access to the setup wizard's steps.
 */

test.describe("simulated pages are labelled", () => {
  for (const path of ["/security-lab", "/compare"]) {
    test(`${path} says its figures are simulated`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("note", { name: "Simulated data" })).toBeVisible();
    });
  }
});

test.describe("unknown IDs show a not-found state", () => {
  test("case", async ({ page }) => {
    await page.goto("/cases/case-does-not-exist");
    await expect(page.getByRole("heading", { name: "Case not found" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });

  test("escalation", async ({ page }) => {
    await page.goto("/reviews/case-does-not-exist");
    await expect(page.getByRole("heading", { name: "Escalation not found" })).toBeVisible();
  });

  test("policy", async ({ page }) => {
    await page.goto("/policies/pol-does-not-exist");
    await expect(page.getByRole("heading", { name: "Policy document unavailable" })).toBeVisible();
  });
});

test.describe("review evidence", () => {
  test("shows the case's escalation reason and risk", async ({ page }) => {
    await page.goto("/reviews/case-bk-1007");
    await expect(page.getByText("Amount exceeds automated approval threshold (Rs 25,000)")).toBeVisible();
    await expect(page.getByText("Anomaly Risk Assessment").locator("..")).toContainText("High");
    await expect(page.getByRole("button", { name: /Approve full/ })).toBeEnabled();
  });

  test("a rejection needs a reason of at least 10 characters", async ({ page }) => {
    await page.goto("/reviews/case-bk-1007");
    await page.getByRole("button", { name: "Reject..." }).click();
    await page.locator("#reject-comment").fill("short");
    await page.getByRole("button", { name: "Confirm dispute rejection" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "at least 10 characters" })).toBeVisible();
    await expect(page.locator("#reject-comment")).toHaveAttribute("aria-invalid", "true");
  });
});

test.describe("setup wizard", () => {
  test("completed steps can be reached with the keyboard", async ({ page }) => {
    await openThresholdsStep(page);
    const step2 = page.getByRole("button", { name: /STEP 2/ });
    await step2.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Upload policy document" })).toBeVisible();
  });
});
