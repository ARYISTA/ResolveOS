# Frontend security upgrade: Next.js 16, React 19, Zod 4, ESLint 9

Branch: `fe-security-upgrade` (based on `m0-green-baseline`). This upgrade supersedes PR #3, whose only failing check was the critical dependency gate.

## Outcome

| Check | Before (`m0-green-baseline`) | After |
|---|---|---|
| `npm audit --omit=dev` | 3 packages: 1 critical, 2 high | **0** |
| `npm audit` (dev included) | 18 packages: 2 critical, 5 high, 11 moderate | **0** |
| CI critical audit gate | failing | passing |
| Overrides / suppressions | none | none |

The production findings before the upgrade:

- `next` 14.2.29: 32 advisories (3 critical, 11 high, 15 moderate, 3 low). The criticals were GHSA-2464-fhr4-w9xw, GHSA-2xp9-vwfh-vxw4 and GHSA-p293-qw3h-jr36. No 14.x release fixes them; they are fixed in ≥15.5.28 or ≥16.4.1.
- `postcss`, bundled by Next: high (GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849) and moderate. next 16.5.3 bundles postcss 8.5.23, which is fixed.
- `zod` 3.x: high (GHSA-mrhx-c7xc-m3w5). Fixed in ≥4.6.6.

## Versions

| Package | Before | After | Why this version |
|---|---|---|---|
| next | 14.2.29 | 16.5.3 (exact pin, as before) | Fixes all next criticals plus GHSA-pc58 (≥16.4.5). Bundles fixed postcss. |
| eslint-config-next | 14.2.29 | 16.5.3 (exact pin) | Must match next. |
| react, react-dom | ^18.3.1 | ^19.3.1 | Next ≥15 requires React 19. |
| @types/react / @types/react-dom | ^18 | ^19.3.4 / ^19.3.0 | Match React 19. |
| eslint | ^8 | ^9.39.5 | eslint-config-next 16 requires ESLint ≥9 (flat config). |
| zod | ^3.23.8 | ^4.6.7 | Fixes GHSA-mrhx (≥4.6.6). |
| @hookform/resolvers | ^3.9.1 | ^7.0.22 | Required for Zod 4 types. Peer: zod ^3.25 or ^4, react-hook-form ^7.55. |
| @playwright/test | none | 1.66.1 (dev) | New regression suite. |

Peer ranges were checked for every installed React dependency: Radix 1.x/2.x, lucide-react 0.460, react-hook-form 7.90 and @tanstack/react-query 5. All accept React 19. TypeScript stays at 5.9.

The lockfile also picked up in-range, dev-only fixes through `npm audit fix` (no `--force`): cross-spawn 7.1.1 (critical, Windows-only command injection) and semver 6.3.2 (moderate). `package.json` was unchanged by this step.

## Breaking changes and migration decisions

### Zod 4 and @hookform/resolvers 7 (commit `e34784b`)

- `invalid_type_error` was removed. Both schemas now use `error: (iss) => iss.code === "invalid_type" ? "Enter a valid amount" : undefined`. Only the invalid-type issue gets the custom text; every other message is unchanged.
- The input type of `z.coerce` is now `unknown`. Forms are typed as `useForm<z.input<S>, unknown, z.output<S>>`, so the submit handler receives the parsed numbers.
- `z.record()` now requires a key schema: `z.record(z.string(), z.unknown())`.

### Next.js 16 and React 19 (commit `f958ecb`)

- **`next lint` was removed.** The `lint` script is now `eslint .`, with `eslint.config.mjs` (flat config) applying the same `core-web-vitals` and `typescript` presets as the old `.eslintrc.json`. `next build` no longer lints, but CI runs `npm run lint` as a separate step.
- **Turbopack** is now the default for `next build`. The build passes without the `--webpack` fallback.
- **tsconfig.json** was rewritten by `next build` (`jsx: react-jsx`, `target: ES2017`, `.next/dev/types` include). These changes are framework-mandated and kept as generated to avoid churn.
- **Route announcer:** Next 16 fills its `role="alert"` announcer with the page title after client navigation. The test helper `alertTexts()` now excludes `#__next-route-announcer__`. Form-message assertions are unchanged.
- No other Next 15/16 breaking changes apply: there is no middleware, no `next/image`, no synchronous request APIs, and every page is a client component.

### React Hooks v7 lint findings (commit `ff98718`)

`eslint-plugin-react-hooks` v7 (React Compiler rules) reported 19 errors and 1 warning. All were fixed without turning any rule off, apart from the one single-line disable described below. The refactor introduced one behaviour regression, in policy viewer history; it was found in review and has been fixed (see below).

| Rule | Where | Fix |
|---|---|---|
| set-state-in-effect: mirroring URL/context into local inputs | audit, cases, settings, setup | Adjust state during render, keyed on the previous value (react.dev, "adjusting some state when a prop changes"). |
| set-state-in-effect: fetch-on-change | audit, cases, dashboard, policies, policy detail, reviews, security lab | Loaders set state only in promise callbacks. All API functions are `async`, so there is no synchronous throw path. Refresh/Retry buttons call a handler that shows the loading state first. When the query changes, the loading state is entered during render. |
| set-state-in-effect | compare | Preset changes re-run in the `<select>` handler instead of an effect. `isRunning` starts `true` for the mount run. |
| set-state-in-effect | settings | The in-memory token is read in a lazy initialiser. It is always null on a full load, so this is hydration-safe. |
| immutability | policy detail | `location.hash = …` becomes `history.pushState(…)`, called only when the hash changes. Nothing listens for `hashchange` or uses `:target`. |
| preserve-manual-memoization | cases, dashboard | Depend on a plain `companyId` instead of `activeCompany?.id`. |
| incompatible-library | customer | `useWatch` instead of `watch()`. This exposed one more finding: the selections are seeded during render, and the seeded amount is written to the form store from an effect. |

One justified single-line disable remains, in `src/app/policies/[id]/page.tsx`: reading `location.hash` after hydration is a deliberate two-pass render, because `window` does not exist during server rendering.

#### Regression found in review: duplicate history entries in the policy viewer (fixed)

- **Symptom:** clicking the same policy chunk repeatedly added a browser history entry each time, so Back appeared stuck on that chunk. Next 14 added one entry only.
- **Cause:** `ff98718` replaced `location.hash = …` with `history.pushState(…)`. Browsers add no entry when `location.hash` is set to its current value, but `pushState` always adds one. The original tests clicked each chunk once, so they did not catch it.
- **Fix:** `pushState` is called only when the target hash differs from the current one.

| Clicks on the page 5 chunk | Next 14 | Before the fix | After the fix |
|---|---|---|---|
| `history.length` after 0, 1, 2, 3 clicks | 2, 3, 3, 3 | 2, 3, 4, 5 | 2, 3, 3, 3 |
| URL after one Back | no hash | `#page=5` | no hash |

Existing limitation, kept as it was on Next 14: Back and Forward restore the URL, but the highlighted chunk does not follow it.

## Test evidence

All of the following were run locally on Windows with Node 24 and Chromium.

| Suite | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | pass |
| Lint | `npm run lint` | 0 errors, 0 warnings |
| Production build | `npm run build` | pass (Turbopack) |
| UI regression (mock mode) | `npm run test:e2e` | 39/39, including the 3 history tests added with the fix above. The original 36 also passed 108/108 with `--repeat-each=3`. |
| Same suite on the Next 14 baseline | run against `e34784b` | 39/39. The interaction and history tests pin existing behaviour. |
| Hooks refactor alone on Next 14 | typecheck, `next lint`, build, e2e | all pass, 36/36 (before the history tests were added) |
| Clean install | `npm ci` then all of the above | pass |
| Live backend (opt-in) | `npm run test:e2e:live` | identical on baseline and upgrade (see below) |

The mock-mode suite covers:

- all 11 static routes and 3 dynamic routes, with key content;
- setup and customer form validation, with exact messages;
- URL→input syncing, Refresh/Retry buttons, compare preset re-run, policy chunk selection (hash and click), and customer amount seeding;
- policy viewer history: repeated clicks on one chunk, a click on the chunk already in the URL, one entry per different chunk, and the URL after Back.

A fixture fails every test on any console error or warning, uncaught exception, or same-origin HTTP ≥400.

### Live backend run

The live run used a disposable pgvector container bound to localhost, throwaway random credentials, and the existing backend jar with the demo profile. The backend repository was not modified. One journey covers UI login (`POST /api/auth/login` 200, JWT held in memory), switching to Live mode, the dashboard (`/api/metrics/summary` 200), the cases table showing a backend ticket, case detail rendering with an accepted `/ws/cases/{id}` handshake, and the review queue (`/api/escalations` 200). **It passes on both Next 14 and Next 16.**

During the upgrade, two tests were marked `test.fail()` because they document defects that **exist on the Next 14 baseline too** (issues 1 and 2 below). A fix for issue 1 has since been merged and its marker removed, but its live behaviour is still to be verified (see issue 1); issue 2 was fixed on branch `fe-live-reliability` and its marker removed (see the status note after the issue list). When a defect is fixed, Playwright flags the test so the marker can be removed.

These results come from localhost against a demo backend. They are not evidence of production readiness.

To reproduce, start the backend (demo profile) with `FRONTEND_ORIGIN=http://127.0.0.1:3100`, then run `E2E_LIVE_PASSWORD=<demo password> npm run test:e2e:live`. `E2E_API_URL` and `E2E_LIVE_USER` are optional. Each run creates tickets, so point it only at a disposable instance.

## Pre-existing issues found (not fixed in the upgrade: out of scope, or in another repository)

1. **Case detail WebSocket reconnect loop (frontend).** The subscription effect in `src/app/cases/[id]/page.tsx` depended on the whole `caseRecord` object. Every socket `open` called `onReconnect` → `loadCaseSnapshot` → `setCaseRecord(newObject)`, which re-ran the effect, closed the socket and reopened it. The live run measured about 50 ticket fetches and as many socket reconnects within roughly 3 seconds, on both versions (49 on Next 16, 52 on Next 14). **Fix merged after the upgrade:** the effect now depends only on the primitive fields it uses. It was merged through PR #5 (`615666f`). **Live behaviour not yet verified for this PR:** `615666f` reported one socket and two ticket fetches in its live test, but that result has not been independently reproduced, and the live suite has not been run on the merged branch. CI does not run the live suite. Run `npm run test:e2e:live` before relying on this fix.
2. **Live dispute submission (frontend and backend contract).** The UI sends mock IDs (`cust-bk-01`, `txn-bk-01`), but `CreateTicketRequest` expects UUIDs. The backend answers 500 instead of 400, and the customer submit handler does not catch the rejected promise, which surfaces as an uncaught page error.
3. **Missing WebSocket endpoints (backend).** The frontend opens `/ws/escalations` and `/ws/policies/{id}`, but the backend only registers `/ws/tenant` and `/ws/cases/*`.
4. **WebSocket authentication (backend).** `/ws/cases/*` accepts handshakes without `access_token`, and allowed origin patterns include `*`.
5. **Unauthenticated metrics (backend).** `GET /api/metrics/summary` returns 200 without a token.
6. **Demo seed data has no tickets**, so the live review queue is empty. The adjudication page content is static (audit finding F-06) and is covered in mock mode.

**Status on branch `fe-live-reliability` (2026-12-21).** Issues 2, 3 and 6 (F-06) are fixed in the frontend: disputes use the tenant's customers and transactions (UUIDs) and errors are shown in the form; escalation and ingestion events use `/ws/tenant`; the review page shows each case's own evidence or an explicit empty state. Issue 1 is addressed by a rewritten case subscription (one shared, ref-counted socket per case with backoff, sequence numbers and resync). The client now sends `access_token` on every socket and uses `/actuator/health` for connection checks, matching backend issues 4 and 5, which the backend branch `m1-money-path-integrity` fixes. These fixes are tested in mock mode and against a **stubbed** backend (`tests/e2e/stubbed-live.spec.ts`, Playwright request and WebSocket interception). **The live suite has not been run on this branch**, because no backend or database was available. Run `npm run test:e2e:live` before relying on the live behaviour.

## CI

The workflow is unchanged apart from the existing `e2e` job, which builds and runs the mock-mode suite. Permissions stay at `contents: read`, and the critical gate `npm audit --omit=dev --audit-level=critical` is unchanged. Production now audits clean at every severity, so raising the gate to `--audit-level=high` is a possible follow-up. That is a policy decision left to the maintainers.

## Rollback

Revert the merge, or check out `m0-green-baseline`. The commits are layered so they can be reverted individually: the Zod migration (`e34784b`), the hooks refactor (`ff98718`, which also works on Next 14) and the dependency upgrade (`f958ecb`).
