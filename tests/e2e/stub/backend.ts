import { test as base, expect, type Page, type Route, type WebSocketRoute } from "@playwright/test";

/**
 * A STUBBED backend for exercising the real Live mode client code in the browser.
 *
 * Every REST call to http://localhost:8080 and every WebSocket to ws://localhost:8080 is
 * intercepted by Playwright and answered here, with payloads shaped after the backend's
 * Java DTOs (CaseDetailResponse, ResolutionResultDto, DashboardMetricsResponse, ProblemDetail
 * from GlobalExceptionHandler, ...). No backend runs: passing tests show that the client
 * handles these responses correctly, not that it works against the real server. That is
 * what tests/e2e/live is for.
 */

export const API = "http://localhost:8080";
export const WS = "ws://localhost:8080";
export const PASSWORD = "stub-password"; // not a real credential: the stub accepts only this

export const TENANT_ID = "7f1c2a9e-0b6d-4c1e-9a3f-2d5b8e4f6a10";
export const CUSTOMER_ID = "0d9e7c34-5b1a-4f2e-8c6d-1a2b3c4d5e01";
export const TXN_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c01";
export const TXN_2_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c02";
export const POLICY_ID = "c0ffee00-1234-4abc-8def-001122334455";

type Json = Record<string, unknown>;

function jwt(n: number): string {
  const enc = (v: object) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 900;
  return `${enc({ alg: "HS256" })}.${enc({ sub: "admin@meridian.com", tenantId: TENANT_ID, role: "TENANT_ADMIN", exp, n })}.sig`;
}

/** GlobalExceptionHandler's RFC 7807 body. */
export function problem(status: number, code: string, detail: string): Json {
  return {
    type: `urn:resolvos:error:${code}`,
    title: code,
    status,
    detail,
    instance: "/stub",
    traceId: "trace-stub",
    requestId: "req-stub",
    errors: [],
  };
}

export interface NodeRun {
  node: string;
  status: "RUNNING" | "SUCCESS" | "FAILED";
  durationMs?: number | null;
  output?: Json;
}

/** A CaseDetailResponse. */
export function caseDto(id: string, overrides: Json = {}): Json {
  return {
    id,
    caseId: id,
    caseNumber: id.slice(0, 8).toUpperCase(),
    domain: "BANKING",
    companyId: "meridian-bank",
    customerId: CUSTOMER_ID,
    customerName: "Priya Sharma",
    customerTier: "Gold",
    transactionId: TXN_ID,
    transactionAmount: 42000,
    requestedAmount: 42000,
    approvedAmount: null,
    rejectionReason: null,
    message: "Unauthorized debit on my card.",
    presetId: null,
    presetTag: null,
    triggersHitl: false,
    failNode: null,
    hitlModifiedAmount: null,
    status: "OPEN",
    ticketStatus: "RECEIVED",
    outcome: null,
    ticketOutcome: null,
    riskLevel: null,
    createdAt: "2026-12-20T10:00:00Z",
    completedAt: null,
    traceId: "trace-1",
    eventSeq: 0,
    lastSeq: 0,
    customer: null,
    transaction: null,
    nodes: [],
    resolution: null,
    audit: [],
    ...overrides,
  };
}

export const CITATION = {
  policyId: POLICY_ID,
  version: 1,
  documentName: "Meridian Refund Policy",
  page: 4,
  section: "4.2 Unauthorized transactions",
  chunkId: "chunk-42",
  excerpt: "Unauthorized debits reported within 3 days are refunded in full.",
  score: 0.82,
};

export const CHECKS = [
  { rule: "SCHEMA_VALID", passed: true, reason: "Decision and positive amount are present" },
  { rule: "AMOUNT_WITHIN_LIMIT", passed: false, reason: "Amount exceeds the HITL trigger limit" },
];

/** An escalated case with real evidence from the engine. */
export function escalatedCase(id: string, overrides: Json = {}): Json {
  return caseDto(id, {
    status: "ESCALATED",
    ticketStatus: "AWAITING_HUMAN",
    triggersHitl: true,
    riskLevel: "HIGH",
    lastSeq: 7,
    nodes: [
      { node: "INTAKE", status: "SUCCESS", durationMs: 120, output: { summary: "Intake done" } },
      { node: "VALIDATION", status: "SUCCESS", durationMs: 40, output: {} },
      { node: "POLICY_RETRIEVAL", status: "SUCCESS", durationMs: 300, output: { citations: [CITATION] } },
      {
        node: "DECISION",
        status: "SUCCESS",
        durationMs: 900,
        output: { decision: "PARTIAL_REFUND", recommendedAmount: 30000, confidence: 0.64, reasoningSummary: "Stub reasoning from the engine." },
      },
      { node: "RISK", status: "SUCCESS", durationMs: 80, output: { riskLevel: "HIGH", factors: ["Card used in a new country"] } },
      { node: "ENFORCEMENT", status: "SUCCESS", durationMs: 10, output: { checks: CHECKS, verdict: "ESCALATE", reason: "Amount exceeds the HITL trigger limit" } },
      { node: "HUMAN_REVIEW", status: "RUNNING", durationMs: null, output: {} },
    ],
    resolution: {
      caseId: id,
      decision: "PARTIAL_REFUND",
      recommendedAmount: 30000,
      confidence: 0.64,
      riskLevel: "HIGH",
      policyReferences: [CITATION],
      requiresHumanReview: true,
      reasoningSummary: "Stub reasoning from the engine.",
      enforcement: CHECKS,
      verdict: "ESCALATE",
      traceId: "trace-1",
    },
    audit: [
      { id: "a1", ts: "2026-12-20T10:00:05Z", actor: "PEP", actorType: "SYSTEM", action: "HITL_TRIGGERED", oldState: "PROCESSING", newState: "AWAITING_HUMAN", traceId: "trace-1", metadata: { reason: "Amount exceeds the HITL trigger limit" } },
    ],
    ...overrides,
  });
}

type Handler = (route: Route, body: unknown) => Promise<void> | void;

export class StubBackend {
  tokens = 0;
  validToken = "";
  refreshCalls = 0;
  refreshFails = false;
  readonly requests: { method: string; path: string; body: unknown; auth: string | null }[] = [];
  readonly unexpected: string[] = [];
  readonly cases = new Map<string, Json>();
  readonly sockets: { url: string; route: WebSocketRoute }[] = [];
  readonly overrides = new Map<string, Handler>();
  settings: Json = {
    tenantId: TENANT_ID,
    currency: "INR",
    autoApproveLimit: 5000,
    hitlTriggerLimit: 25000,
    maxRefundPerCustomer: 100000,
    refundPeriodDays: 30,
    refundWindowDays: 90,
    minConfidence: 0.7,
  };
  metrics: Json = {
    totalCases: 0,
    autoResolved: 0,
    escalated: 0,
    rejected: 0,
    totalRefunded: 0,
    avgResolutionTimeMs: 0,
    avgResolutionMs: 0,
    casesByOutcome: [],
    casesOverTime: [],
    stageLatencies: [{ stage: "DECISION", node: "DECISION", label: "Decision", latencyMs: 0, avgMs: 0 }],
    avgLatencyByStage: {},
  };

  constructor(private readonly page: Page) {}

  async install(): Promise<void> {
    await this.page.route(`${API}/**`, (route) => this.handle(route));
    await this.page.routeWebSocket(/^ws:\/\/localhost:8080\/ws\//, (ws) => {
      this.sockets.push({ url: ws.url(), route: ws });
    });
  }

  /** The next REST call is refused like an expired token (Spring answers an empty 403). */
  expireAccessToken(): void {
    this.validToken = "expired-on-purpose";
  }

  /** Handles METHOD + path (exact) instead of the default. */
  on(method: string, path: string, handler: Handler): void {
    this.overrides.set(`${method} ${path}`, handler);
  }

  calls(method: string, path: string): number {
    return this.requests.filter((r) => r.method === method && r.path === path).length;
  }

  caseSockets(id: string) {
    return this.sockets.filter((s) => new URL(s.url).pathname === `/ws/cases/${id}`);
  }

  private cors(origin: string | undefined): Record<string, string> {
    return {
      "Access-Control-Allow-Origin": origin ?? "*",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Request-Id",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    };
  }

  async json(route: Route, status: number, body: unknown): Promise<void> {
    await route.fulfill({
      status,
      headers: { ...this.cors(route.request().headers()["origin"]), "Content-Type": "application/json" },
      body: body === undefined ? "" : JSON.stringify(body),
    });
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers: this.cors(req.headers()["origin"]) });
      return;
    }
    const path = url.pathname;
    let body: unknown = null;
    const raw = req.postData();
    if (raw && (req.headers()["content-type"] ?? "").includes("application/json")) body = JSON.parse(raw);
    const auth = req.headers()["authorization"] ?? null;
    this.requests.push({ method, path, body, auth });

    const override = this.overrides.get(`${method} ${path}`);
    if (path === "/actuator/health") return this.json(route, 200, { status: "UP" });
    if (path === "/api/auth/login") {
      const creds = body as { username?: string; password?: string };
      if (creds?.password !== PASSWORD) return this.json(route, 401, undefined);
      this.validToken = jwt(++this.tokens);
      return this.json(route, 200, { token: this.validToken });
    }
    if (path === "/api/auth/refresh") {
      this.refreshCalls++;
      // A slow refresh, so that concurrent requests all wait for the same one.
      await new Promise((r) => setTimeout(r, 300));
      if (this.refreshFails) return this.json(route, 401, undefined);
      this.validToken = jwt(++this.tokens);
      return this.json(route, 200, { token: this.validToken });
    }
    if (/^\/api\/policies\/[^/]+\/versions\/\d+\/file$/.test(path)) {
      // The signed URL is the credential: no Authorization header.
      return route.fulfill({
        status: 200,
        headers: { ...this.cors(req.headers()["origin"]), "Content-Type": "application/pdf" },
        body: "%PDF-1.4\n%stub\n",
      });
    }
    if (auth !== `Bearer ${this.validToken}`) return this.json(route, 403, undefined);
    if (override) return override(route, body);

    const ticket = path.match(/^\/api\/tickets\/([^/]+)$/);
    const ticketAction = path.match(/^\/api\/tickets\/([^/]+)\/(resolve|retry)$/);
    const review = path.match(/^\/api\/escalations\/([^/]+)\/(approve|reject)$/);

    if (method === "GET" && path === "/api/tenants/current") {
      return this.json(route, 200, { id: TENANT_ID, slug: "meridian-bank", name: "Meridian Bank", domain: "BANKING", createdAt: "2026-01-01T00:00:00Z" });
    }
    if (path === "/api/tenants/current/settings") {
      if (method === "PUT") this.settings = { ...this.settings, ...(body as Json) };
      return this.json(route, 200, this.settings);
    }
    if (method === "GET" && path === "/api/customers") {
      return this.json(route, 200, [
        { id: CUSTOMER_ID, tenantId: TENANT_ID, name: "Priya Sharma", tier: "Gold", historyCount: 2 },
      ]);
    }
    if (method === "GET" && path === `/api/customers/${CUSTOMER_ID}/transactions`) {
      return this.json(route, 200, [
        { id: TXN_ID, tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: "UPI", amount: 2500.5, status: "COMPLETED", merchantOrProduct: "Metro Mart", occurredAt: "2026-12-18T09:00:00Z", forceGatewayFailure: false },
        { id: TXN_2_ID, tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: "CARD", amount: 42000, status: "COMPLETED", merchantOrProduct: null, occurredAt: "2026-12-17T09:00:00Z", forceGatewayFailure: false },
      ]);
    }
    if (method === "GET" && path === "/api/metrics/summary") return this.json(route, 200, this.metrics);
    if (method === "GET" && path === "/api/escalations") {
      return this.json(route, 200, [...this.cases.values()].filter((c) => c.status === "ESCALATED"));
    }
    if (method === "GET" && path === "/api/tickets") {
      const items = [...this.cases.values()];
      return this.json(route, 200, { items, cases: items, totalElements: items.length, totalCount: items.length, page: 1, size: 20, limit: 20, totalPages: 1 });
    }
    if (method === "POST" && path === "/api/tickets") {
      const id = "9b2f4e10-aaaa-4bbb-8ccc-000000000001";
      const input = body as Json;
      const created = caseDto(id, { requestedAmount: input.requestedAmount, message: input.message, ticketStatus: "RECEIVED" });
      this.cases.set(id, created);
      return this.json(route, 201, created);
    }
    if (method === "GET" && ticket) {
      const found = this.cases.get(ticket[1]);
      return found
        ? this.json(route, 200, found)
        : this.json(route, 404, problem(404, "not-found", `Ticket not found: ${ticket[1]}`));
    }
    if (method === "POST" && ticketAction) {
      const found = this.cases.get(ticketAction[1]);
      if (found) found.status = "PROCESSING";
      return this.json(route, 202, { status: "PROCESSING" });
    }
    if (method === "POST" && review) {
      const found = this.cases.get(review[1]);
      if (!found) return this.json(route, 404, problem(404, "not-found", "Case not found"));
      if (found.status !== "ESCALATED") {
        return this.json(route, 409, problem(409, "conflict", `Case ${review[1]} was already decided by another reviewer`));
      }
      found.status = "PROCESSING";
      found.ticketStatus = "PROCESSING";
      return this.json(route, 200, found);
    }
    if (method === "GET" && path === "/api/policies") return this.json(route, 200, [this.policy()]);
    if (method === "GET" && path === `/api/policies/${POLICY_ID}`) return this.json(route, 200, this.policy());
    if (method === "POST" && path === `/api/policies/${POLICY_ID}/versions/1/file-url`) {
      return this.json(route, 200, { url: `/api/policies/${POLICY_ID}/versions/1/file?t=signed`, expiresAt: "2026-12-21T10:05:00Z" });
    }
    if (method === "GET" && path === "/api/audit-logs") return this.json(route, 200, []);

    this.unexpected.push(`${method} ${path}`);
    return this.json(route, 404, problem(404, "not-found", `No stub for ${method} ${path}`));
  }

  policy(): Json {
    return {
      id: POLICY_ID,
      name: "Meridian Refund Policy",
      companyId: "meridian-bank",
      companyName: "Meridian Bank",
      domain: "BANKING",
      currentVersion: 1,
      createdAt: "2026-12-01T00:00:00Z",
      versions: [{ version: 1, updatedAt: "2026-12-01T00:00:00Z", chunkCount: 1, filePath: "policy.pdf", fileSizeKb: 45, active: true }],
      chunks: [{ id: "chunk-42", section: "4.2 Unauthorized transactions", page: 4, tokenCount: 120, excerpt: CITATION.excerpt }],
    };
  }
}

/**
 * Console errors are failures, except the browser's own log line for an HTTP error status
 * that a test provokes on purpose (it names the status code), listed per test.
 */
export const test = base.extend<{ backend: StubBackend; allowedConsole: RegExp | null }>({
  // One pattern (see allow()): a fixture option given as an array is read as [value, options].
  allowedConsole: [null, { option: true }],
  backend: [
    async ({ page, allowedConsole }, use) => {
      const issues: string[] = [];
      page.on("pageerror", (err) => issues.push(`pageerror: ${err.message}`));
      page.on("console", (msg) => {
        if (msg.type() !== "error" && msg.type() !== "warning") return;
        if (allowedConsole?.test(msg.text())) return;
        issues.push(`console.${msg.type()}: ${msg.text()}`);
      });
      const backend = new StubBackend(page);
      await backend.install();
      await use(backend);
      expect(issues, "browser errors or warnings").toEqual([]);
      expect(backend.unexpected, "requests the stub does not implement").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Matches any of the given patterns. */
export const allow = (...patterns: RegExp[]) =>
  new RegExp(patterns.map((p) => p.source).join("|"));

/** The browser's log line for a response with this HTTP status. */
export const httpStatusLog = (status: number) =>
  new RegExp(`Failed to load resource: the server responded with a status of ${status}`);

export async function navigate(page: Page, href: string): Promise<void> {
  await page.locator(`a[href="${href}"]`).first().click();
  await page.waitForURL(`**${href}`);
}

/** Settings: sign in through the UI and switch to Live mode (in-memory session). */
export async function signInLive(page: Page, opts: { wsUrl?: string } = {}): Promise<void> {
  await page.goto("/settings");
  if (opts.wsUrl) {
    await page.getByPlaceholder("ws://localhost:8080").fill(opts.wsUrl);
    await page.getByRole("button", { name: /save endpoints/i }).click();
  }
  await page.locator("#login-email").fill("admin@meridian.com");
  await page.locator("#login-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("JWT in memory", { exact: true })).toBeVisible();
  await page.getByRole("button").filter({ hasText: "Live mode" }).click();
  await expect(page.getByText("Live active", { exact: true })).toBeVisible();
}

/** Sends a WebSocket frame to every open socket for the case. */
export function sendCaseEvent(backend: StubBackend, caseId: string, event: Json): void {
  for (const s of backend.caseSockets(caseId)) s.route.send(JSON.stringify(event));
}
