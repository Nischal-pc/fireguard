import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { UPLOADABLE_TABLES } from "@fireguard/shared";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db, SiteFixture } from "./index";
import { seedSite } from "./index";
import { devices, workOrders } from "./schema";
import { createTestDb } from "./testing";

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../test-data/sample-site.json", import.meta.url)),
    "utf8",
  ),
) as SiteFixture;

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(async () => close());

describe("database", () => {
  it("migrations apply to a fresh Postgres", async () => {
    const [row] = await db.select({ n: count() }).from(workOrders);
    expect(row?.n).toBe(0);
  });

  it("seeds the sample site", async () => {
    await seedSite(db, fixture);
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.softrendWo, "SAMPLE-0001"));
    expect(wo?.coordinatorNote).toBe("Morning arrival only.");
    const [d] = await db.select({ n: count() }).from(devices);
    expect(d?.n).toBe(fixture.devices.length);
  });

  it("seeding twice does not duplicate anything", async () => {
    await seedSite(db, fixture);
    const [d] = await db.select({ n: count() }).from(devices);
    expect(d?.n).toBe(fixture.devices.length);
  });
});

async function publication(): Promise<{ tables: string[]; truncate: boolean }> {
  // Db is typed for node-postgres; PGlite returns the same { rows } shape.
  const tables = (await db.execute(
    sql`select tablename from pg_publication_tables where pubname = 'powersync' order by tablename`,
  )) as unknown as { rows: { tablename: string }[] };
  const pub = (await db.execute(
    sql`select pubtruncate from pg_publication where pubname = 'powersync'`,
  )) as unknown as { rows: { pubtruncate: boolean }[] };
  return {
    tables: tables.rows.map((r) => r.tablename),
    truncate: pub.rows[0]?.pubtruncate ?? false,
  };
}

describe("powersync publication", () => {
  it("lists exactly the tables tablets download", async () => {
    expect((await publication()).tables).toEqual([
      "answers",
      "deficiencies",
      "device_results",
      "devices",
      "inspections",
      "photos",
      "sites",
      "wo_disciplines",
      "work_order_techs",
      "work_orders",
    ]);
  });

  it("includes every table a tablet uploads, so uploaded rows stay on the tablet", async () => {
    const { tables } = await publication();
    for (const table of Object.keys(UPLOADABLE_TABLES)) expect(tables).toContain(table);
  });

  it("publishes truncate, which PowerSync requires (PSYNC_S1142)", async () => {
    expect((await publication()).truncate).toBe(true);
  });

  it("refuses TRUNCATE on every published table, so tablets cannot be wiped", async () => {
    for (const table of (await publication()).tables) {
      // Drizzle wraps the Postgres error; the trigger message is in its cause.
      await expect(db.execute(sql.raw(`truncate table "${table}" cascade`))).rejects.toMatchObject({
        cause: { message: expect.stringMatching(/TRUNCATE is not allowed/) },
      });
    }
  });
});
