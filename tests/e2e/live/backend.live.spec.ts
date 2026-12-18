import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { activateMeridianBank } from "../fixtures";

/**
 * Live-backend smoke tests against a running ResolvOS backend (demo profile, seeded
 * data). Session state is in memory, so each test drives one page with client-side
 * navigation. Opt-in: `npm run test:e2e:live` (see playwright.live.config.ts).
 * Each run writes tickets to the backend database: use a disposable demo instance only.
 *
 * Tests marked test.fail() document defects that pre-date the Next.js 16 upgrade
 * (identical on the Next.js 14 baseline). Playwright reports them as failures once the
 * defect is fixed, so the marker must then be removed.
 */
const API_URL = process.env.E2E_API_URL ?? "http://localhost:8080";
const WS_URL = API_URL.replace(/^http/, "ws");
const USER = process.env.E2E_LIVE_USER ?? "admin@meridian.com";
const PASSWORD = process.env.E2E_LIVE_PASSWORD;

test.skip(!PASSWORD, "E2E_LIVE_PASSWORD is not set");

type WsEntry = { url: string; error?: string; closed: boolean };
type Observations = { api: string[]; websockets: WsEntry[]; pageErrors: string[] };

function observe(page: Page): Observations {
  const obs: Observations = { api: [], websockets: [], pageErrors: [] };
  page.on("response", (res) => {
    if (res.url().startsWith(API_URL)) {
      obs.api.push(`${res.request().method()} ${new URL(res.url()).pathname} -> ${res.status()}`);
    }
  });
  page.on("websocket", (ws) => {
    const entry: WsEntry = {
      url: ws.url().replace(/access_token=[^&]+/, "access_token=<redacted>"),
      closed: false,
    };
    obs.websockets.push(entry);
    ws.on("socketerror", (e) => (entry.error = String(e)));
    ws.on("close", () => (entry.closed = true));
  });
  page.on("pageerror", (e) => obs.pageErrors.push(e.message.slice(0, 200)));
  return obs;
}

async function navigate(page: Page, href: string) {
  await page.locator(`a[href="${href}"]`).first().click();
  await page.waitForURL(`**${href}`);
}

/** Creates one ticket through the API with real seeded customer/transaction UUIDs. */
async function seedTicket(request: APIRequestContext): Promise<string> {
  const login = await request.post(`${API_URL}/api/auth/login`, {
    data: { username: USER, password: PASSWORD },
  });
  expect(login.status()).toBe(200);
  const headers = { Authorization: `Bearer ${(await login.json()).token}` };
  const customers = await (await request.get(`${API_URL}/api/customers`, { headers })).json();
  const txns = await (
    await request.get(`${API_URL}/api/customers/${customers[0].id}/transactions`, { headers })
  ).json();
  const ticket = await request.post(`${API_URL}/api/tickets`, {
    headers,
    data: {
      customerId: customers[0].id,
      transactionId: txns[0].id,
      message: "E2E live smoke: failed UPI debit not reversed",
      requestedAmount: 2500,
    },
  });
  expect(ticket.status()).toBe(201);
  return (await ticket.json()).id as string;
}

/** Settings: point the client at the backend, log in through the UI, enable Live mode. */
async function loginAndGoLive(page: Page) {
  await navigate(page, "/settings");
  await page.getByPlaceholder("http://localhost:8080").fill(API_URL);
  await page.getByPlaceholder("ws://localhost:8080").fill(WS_URL);
  await page.getByRole("button", { name: /save endpoints/i }).click();

  const loginForm = page.locator("form").filter({ has: page.locator('input[type="password"]') });
  await loginForm.locator('input[type="text"]').fill(USER);
  await loginForm.locator('input[type="password"]').fill(PASSWORD!);
  const loginResponse = page.waitForResponse((r) => r.url() === `${API_URL}/api/auth/login`);
  await loginForm.locator('button[type="submit"]').click();
  expect((await loginResponse).status()).toBe(200);
  await expect(page.getByText("JWT in memory", { exact: true })).toBeVisible();

  await page.getByRole("button").filter({ hasText: "Live mode" }).click();
  await expect(page.getByText("Live active", { exact: true })).toBeVisible();
}

/** Opens the seeded ticket's detail page from the live cases table. */
async function openSeededCase(page: Page, ticketId: string) {
  const tickets = page.waitForResponse((r) => r.url().startsWith(`${API_URL}/api/tickets?`));
  await navigate(page, "/cases");
  expect((await tickets).status()).toBe(200);
  const row = page.locator("tbody tr").filter({ hasText: ticketId.slice(0, 8).toUpperCase() });
  await expect(row.first()).toBeVisible();
  await row.first().click();
  await page.waitForURL(`**/cases/${ticketId}`);
}

async function attach(testInfo: import("@playwright/test").TestInfo, data: unknown) {
  await testInfo.attach("live-observations.json", {
    body: JSON.stringify(data, null, 2),
    contentType: "application/json",
  });
}

test("login, Live mode, REST pages, case WebSocket handshake and review queue", async ({
  page,
  request,
}, testInfo) => {
  const obs = observe(page);
  try {
    const ticketId = await seedTicket(request);
    await page.goto("/");

    await test.step("log in through the UI and enable Live mode", () => loginAndGoLive(page));

    await test.step("dashboard loads metrics from the backend", async () => {
      const metrics = page.waitForResponse((r) => r.url().startsWith(`${API_URL}/api/metrics/summary`));
      await navigate(page, "/dashboard");
      expect((await metrics).status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });

    await test.step("case detail renders and the case WebSocket handshake is accepted", async () => {
      const wsOpened = page.waitForEvent("websocket", (ws) =>
        ws.url().startsWith(`${WS_URL}/ws/cases/${ticketId}`)
      );
      await openSeededCase(page, ticketId);
      await expect(page.getByText(/execution pipeline/i).first()).toBeVisible();
      const ws = await wsOpened;
      await page.waitForTimeout(1_000); // a rejected handshake surfaces as a socket error
      expect(obs.websockets.find((w) => w.url === ws.url())?.error, "handshake error").toBeUndefined();
    });

    await test.step("review queue renders from the backend", async () => {
      const escalations = page.waitForResponse((r) => r.url().startsWith(`${API_URL}/api/escalations`));
      await navigate(page, "/reviews");
      expect((await escalations).status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Human review queue", exact: true })).toBeVisible();
    });

    expect(obs.pageErrors, "uncaught page errors").toEqual([]);
  } finally {
    await attach(testInfo, obs);
  }
});

test("case detail keeps one stable WebSocket connection", async ({ page, request }, testInfo) => {
  test.fail(
    true,
    "Pre-existing (also on Next.js 14): the subscription effect in cases/[id]/page.tsx depends " +
      "on the caseRecord object; each socket 'open' triggers onReconnect -> loadCaseSnapshot -> " +
      "setCaseRecord(new object) -> effect re-run -> socket closed and reopened, looping."
  );
  const obs = observe(page);
  try {
    const ticketId = await seedTicket(request);
    await page.goto("/");
    await loginAndGoLive(page);
    await openSeededCase(page, ticketId);
    await page.waitForTimeout(3_000);
    const caseSockets = obs.websockets.filter((w) => w.url.includes(`/ws/cases/${ticketId}`));
    expect(caseSockets.length, "case WebSocket connections opened within 3s").toBeLessThanOrEqual(2);
  } finally {
    await attach(testInfo, obs);
  }
});

test("customer dispute submitted in Live mode creates a ticket", async ({ page }, testInfo) => {
  test.fail(
    true,
    "Pre-existing (also on Next.js 14): the UI sends mock IDs (cust-bk-01/txn-bk-01) while " +
      "CreateTicketRequest expects UUIDs; the backend answers 500 (not 400), and the rejected " +
      "createCase promise is not caught by the submit handler (uncaught page error)."
  );
  const obs = observe(page);
  try {
    await activateMeridianBank(page);
    await loginAndGoLive(page);
    await navigate(page, "/customer");
    await page.locator("#dispute-message").fill("E2E live smoke via UI");
    const created = page.waitForResponse(
      (r) => r.url() === `${API_URL}/api/tickets` && r.request().method() === "POST"
    );
    await page.getByRole("button", { name: /submit dispute/i }).click();
    expect((await created).status()).toBe(201);
    expect(obs.pageErrors, "uncaught page errors").toEqual([]);
  } finally {
    await attach(testInfo, obs);
  }
});
