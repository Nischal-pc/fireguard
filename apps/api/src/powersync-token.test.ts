import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Db, type SiteFixture, schema, seedSite } from "@fireguard/db";
import { createTestDb } from "@fireguard/db/testing";
import { newId } from "@fireguard/shared";
import type { FastifyInstance } from "fastify";
import { jwtVerify } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  devAuthFromEnv,
  POWERSYNC_AUDIENCE,
  POWERSYNC_KEY_ID,
  TOKEN_TTL_SECONDS,
} from "./powersync-token";
import { buildServer } from "./server";

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../test-data/sample-site.json", import.meta.url)),
    "utf8",
  ),
) as SiteFixture;
const techId = fixture.users.find((u) => u.role === "technician")?.id ?? "";
// Test-only key: 32 bytes of zeros, base64url. Never a real secret.
const secret = Buffer.alloc(32).toString("base64url");
const url = "http://192.168.1.20:8080";

let db: Db;
let close: () => Promise<void>;
let app: FastifyInstance;
let appWithoutSecret: FastifyInstance;
const deletedUserId = newId();

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  await seedSite(db, fixture);
  await db.insert(schema.users).values({
    id: deletedUserId,
    name: "Former Technician",
    email: "former@example.com",
    role: "technician",
    deletedAt: new Date(),
  });
  app = buildServer({ db, powersyncDevAuth: { secret, url } });
  appWithoutSecret = buildServer({ db });
});
afterAll(async () => {
  await app.close();
  await appWithoutSecret.close();
  await close();
});

const get = (server: FastifyInstance, userId?: string) =>
  server.inject({
    method: "GET",
    url: "/auth/powersync-token",
    headers: userId ? { "x-user-id": userId } : {},
  });

describe("GET /auth/powersync-token", () => {
  it("requires sign-in (401 without x-user-id)", async () => {
    expect((await get(app)).statusCode).toBe(401);
  });

  it("refuses an unknown user (403)", async () => {
    expect((await get(app, newId())).statusCode).toBe(403);
  });

  it("refuses a soft-deleted user (403)", async () => {
    expect((await get(app, deletedUserId)).statusCode).toBe(403);
  });

  it("signs a token PowerSync accepts: subject, audience, key id, short expiry", async () => {
    const res = await get(app, techId);
    expect(res.statusCode).toBe(200);
    const body = res.json<{ token: string; endpoint: string; expiresAt: string }>();
    expect(body.endpoint).toBe(url);
    const { payload, protectedHeader } = await jwtVerify(
      body.token,
      Buffer.from(secret, "base64url"),
      { audience: POWERSYNC_AUDIENCE },
    );
    expect(protectedHeader).toMatchObject({ alg: "HS256", kid: POWERSYNC_KEY_ID });
    expect(payload.sub).toBe(techId);
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(TOKEN_TTL_SECONDS);
    expect(TOKEN_TTL_SECONDS).toBeLessThanOrEqual(15 * 60);
    expect(Date.parse(body.expiresAt)).toBe((payload.exp ?? 0) * 1000);
  });

  it("is not a route at all when the dev secret is not set", async () => {
    expect((await get(appWithoutSecret, techId)).statusCode).toBe(404);
  });
});

describe("devAuthFromEnv", () => {
  it("leaves the token route off when the secret is not set", () => {
    expect(devAuthFromEnv({})).toBeUndefined();
    expect(devAuthFromEnv({ PS_DEV_JWT_SECRET: "" })).toBeUndefined();
  });

  it("refuses to start in production, where x-user-id would let anyone sync as anyone", () => {
    expect(() => devAuthFromEnv({ PS_DEV_JWT_SECRET: secret, NODE_ENV: "production" })).toThrow(
      /production/,
    );
  });

  it("refuses a secret shorter than 32 bytes", () => {
    expect(() => devAuthFromEnv({ PS_DEV_JWT_SECRET: "changeme" })).toThrow(/32 bytes/);
  });

  it("uses POWERSYNC_URL, falling back to localhost when it is empty", () => {
    expect(devAuthFromEnv({ PS_DEV_JWT_SECRET: secret, POWERSYNC_URL: url })?.url).toBe(url);
    expect(devAuthFromEnv({ PS_DEV_JWT_SECRET: secret, POWERSYNC_URL: "" })?.url).toBe(
      "http://localhost:8080",
    );
  });
});

describe("infra/powersync/service.yaml", () => {
  // PowerSync rejects tokens whose audience, key id or algorithm differ.
  const yaml = readFileSync(
    fileURLToPath(new URL("../../../infra/powersync/service.yaml", import.meta.url)),
    "utf8",
  );

  it("accepts the audience, key id and algorithm the API signs with", () => {
    const lines = yaml.split(/\r?\n/).map((l) => l.trim());
    expect(lines).toContain(`audience: ["${POWERSYNC_AUDIENCE}"]`);
    expect(lines).toContain(`kid: ${POWERSYNC_KEY_ID}`);
    expect(lines).toContain("alg: HS256");
    expect(lines).toContain("k: !env PS_DEV_JWT_SECRET");
  });
});
