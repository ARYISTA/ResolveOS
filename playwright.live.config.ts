import { defineConfig, devices } from "@playwright/test";

/**
 * Opt-in live-backend suite (`npm run test:e2e:live`). Not run in CI: it needs a running
 * ResolvOS backend (demo profile) at E2E_API_URL (default http://localhost:8080) whose
 * FRONTEND_ORIGIN matches this server's origin, and the demo credentials in
 * E2E_LIVE_USER / E2E_LIVE_PASSWORD. See docs/SECURITY_UPGRADE.md.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "./tests/e2e/live",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 90_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
