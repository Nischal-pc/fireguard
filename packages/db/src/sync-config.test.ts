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

/** The shared queries under `with:`, by name. */
const withBlock = yaml.slice(yaml.indexOf("\nwith:"), yaml.indexOf("\nstreams:"));
const sharedQueryNames = [...withBlock.matchAll(/^ {2}(\w+): >-/gm)].map((m) => m[1] ?? "");
const sharedQuery = (name: string) =>
  (withBlock.split(new RegExp(`^ {2}${name}: >-`, "m"))[1] ?? "").split(/^ {2}\S/m)[0] ?? "";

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
    for (const name of sharedQueryNames) {
      expect(sharedQuery(name)).toMatch(/user_id = auth\.user_id\(\)/);
      expect(sharedQuery(name)).toMatch(/status != 'completed' AND status != 'cancelled'/);
    }
  });

  it("my_inspections repeats the my_work_orders filter exactly, nothing wider", () => {
    const flat = (q: string) => q.replace(/\s+/g, " ").replace(/\( /g, "(").trim();
    expect(flat(sharedQuery("my_inspections"))).toContain(flat(sharedQuery("my_work_orders")));
    expect(sharedQuery("my_inspections")).not.toMatch(/\bOR\b/i);
    expect(sharedQuery("my_work_orders")).not.toMatch(/\bOR\b/i);
  });

  it("no shared query refers to another (compiles, but fails at runtime)", () => {
    expect(sharedQueryNames).toEqual(["my_work_orders", "my_inspections"]);
    for (const name of sharedQueryNames) {
      for (const other of sharedQueryNames) {
        if (other !== name) expect(sharedQuery(name)).not.toMatch(new RegExp(`\\b${other}\\b`));
      }
    }
  });
});
