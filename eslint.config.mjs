// ESLint 9 flat config. Replaces the legacy .eslintrc.json
// ({"extends": ["next/core-web-vitals", "next/typescript"]}) because Next.js 16
// removed `next lint`; the same two presets are applied here, unchanged.
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Playwright output (git-ignored)
    "test-results/**",
    "playwright-report/**",
    "blob-report/**",
  ]),
]);
