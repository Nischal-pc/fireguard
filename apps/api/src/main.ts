/**
 * Start the API against DATABASE_URL.
 *   pnpm --filter @fireguard/api dev
 */
import { connect } from "@fireguard/db";
import { devAuthFromEnv } from "./powersync-token";
import { buildServer } from "./server";

const { db, close } = connect();
// The PowerSync dev token route only exists when the dev secret is set (.env).
const app = buildServer({ db, logger: true, powersyncDevAuth: devAuthFromEnv(process.env) });

const port = Number(process.env.API_PORT ?? 3000);
const host = process.env.API_HOST ?? "0.0.0.0";

const shutdown = async () => {
  await app.close();
  await close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port, host });
