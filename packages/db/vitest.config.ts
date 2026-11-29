import { defineConfig } from "vitest/config";

// Each test file starts an in-memory Postgres (PGlite) and runs every
// migration; with all packages testing in parallel that can pass 10 s.
export default defineConfig({ test: { hookTimeout: 60_000 } });
