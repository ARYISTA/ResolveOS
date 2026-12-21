import {
  test,
  expect,
  caseDto,
  escalatedCase,
  allow,
  httpStatusLog,
  navigate,
  problem,
  sendCaseEvent,
  signInLive,
  CUSTOMER_ID,
  POLICY_ID,
  TXN_ID,
  type StubBackend,
} from "./stub/backend";
import type { Page } from "@playwright/test";

/**
 * Live mode client behaviour against a STUBBED backend (see stub/backend.ts): the real
 * client code runs in the browser, and Playwright answers its REST and WebSocket traffic
 * with payloads shaped after the backend's Java DTOs. This is not a run against the real
 * backend; tests/e2e/live covers that and needs a running server.
 */

const CASE_ID = "3d8e1f20-bbbb-4ccc-8ddd-000000000042";

async function openCase(page: Page, backend: StubBackend, record: Record<string, unknown>) {
  backend.cases.set(CASE_ID, record);
  await navigate(page, "/cases");
  await page.locator("tbody tr").first().click();
  await page.waitForURL(`**/cases/${CASE_ID}`);
}

async function openReview(page: Page, backend: StubBackend, record: Record<string, unknown>) {
  backend.cases.set(CASE_ID, record);
  await navigate(page, "/reviews");
  await page.locator(`a[href="/reviews/${CASE_ID}"]`).first().click();
  await page.waitForURL(`**/reviews/${CASE_ID}`);
  await expect(page.getByRole("heading", { name: "Reviewer Adjudication" })).toBeVisible();
}

test.describe("auth and session", () => {
  test.use({ allowedConsole: allow(httpStatusLog(401)) });

  test("a wrong password shows a clear error and no session starts", async ({ page, backend }) => {
    await page.goto("/settings");
    await page.locator("#login-email").fill("admin@meridian.com");
    await page.locator("#login-password").fill("wrong");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    await expect(page.getByText("Unauthenticated", { exact: true })).toBeVisible();
    expect(backend.calls("POST", "/api/auth/login")).toBe(1);
  });

  test("sign-in sends no fabricated token, and Live mode checks the public health endpoint", async ({ page, backend }) => {
    await signInLive(page);
    const health = backend.requests.filter((r) => r.path === "/actuator/health");
    expect(health.length).toBeGreaterThan(0);
    expect(health.every((r) => r.auth === null)).toBe(true);
    expect(backend.calls("GET", "/api/metrics/summary")).toBe(0);
  });
});

test.describe("token refresh", () => {
  test.use({ allowedConsole: allow(httpStatusLog(403)) });

  test("concurrent requests refused for an expired token share one refresh", async ({ page, backend }) => {
    backend.cases.set(CASE_ID, escalatedCase(CASE_ID));
    await signInLive(page);
    const oldToken = `Bearer ${backend.validToken}`;
    const from = backend.requests.length;
    backend.expireAccessToken();
    await navigate(page, "/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Meridian Bank dashboard" })).toBeVisible();
    const refused = backend.requests.slice(from).filter((r) => r.auth === oldToken);
    expect(refused.length, "requests refused in parallel").toBeGreaterThan(1);
    expect(backend.refreshCalls).toBe(1);
    // Every request is retried with the refreshed token.
    const last = backend.requests.filter((r) => r.path === "/api/metrics/summary").at(-1);
    expect(last?.auth).toBe(`Bearer ${backend.validToken}`);
  });
});

test.describe("session expiry", () => {
  test.use({ allowedConsole: allow(httpStatusLog(403), httpStatusLog(401)) });

  test("a refused refresh ends the session and asks to sign in, without mock data", async ({ page, backend }) => {
    await signInLive(page);
    backend.expireAccessToken();
    backend.refreshFails = true;
    await navigate(page, "/dashboard");
    const dialog = page.getByRole("dialog", { name: "Authentication required" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Switch to Mock" })).toBeVisible();
    expect(backend.refreshCalls).toBe(1);
    // Mock mode's seeded cases must not appear in Live mode.
    await expect(page.getByText("case-bk-1001")).toHaveCount(0);
  });
});

test.describe("dashboard", () => {
  test("zero latencies are shown as No data", async ({ page, backend }) => {
    backend.metrics.totalCases = 1;
    backend.cases.set(CASE_ID, caseDto(CASE_ID));
    await signInLive(page);
    await navigate(page, "/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Meridian Bank dashboard" })).toBeVisible();
    await expect(page.getByText("No data").first()).toBeVisible();
  });

  test.describe("without access to the review queue", () => {
    test.use({ allowedConsole: allow(httpStatusLog(403)) });

    test("explains the refusal instead of failing the dashboard", async ({ page, backend }) => {
      backend.metrics.totalCases = 1;
      backend.on("GET", "/api/escalations", (route) =>
        backend.json(route, 403, problem(403, "forbidden", "Access denied"))
      );
      await signInLive(page);
      await navigate(page, "/dashboard");
      await expect(page.getByText("Your account does not have access to the review queue.")).toBeVisible();
    });
  });
});

test.describe("dispute submission", () => {
  test("sends the tenant's UUIDs and starts the case", async ({ page, backend }) => {
    await signInLive(page);
    await navigate(page, "/customer");
    await expect(page.getByText("Metro Mart")).toBeVisible();
    await expect(page.locator("#requestedAmount")).toHaveValue("2500.5");
    await page.locator("#dispute-message").fill("Debited twice at Metro Mart.");
    await page.getByRole("button", { name: /submit dispute/i }).click();
    await page.waitForURL("**/cases/9b2f4e10-aaaa-4bbb-8ccc-000000000001");

    const created = backend.requests.find((r) => r.method === "POST" && r.path === "/api/tickets");
    expect(created?.body).toEqual({
      customerId: CUSTOMER_ID,
      transactionId: TXN_ID,
      requestedAmount: 2500.5,
      message: "Debited twice at Metro Mart.",
    });
    expect(backend.calls("POST", "/api/tickets/9b2f4e10-aaaa-4bbb-8ccc-000000000001/resolve")).toBe(1);
  });

  test.describe("rejected by the backend", () => {
    test.use({ allowedConsole: allow(httpStatusLog(422)) });

    test("shows the backend's message and stays on the form", async ({ page, backend }) => {
      backend.on("POST", "/api/tickets", (route) =>
        backend.json(route, 422, problem(422, "unprocessable", "Requested amount exceeds the transaction amount"))
      );
      await signInLive(page);
      await navigate(page, "/customer");
      await expect(page.getByText("Metro Mart")).toBeVisible();
      await page.locator("#dispute-message").fill("Please refund.");
      await page.getByRole("button", { name: /submit dispute/i }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Requested amount exceeds the transaction amount" })).toBeVisible();
      await expect(page).toHaveURL(/\/customer$/);
      expect(backend.requests.some((r) => r.path.endsWith("/resolve"))).toBe(false);
    });
  });
});

test.describe("evidence review", () => {
  test("shows the case's own recommendation, risk, checks and citations", async ({ page, backend }) => {
    await signInLive(page);
    await openReview(page, backend, escalatedCase(CASE_ID));
    await expect(page.getByText("Stub reasoning from the engine.")).toBeVisible();
    await expect(page.getByText("PARTIAL REFUND")).toBeVisible();
    await expect(page.getByText("64%")).toBeVisible();
    await expect(page.getByText("Card used in a new country")).toBeVisible();
    await expect(page.getByText("Amount exceeds the HITL trigger limit").first()).toBeVisible();
    await expect(page.getByText("Unauthorized debits reported within 3 days are refunded in full.")).toBeVisible();
    // The placeholders the page used to show for every case.
    await expect(page.getByText("89%")).toHaveCount(0);
    await expect(page.getByText("First dispute on this merchant category")).toHaveCount(0);
    await expect(page.getByText("High-Value Transaction Safeguards v1.2")).toHaveCount(0);
  });

  test("a case without engine output says so instead of showing an approval", async ({ page, backend }) => {
    await signInLive(page);
    await openReview(
      page,
      backend,
      escalatedCase(CASE_ID, {
        riskLevel: null,
        nodes: [],
        audit: [],
        resolution: {
          caseId: CASE_ID,
          decision: null,
          recommendedAmount: null,
          confidence: null,
          riskLevel: null,
          policyReferences: [],
          requiresHumanReview: true,
          reasoningSummary: null,
          enforcement: [],
          verdict: null,
          traceId: "trace-1",
        },
      })
    );
    await expect(page.getByText("No evidence: this case has no policy citations.")).toBeVisible();
    await expect(page.getByText("No enforcement checks have been recorded for this case.")).toBeVisible();
    await expect(page.getByText("No risk factors were reported for this case.")).toBeVisible();
    await expect(page.getByText("APPROVE REFUND")).toHaveCount(0);
    await expect(page.getByText("Not available").first()).toBeVisible();
  });

  test("approving names the amount the reviewer confirmed", async ({ page, backend }) => {
    await signInLive(page);
    await openReview(page, backend, escalatedCase(CASE_ID));
    await page.getByRole("button", { name: /Approve full/ }).click();
    await page.getByRole("button", { name: "Confirm full approval" }).click();
    await page.waitForURL("**/reviews");
    const approve = backend.requests.find((r) => r.path === `/api/escalations/${CASE_ID}/approve`);
    expect(approve?.body).toEqual({ amount: 42000 });
  });

  test("rejecting sends the reviewer's reason", async ({ page, backend }) => {
    await signInLive(page);
    await openReview(page, backend, escalatedCase(CASE_ID));
    await page.getByRole("button", { name: "Reject..." }).click();
    await page.locator("#reject-comment").fill("Card was in the customer's possession.");
    await page.getByRole("button", { name: "Confirm dispute rejection" }).click();
    await page.getByRole("button", { name: "Confirm rejection" }).click();
    await page.waitForURL("**/reviews");
    const reject = backend.requests.find((r) => r.path === `/api/escalations/${CASE_ID}/reject`);
    expect(reject?.body).toEqual({ reason: "Card was in the customer's possession." });
  });

  test.describe("decided by someone else", () => {
    test.use({ allowedConsole: allow(httpStatusLog(409)) });

    test("a 409 says the case was already decided and shows its current state", async ({ page, backend }) => {
      await signInLive(page);
      await openReview(page, backend, escalatedCase(CASE_ID));
      await page.getByRole("button", { name: /Approve full/ }).click();
      // Another reviewer decides first.
      backend.cases.set(CASE_ID, { ...escalatedCase(CASE_ID), status: "RESOLVED", ticketStatus: "COMPLETED", outcome: "ALLOW" });
      await page.getByRole("button", { name: "Confirm full approval" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "This case was already decided." })
      ).toContainText("was already decided by another reviewer");
      await expect(page.getByText("Case already adjudicated")).toBeVisible();
      await expect(page.getByRole("button", { name: /Approve full/ })).toBeDisabled();
      await expect(page).toHaveURL(new RegExp(`/reviews/${CASE_ID}$`));
    });
  });
});

test.describe("case detail", () => {
  test("one authenticated socket, events applied in seq order, resync on gap and reconnect", async ({ page, backend }) => {
    const opened: import("@playwright/test").WebSocket[] = [];
    page.on("websocket", (ws) => {
      if (ws.url().includes(`/ws/cases/${CASE_ID}`)) opened.push(ws);
    });
    await signInLive(page);
    await openCase(
      page,
      backend,
      caseDto(CASE_ID, {
        status: "PROCESSING",
        ticketStatus: "PROCESSING",
        lastSeq: 2,
        nodes: [{ node: "INTAKE", status: "SUCCESS", durationMs: 100, output: { summary: "Intake summary" } }],
      })
    );
    await expect.poll(() => backend.caseSockets(CASE_ID).length).toBe(1);
    expect(backend.caseSockets(CASE_ID)[0].url).toContain(`access_token=${encodeURIComponent(backend.validToken)}`);
    const snapshots = () => backend.calls("GET", `/api/tickets/${CASE_ID}`);
    await expect.poll(snapshots).toBeGreaterThanOrEqual(2); // page load + sync on open

    const base = { caseId: CASE_ID, type: "NODE_COMPLETED", durationMs: 50 };
    sendCaseEvent(backend, CASE_ID, { ...base, seq: 3, node: "VALIDATION", output: { summary: "Validation passed by stub" } });
    await expect(page.getByText("Validation passed by stub").first()).toBeVisible();

    sendCaseEvent(backend, CASE_ID, { ...base, seq: 3, node: "VALIDATION", output: { summary: "Duplicate frame" } });
    await page.waitForTimeout(300);
    await expect(page.getByText("Duplicate frame")).toHaveCount(0);

    const beforeGap = snapshots();
    sendCaseEvent(backend, CASE_ID, { ...base, seq: 9, node: "DECISION", output: { summary: "After a gap" } });
    await expect.poll(snapshots).toBeGreaterThan(beforeGap);

    // The server drops the connection: one new socket after the backoff, then a resync.
    const beforeDrop = snapshots();
    await backend.caseSockets(CASE_ID)[0].route.close({ code: 1011, reason: "stub restart" });
    await expect.poll(() => backend.caseSockets(CASE_ID).length, { timeout: 5_000 }).toBe(2);
    await expect.poll(snapshots).toBeGreaterThan(beforeDrop);
    await page.waitForTimeout(2_500);
    expect(backend.caseSockets(CASE_ID).length, "no reconnect loop").toBe(2);

    // Leaving the page closes the socket.
    await navigate(page, "/dashboard");
    await expect.poll(() => opened.every((ws) => ws.isClosed())).toBe(true);
  });

  test("a finished case shows the paid refund and opens no socket", async ({ page, backend }) => {
    await signInLive(page);
    await openCase(
      page,
      backend,
      caseDto(CASE_ID, {
        status: "RESOLVED",
        ticketStatus: "COMPLETED",
        outcome: "ALLOW",
        approvedAmount: 30000,
        lastSeq: 12,
        nodes: [{ node: "EXECUTION", status: "SUCCESS", durationMs: 200, output: { refundRef: "rf_stub_123", amount: 30000 } }],
      })
    );
    const refund = page.getByRole("region", { name: "Refund status" });
    await expect(refund).toContainText("Refund paid");
    await expect(refund).toContainText("rf_stub_123");
    await page.waitForTimeout(500);
    expect(backend.caseSockets(CASE_ID)).toHaveLength(0);
  });

  test("an unknown refund outcome is a failure with the backend's message, not a denial", async ({ page, backend }) => {
    const message =
      "Refund outcome unknown for ticket " + CASE_ID + ": the payment may have been made. Retrying is safe and reuses the same payment request";
    await signInLive(page);
    await openCase(
      page,
      backend,
      caseDto(CASE_ID, {
        status: "REJECTED",
        ticketStatus: "FAILED",
        outcome: "DENY",
        lastSeq: 11,
        nodes: [
          { node: "HUMAN_REVIEW", status: "SUCCESS", durationMs: 1000, output: { decision: "APPROVED", approvedAmount: 30000 } },
          { node: "EXECUTION", status: "FAILED", durationMs: 300, output: { error: message } },
        ],
        audit: [
          { id: "a9", ts: "2026-12-20T10:10:00Z", actor: "System", actorType: "SYSTEM", action: "REFUND_OUTCOME_UNKNOWN", oldState: "PROCESSING", newState: "FAILED", traceId: "t", metadata: { error: message } },
        ],
      })
    );
    await expect(page.getByText("PROCESSING FAILED", { exact: true })).toBeVisible();
    const refund = page.getByRole("region", { name: "Refund status" });
    await expect(refund).toContainText("Refund not confirmed");
    await expect(refund).toContainText(message);
    await expect(page.getByText("DENIED")).toHaveCount(0);
  });

  test.describe("socket refused", () => {
    test.use({
      allowedConsole: allow(httpStatusLog(403), /WebSocket connection to 'ws:\/\/127\.0\.0\.1:9\//),
    });

    test("access refused stops reconnecting and offers a manual retry", async ({ page, backend }) => {
      let ticketReads = 0;
      backend.on("GET", `/api/tickets/${CASE_ID}`, (route) => {
        ticketReads++;
        // The page load succeeds; the probe after the refused handshake is denied.
        return ticketReads === 1
          ? backend.json(route, 200, backend.cases.get(CASE_ID))
          : backend.json(route, 403, problem(403, "forbidden", "Access denied"));
      });
      // Counted in the page: Playwright reports no websocket event for a refused connection.
      await page.addInitScript(() => {
        const Native = window.WebSocket;
        const opened: string[] = [];
        (window as unknown as { __sockets: string[] }).__sockets = opened;
        window.WebSocket = class extends Native {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            opened.push(String(url));
          }
        };
      });
      const attempts = () =>
        page.evaluate(() =>
          (window as unknown as { __sockets: string[] }).__sockets.filter((u) => u.includes("/ws/cases/"))
        );
      // Nothing listens on port 9, so every handshake fails, as a refused one does.
      await signInLive(page, { wsUrl: "ws://127.0.0.1:9" });
      await openCase(page, backend, caseDto(CASE_ID, { status: "PROCESSING", ticketStatus: "PROCESSING" }));
      await expect(page.getByText("Live updates are not available for this case. It may be out of date.")).toBeVisible();
      await page.waitForTimeout(3_000);
      expect(await attempts()).toHaveLength(1);
      await expect(page.getByRole("button", { name: "Reconnect" })).toBeVisible();
    });
  });
});

test.describe("policy viewer", () => {
  test("shows the PDF through a signed URL, not the stored file name", async ({ page, backend }) => {
    await signInLive(page);
    await navigate(page, "/policies");
    await page.locator(`a[href="/policies/${POLICY_ID}"]`).first().click();
    await page.waitForURL(`**/policies/${POLICY_ID}`);
    await expect(page.getByText("4.2 Unauthorized transactions").first()).toBeVisible();
    await expect(page.locator("iframe")).toHaveAttribute("src", /^blob:/);
    expect(backend.calls("POST", `/api/policies/${POLICY_ID}/versions/1/file-url`)).toBe(1);
    expect(backend.calls("GET", `/api/policies/${POLICY_ID}/versions/1/file`)).toBe(1);
  });
});

test.describe("setup", () => {
  test("uploads a policy, follows its ingestion and saves the thresholds", async ({ page, backend }) => {
    const NEW_POLICY = "aaaaaaaa-1111-4222-8333-444444444444";
    let indexed = false;
    backend.on("POST", "/api/policies", (route) =>
      backend.json(route, 202, { policyId: NEW_POLICY, version: 1, status: "PENDING" })
    );
    backend.on("GET", `/api/policies/${NEW_POLICY}`, (route) =>
      backend.json(route, 200, {
        ...backend.policy(),
        id: NEW_POLICY,
        versions: [{ version: 1, updatedAt: "2026-12-21T00:00:00Z", chunkCount: 1, filePath: "new.pdf", fileSizeKb: 10, active: indexed }],
        chunks: indexed ? [{ id: "c1", section: "7.1 Stub section", page: 2, tokenCount: 90, excerpt: "Stub excerpt." }] : [],
      })
    );
    await signInLive(page);
    await navigate(page, "/");
    await page.getByRole("button").filter({ hasText: /banking/i }).first().click();
    await page.waitForURL("**/setup");
    await expect(page.getByText("Meridian Bank").first()).toBeVisible();
    await page.getByRole("button", { name: /continue to policy upload/i }).click();
    await expect(page.getByRole("button", { name: /use sample policy/i })).toHaveCount(0);

    await page.locator('input[type="file"]').setInputFiles({
      name: "refund-policy.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%stub\n"),
    });
    await expect.poll(() => backend.calls("POST", "/api/policies")).toBe(1);
    const tenantSocket = () => backend.sockets.filter((s) => new URL(s.url).pathname === "/ws/tenant");
    await expect.poll(() => tenantSocket().length).toBeGreaterThan(0);
    for (const s of tenantSocket()) {
      s.route.send(JSON.stringify({ type: "INGESTION_PROGRESS", policyId: NEW_POLICY, version: 1, stage: "EMBEDDING", percent: 80, error: null }));
    }
    indexed = true;
    const toReview = page.getByRole("button", { name: /continue to review/i });
    await expect(toReview).toBeEnabled();
    await toReview.click();
    await expect(page.getByText("7.1 Stub section").first()).toBeVisible();

    await expect(page.locator("#autoApproveLimit")).toHaveValue("5000");
    await page.locator("#autoApproveLimit").fill("6000.5");
    await page.getByRole("button", { name: /activate policy/i }).click();
    await page.waitForURL("**/dashboard");
    const saved = backend.requests.find((r) => r.method === "PUT" && r.path === "/api/tenants/current/settings");
    expect(saved?.body).toMatchObject({ autoApproveLimit: 6000.5, hitlTriggerLimit: 25000 });
  });
});
