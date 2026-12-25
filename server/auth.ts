import { createHash, randomBytes } from "node:crypto";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as oidc from "openid-client";
import type { Me } from "../shared/types.ts";
import type { ApiEnv } from "./access.ts";
import type { Db } from "./db.ts";
import { open, seal } from "./token-cipher.ts";

export interface OidcConfig {
  mode: "oidc";
  issuer: URL;
  clientId: string;
  /** Unset for a public client. */
  clientSecret?: string;
  /** Public origin of the app; the callback is APP_URL/auth/callback. */
  appUrl: URL;
  scopes: string;
  sessionDays: number;
  /** Members of this provider group can edit every kid. */
  adminGroup?: string;
}

export type AuthConfig = { mode: "none" } | { mode: "basic"; username: string; password: string } | OidcConfig;

export class ConfigError extends Error {}

export function readAuthConfig(env: Record<string, string | undefined>): AuthConfig {
  const user = env.BASIC_AUTH_USER;
  const password = env.BASIC_AUTH_PASSWORD;
  if (Boolean(user) !== Boolean(password)) {
    throw new ConfigError("Set both BASIC_AUTH_USER and BASIC_AUTH_PASSWORD, or neither.");
  }
  const usesOidc = Boolean(env.OIDC_ISSUER || env.OIDC_CLIENT_ID || env.OIDC_CLIENT_SECRET);
  if (!usesOidc) return user && password ? { mode: "basic", username: user, password } : { mode: "none" };

  if (user) throw new ConfigError("Use either basic auth or OIDC sign-in, not both.");
  if (!env.OIDC_ISSUER || !env.OIDC_CLIENT_ID) {
    throw new ConfigError("Set OIDC_ISSUER and OIDC_CLIENT_ID (and OIDC_CLIENT_SECRET for a confidential client).");
  }
  if (!env.APP_URL) {
    throw new ConfigError(
      "Set APP_URL to the address you open the app at, e.g. https://babyplotter.example.com. Sign-in returns to APP_URL/auth/callback.",
    );
  }
  const issuer = parseUrl(env.OIDC_ISSUER, "OIDC_ISSUER");
  const appUrl = parseUrl(env.APP_URL, "APP_URL");
  if (appUrl.pathname !== "/" || appUrl.search || appUrl.hash) {
    throw new ConfigError("APP_URL must be just the origin, e.g. https://babyplotter.example.com, without a path.");
  }
  const sessionDays = Number(env.SESSION_DAYS ?? 30);
  if (!(sessionDays > 0)) throw new ConfigError("SESSION_DAYS must be a positive number of days.");
  return {
    mode: "oidc",
    issuer,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET || undefined,
    appUrl,
    scopes: env.OIDC_SCOPES || "openid profile email offline_access",
    sessionDays,
    adminGroup: env.OIDC_ADMIN_GROUP || undefined,
  };
}

function parseUrl(value: string, name: string): URL {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {}
  throw new ConfigError(`${name} must be an http(s) URL, got "${value}".`);
}

const SESSION_COOKIE = "bp_session";
const LOGIN_COOKIE = "bp_login";
const LOGIN_TTL_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
/** How soon a deactivated account is out, and a change of groups applies. */
const CHECK_INTERVAL_MS = 60 * 60_000;
/** How long a session is trusted while the provider can't be reached. */
const UNREACHABLE_GRACE_MS = DAY_MS;
/** Keeps an unreachable provider from slowing down every request. */
const RETRY_INTERVAL_MS = 60_000;
const PROVIDER_TIMEOUT_S = 10;

/** Reasons the signed-out page explains; see web/src/pages/SignedOut.tsx. */
type SignInError = "denied" | "expired" | "failed" | "unreachable";

interface PendingLogin {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  expires: number;
}

interface SessionRow {
  user_id: number;
  sub: string;
  /** JSON array, as the provider last sent it. */
  group_names: string;
  name: string;
  email: string | null;
  id_token: string | null;
  /** Encrypted; null when the provider gave none. */
  refresh_token: Uint8Array | null;
  checked_at: number;
}

/** The provider no longer vouches for the account. */
class AccessEndedError extends Error {}

/** Only same-app paths, so the login link cannot be used as an open redirect. */
export function safeReturnTo(value: string | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.startsWith("/auth/")) {
    return "/";
  }
  return value;
}

/** The parts of the ID token that the app keeps. */
function readAccount(claims: oidc.IDToken) {
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return {
    name: text(claims.name) ?? text(claims.preferred_username) ?? text(claims.email) ?? claims.sub,
    email: text(claims.email) ?? null,
    groups: JSON.stringify(Array.isArray(claims.groups) ? claims.groups.filter((g) => typeof g === "string") : []),
  };
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function createOidcAuth(db: Db, cfg: OidcConfig) {
  const maxAgeMs = cfg.sessionDays * DAY_MS;
  const secure = cfg.appUrl.protocol === "https:";
  const callbackUrl = new URL("/auth/callback", cfg.appUrl);
  const signedOutUrl = new URL("/signed-out", cfg.appUrl);
  const pending = new Map<string, PendingLogin>();
  /** Sessions that are being checked with the provider, by session id. */
  const checks = new Map<string, Promise<SessionRow | null>>();
  /** When to ask the provider again after it couldn't be reached. */
  let retryAt = 0;

  const q = {
    upsertUser: db.prepare(
      "INSERT INTO users (sub, name) VALUES (?, ?) ON CONFLICT (sub) DO UPDATE SET name = excluded.name",
    ),
    insert: db.prepare(
      `INSERT INTO sessions (id, sub, name, email, id_token, group_names, refresh_token, checked_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    get: db.prepare(
      `SELECT users.id AS user_id, users.sub, sessions.name, email, id_token, group_names, refresh_token, checked_at
       FROM sessions JOIN users ON users.sub = sessions.sub
       WHERE sessions.id = ? AND expires_at > ?`,
    ),
    replaceRefreshToken: db.prepare("UPDATE sessions SET refresh_token = ? WHERE id = ?"),
    update: db.prepare("UPDATE sessions SET name = ?, email = ?, id_token = ?, group_names = ? WHERE id = ?"),
    extend: db.prepare("UPDATE sessions SET checked_at = ?, expires_at = ? WHERE id = ?"),
    remove: db.prepare("DELETE FROM sessions WHERE id = ?"),
    purge: db.prepare("DELETE FROM sessions WHERE expires_at <= ?"),
  };

  // Discovery is lazy and retried, so the app starts even while authentik is still booting.
  let discovered: Promise<oidc.Configuration> | null = null;
  const configuration = () => {
    discovered ??= oidc
      .discovery(cfg.issuer, cfg.clientId, cfg.clientSecret, cfg.clientSecret ? undefined : oidc.None(), {
        timeout: PROVIDER_TIMEOUT_S,
        execute: cfg.issuer.protocol === "http:" ? [oidc.allowInsecureRequests] : [],
      })
      .catch((err) => {
        discovered = null;
        throw err;
      });
    return discovered;
  };

  const cookieOptions = { httpOnly: true, secure, sameSite: "Lax" as const, path: "/" };

  const findSession = (id: string) => (q.get.get(id, Date.now()) as SessionRow | undefined) ?? null;

  /**
   * The signed-in user. While the session is used, the provider confirms the account every hour,
   * and each time that extends the session. A session without a refresh token can't be confirmed, so
   * it ends SESSION_DAYS after the sign-in.
   */
  async function session(c: Context): Promise<SessionRow | null> {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return null;
    const id = hashToken(token);
    const row = findSession(id);
    if (!row?.refresh_token || Date.now() - row.checked_at < CHECK_INTERVAL_MS) return row;

    // A refresh token works once, and using it again looks like theft to the provider. The page's
    // requests arrive together, so they share one check.
    let check = checks.get(id);
    if (!check) {
      check = checkSession(id, token, row, row.refresh_token).finally(() => checks.delete(id));
      checks.set(id, check);
    }
    const checked = await check;
    if (checked) setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: maxAgeMs / 1000 });
    return checked;
  }

  async function checkSession(id: string, token: string, row: SessionRow, sealed: Uint8Array) {
    if (Date.now() >= retryAt) {
      try {
        await refresh(id, token, row, sealed);
        const now = Date.now();
        q.extend.run(now, now + maxAgeMs, id);
        return findSession(id);
      } catch (err) {
        console.error("OIDC session check failed:", err);
        if (err instanceof AccessEndedError) {
          await endSession(id, token);
          return null;
        }
        retryAt = Date.now() + RETRY_INTERVAL_MS;
      }
    }
    return Date.now() - row.checked_at < UNREACHABLE_GRACE_MS ? row : null;
  }

  /** Trades the refresh token for a new one, and updates the account from the answer. */
  async function refresh(id: string, token: string, row: SessionRow, sealed: Uint8Array) {
    let refreshToken: string;
    try {
      refreshToken = open(token, sealed);
    } catch (cause) {
      throw new AccessEndedError("The stored refresh token can't be decrypted", { cause });
    }
    const config = await configuration();
    let tokens: Awaited<ReturnType<typeof oidc.refreshTokenGrant>>;
    try {
      tokens = await oidc.refreshTokenGrant(config, refreshToken);
    } catch (cause) {
      if (cause instanceof oidc.ResponseBodyError && cause.error === "invalid_grant") {
        throw new AccessEndedError(
          "The provider refused the refresh token. If this happens to everyone, check the provider's grant types.",
          { cause },
        );
      }
      throw cause;
    }
    // The old token is used up, so save the new one before anything else can fail.
    if (tokens.refresh_token) q.replaceRefreshToken.run(seal(token, tokens.refresh_token), id);

    // OpenID Connect lets a provider leave out the ID token here; then the account stays as it is.
    const claims = tokens.claims();
    if (!claims) return;
    if (claims.sub !== row.sub) throw new AccessEndedError("The provider answered for another account");
    const account = readAccount(claims);
    q.upsertUser.run(claims.sub, account.name);
    q.update.run(account.name, account.email, tokens.id_token ?? null, account.groups, id);
  }

  /** Forgets the session, here and at the provider. Returns what it was. */
  async function endSession(id: string, token: string): Promise<SessionRow | null> {
    const row = findSession(id);
    q.remove.run(id);
    if (!row?.refresh_token) return row;
    try {
      const config = await configuration();
      if (config.serverMetadata().revocation_endpoint) {
        await oidc.tokenRevocation(config, open(token, row.refresh_token), { token_type_hint: "refresh_token" });
      }
    } catch (err) {
      // Without the session nobody can decrypt the refresh token, so signing out still succeeds.
      console.error("OIDC token revocation failed:", err);
    }
    return row;
  }

  /** Ends the session of the request's cookie, if there is one. */
  async function endCurrentSession(c: Context): Promise<SessionRow | null> {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return null;
    const id = hashToken(token);
    // A check that is still running would replace the refresh token that is about to be revoked.
    await checks.get(id);
    return endSession(id, token);
  }

  const signedOut = (c: Context, error?: SignInError) =>
    c.redirect(error ? `/signed-out?error=${error}` : "/signed-out", 303);

  const routes = new Hono();

  routes.get("/login", async (c) => {
    let config: oidc.Configuration;
    try {
      config = await configuration();
    } catch (err) {
      console.error(`OIDC discovery at ${cfg.issuer.href} failed:`, err);
      return signedOut(c, "unreachable");
    }
    const now = Date.now();
    for (const [key, login] of pending) if (login.expires < now) pending.delete(key);

    const login: PendingLogin = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
      returnTo: safeReturnTo(c.req.query("returnTo")),
      expires: now + LOGIN_TTL_MS,
    };
    const key = randomBytes(24).toString("base64url");
    pending.set(key, login);
    setCookie(c, LOGIN_COOKIE, key, { ...cookieOptions, path: "/auth", maxAge: LOGIN_TTL_MS / 1000 });

    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: callbackUrl.href,
      scope: cfg.scopes,
      state: login.state,
      nonce: login.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(login.verifier),
      code_challenge_method: "S256",
    });
    return c.redirect(url.href, 302);
  });

  routes.get("/callback", async (c) => {
    const key = getCookie(c, LOGIN_COOKIE);
    deleteCookie(c, LOGIN_COOKIE, { path: "/auth", secure });
    const login = key ? pending.get(key) : undefined;
    if (key) pending.delete(key);

    const providerError = c.req.query("error");
    if (providerError) return signedOut(c, providerError === "access_denied" ? "denied" : "failed");
    if (!login || login.expires < Date.now()) return signedOut(c, "expired");

    // Rebuild the URL as the provider sent it: behind a reverse proxy the request URL differs,
    // and openid-client derives the token request's redirect_uri from it.
    const currentUrl = new URL(callbackUrl);
    currentUrl.search = new URL(c.req.url).search;

    let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
    try {
      tokens = await oidc.authorizationCodeGrant(await configuration(), currentUrl, {
        pkceCodeVerifier: login.verifier,
        expectedState: login.state,
        expectedNonce: login.nonce,
        idTokenExpected: true,
      });
    } catch (err) {
      console.error("OIDC sign-in failed:", err);
      return signedOut(c, "failed");
    }

    const claims = tokens.claims();
    if (!claims) return signedOut(c, "failed");
    const account = readAccount(claims);

    await endCurrentSession(c);
    const now = Date.now();
    q.purge.run(now);
    q.upsertUser.run(claims.sub, account.name);
    const token = randomBytes(32).toString("base64url");
    q.insert.run(
      hashToken(token),
      claims.sub,
      account.name,
      account.email,
      tokens.id_token ?? null,
      account.groups,
      tokens.refresh_token ? seal(token, tokens.refresh_token) : null,
      now,
      now + maxAgeMs,
    );
    setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: maxAgeMs / 1000 });
    return c.redirect(login.returnTo, 303);
  });

  routes.post("/logout", async (c) => {
    const row = await endCurrentSession(c);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure });

    // Also end the authentik session for this app when the provider supports RP-initiated logout.
    try {
      const config = await configuration();
      if (config.serverMetadata().end_session_endpoint) {
        const params: Record<string, string> = { post_logout_redirect_uri: signedOutUrl.href, client_id: cfg.clientId };
        if (row?.id_token) params.id_token_hint = row.id_token;
        return c.redirect(oidc.buildEndSessionUrl(config, params).href, 303);
      }
    } catch (err) {
      console.error("OIDC logout redirect skipped:", err);
    }
    return signedOut(c);
  });

  const isAdmin = (row: SessionRow) =>
    cfg.adminGroup !== undefined && (JSON.parse(row.group_names) as string[]).includes(cfg.adminGroup);

  const requireSession: MiddlewareHandler<ApiEnv> = async (c, next) => {
    const row = await session(c);
    if (!row) return c.json({ error: "Sign in to continue" }, 401);
    c.set("viewer", { userId: row.user_id, canEditAll: isAdmin(row) });
    await next();
  };

  const me = async (c: Context) => {
    const row = await session(c);
    if (!row) return c.json({ error: "Sign in to continue" }, 401);
    return c.json({ mode: "oidc", user: { id: row.user_id, name: row.name, email: row.email } } satisfies Me);
  };

  return { routes, requireSession, me };
}
