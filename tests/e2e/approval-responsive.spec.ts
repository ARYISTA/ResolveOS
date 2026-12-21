import { test, expect, escalatedCase, navigate, signInLive } from "./stub/backend";

/** The reviewer must be able to read the whole amount on the button that approves it. */

const CASE_ID = "3d8e1f20-bbbb-4ccc-8ddd-000000000061";

for (const { width, amount, label } of [
  { width: 1440, amount: 42000, label: "Approve full ₹42,000" },
  { width: 1280, amount: 42000, label: "Approve full ₹42,000" },
  { width: 1280, amount: 1234567.89, label: "Approve full ₹12,34,567.89" },
  { width: 1024, amount: 1234567.89, label: "Approve full ₹12,34,567.89" },
  { width: 768, amount: 1234567.89, label: "Approve full ₹12,34,567.89" },
  { width: 375, amount: 1234567.89, label: "Approve full ₹12,34,567.89" },
  { width: 320, amount: 1234567.89, label: "Approve full ₹12,34,567.89" },
]) {
  test(`at ${width}px "${label}" is readable and approves that amount`, async ({ page, backend }) => {
    backend.cases.set(CASE_ID, escalatedCase(CASE_ID, { requestedAmount: amount, transactionAmount: amount }));
    await signInLive(page);
    await navigate(page, "/reviews");
    await page.locator(`a[href="/reviews/${CASE_ID}"]`).first().click();
    const button = page.getByRole("button", { name: label, exact: true });
    await expect(button).toBeVisible();
    // The open sidebar takes 248px and leaves no room for any control on a phone, so close it there.
    if (width < 768) await page.getByRole("button", { name: /collapse sidebar/i }).click();
    await page.setViewportSize({ width, height: 800 });
    await button.scrollIntoViewIfNeeded();

    // The text itself, not only its element, must lie inside the button and the window.
    const box = await button.evaluate((el: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector("span")!);
      const text = range.getBoundingClientRect();
      const outer = el.getBoundingClientRect();
      return {
        text: el.innerText.trim(),
        inside:
          text.left >= outer.left && text.right <= outer.right && text.top >= outer.top && text.bottom <= outer.bottom,
        onScreen: outer.left >= 0 && outer.right <= window.innerWidth,
      };
    });
    expect(box).toEqual({ text: label, inside: true, onScreen: true });

    await button.click();
    await page.getByRole("button", { name: "Confirm full approval" }).click();
    await page.waitForURL("**/reviews");
    const approve = backend.requests.find((r) => r.path === `/api/escalations/${CASE_ID}/approve`);
    expect(approve?.body).toEqual({ amount });
  });
}
