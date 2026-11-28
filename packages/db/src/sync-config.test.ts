import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { UPLOADABLE_TABLES } from "@fireguard/shared";
import { parseSyncConfig } from "@powersync/service-sync-rules";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "./index";
import { createTestDb } from "./testing";

// Compiled with PowerSync's own parser, the same one the service uses at startup.
const yaml = readFileSync(
  fileURLToPath(new URL("../../../infra/powersync/sync-config.yaml", import.meta.url)),
  "utf8",
);
const parsed = parseSyncConfig(yaml, { defaultSchema: "public" });
const sourceTables = parsed.config.getSourceTables().map((t) => t.tablePattern);

/** Every query string under `streams:`, one per list item. */
const queries = yaml
  .slice(yaml.indexOf("\nstreams:"))
  .split(/\n\s+- (?:>-\n)?/)
  .slice(1)
  .map((q) => q.replace(/\s+/g, " ").trim());

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(async () => close());

describe("sync config", () => {
  it("compiles with no errors", () => {
    expect(parsed.errors).toEqual([]);
  });

  it("reads only tables in the powersync publication", async () => {
    // Db is typed for node-postgres; PGlite returns the same { rows } shape.
    const result = (await db.execute(
      sql`select tablename from pg_publication_tables where pubname = 'powersync'`,
    )) as unknown as { rows: { tablename: string }[] };
    const published = result.rows.map((r) => r.tablename);
    for (const table of sourceTables) expect(published).toContain(table);
  });

  it("syncs back every table a tablet uploads, so uploaded rows stay on the tablet", () => {
    for (const table of Object.keys(UPLOADABLE_TABLES)) expect(sourceTables).toContain(table);
  });

  it("never downloads people, billing, audit or outbox tables", () => {
    for (const table of ["users", "customers", "audit_log", "softrend_outbox"]) {
      expect(sourceTables).not.toContain(table);
    }
  });

  it("limits every query to the signed-in technician's open jobs", () => {
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q).toMatch(/\bmy_(work_orders|inspections)\b/);
    // Both shared subqueries lead back to auth.user_id() via my_work_orders.
    expect(yaml).toMatch(/my_work_orders: >-[\s\S]*?user_id = auth\.user_id\(\)/);
    expect(yaml).toMatch(/my_inspections: >-[\s\S]*?IN my_work_orders/);
  });

  it("does not sync closed or cancelled work orders", () => {
    expect(yaml).toMatch(/status != 'completed' AND status != 'cancelled'/);
  });
});
