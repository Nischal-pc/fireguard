// Development check for P1.3: ask the API for a PowerSync token, sync once
// as that technician, and print how many rows of each table arrived.
//   pnpm sync:check                      (Ali, the sample technician)
//   pnpm sync:check -- <user id>         (someone else)
// Needs: pnpm db:up, db:migrate, db:seed, sync:up, and the API running.

import { readFileSync } from "node:fs";

const api = "http://localhost:3000";
const fixture = JSON.parse(readFileSync(new URL("../test-data/sample-site.json", import.meta.url)));
const userId = process.argv[2] ?? fixture.users.find((u) => u.role === "technician").id;
const TIMEOUT_MS = 30_000;

const res = await fetch(`${api}/auth/powersync-token`, { headers: { "x-user-id": userId } }).catch(
  (e) =>
    fail(
      `Can't reach the API at ${api} (${e.message}). Start it: pnpm --filter @fireguard/api dev`,
    ),
);
if (res.status === 404) fail("No token route: set PS_DEV_JWT_SECRET in .env and restart the API.");
if (!res.ok) fail(`Token request failed: ${res.status} ${await res.text()}`);
const { token, endpoint } = await res.json();

// Inside this script the PC talks to itself, whatever address tablets use.
const syncUrl = "http://localhost:8080";
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
const stream = await fetch(`${syncUrl}/sync/stream`, {
  method: "POST",
  headers: { Authorization: `Token ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    streams: { include_defaults: true, subscriptions: [] },
    raw_data: true,
    client_id: "powersync-check",
  }),
  signal: controller.signal,
}).catch((e) => fail(`Can't reach PowerSync at ${syncUrl} (${e.message}). Run pnpm sync:up.`));
if (!stream.ok) fail(`PowerSync refused the request: ${stream.status} ${await stream.text()}`);

// Each change to a row is its own operation, so track rows by id.
// shortcut: ids are not tracked per bucket; fine while each row is in one bucket.
const rows = {};
let buffer = "";
const decoder = new TextDecoder();
try {
  for await (const chunk of stream.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
      if (!line) continue;
      const msg = JSON.parse(line);
      for (const op of msg.data?.data ?? []) {
        rows[op.object_type] ??= new Set();
        if (op.op === "PUT") rows[op.object_type].add(op.object_id);
        if (op.op === "REMOVE") rows[op.object_type].delete(op.object_id);
      }
      if (msg.checkpoint_complete) {
        report();
        process.exit(0);
      }
    }
  }
} catch (e) {
  if (controller.signal.aborted) fail(`No complete checkpoint within ${TIMEOUT_MS / 1000}s.`);
  throw e;
} finally {
  clearTimeout(timer);
}
fail("Stream ended before a complete checkpoint.");

function report() {
  console.log(`User ${userId} (tablets use ${endpoint})`);
  const tables = Object.keys(rows)
    .filter((t) => rows[t].size > 0)
    .sort();
  if (tables.length === 0) console.log("  no rows: this user has no open work orders");
  for (const t of tables) console.log(`  ${t.padEnd(18)} ${rows[t].size}`);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
