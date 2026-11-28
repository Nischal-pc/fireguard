import { SignJWT } from "jose";

/** Must match client_auth in infra/powersync/service.yaml. */
export const POWERSYNC_AUDIENCE = "fireguard-powersync";
export const POWERSYNC_KEY_ID = "fireguard-dev";
export const TOKEN_TTL_SECONDS = 10 * 60;

export interface PowerSyncDevAuth {
  /** PS_DEV_JWT_SECRET: base64url, shared with the PowerSync service. */
  secret: string;
  /** Where the tablet connects, e.g. http://192.168.1.20:8080. */
  url: string;
}

const MIN_SECRET_BYTES = 32;

/**
 * Reads the dev PowerSync settings from the environment. Returns undefined
 * (no token route) when the secret is unset. Refuses to start in production,
 * because the route trusts the x-user-id stand-in: anyone who can reach the
 * API could sync as any technician.
 */
export function devAuthFromEnv(env: NodeJS.ProcessEnv): PowerSyncDevAuth | undefined {
  const secret = env.PS_DEV_JWT_SECRET;
  if (!secret) return undefined;
  if (env.NODE_ENV === "production") {
    throw new Error("PS_DEV_JWT_SECRET is set in production: dev sign-in must never run there");
  }
  if (Buffer.from(secret, "base64url").length < MIN_SECRET_BYTES) {
    throw new Error(
      `PS_DEV_JWT_SECRET must be at least ${MIN_SECRET_BYTES} bytes of base64url; make one with the command in .env.example`,
    );
  }
  return { secret, url: env.POWERSYNC_URL || "http://localhost:8080" };
}

/**
 * Short-lived token the PowerSync SDK sends when it connects. Short-lived
 * because the SDK fetches a new one on reconnect; offline work never needs it.
 * shortcut: HS256 shared secret for development; P2.1 issues Entra ID-backed
 * RS256 tokens with a JWKS endpoint instead.
 */
export async function signPowerSyncToken(
  userId: string,
  auth: PowerSyncDevAuth,
  now = new Date(),
): Promise<{ token: string; endpoint: string; expiresAt: string }> {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + TOKEN_TTL_SECONDS;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256", kid: POWERSYNC_KEY_ID })
    .setSubject(userId)
    .setAudience(POWERSYNC_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(Buffer.from(auth.secret, "base64url"));
  return { token, endpoint: auth.url, expiresAt: new Date(exp * 1000).toISOString() };
}
