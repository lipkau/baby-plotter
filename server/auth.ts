import { createHash, randomBytes } from "node:crypto";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as oidc from "openid-client";
import type { Me } from "../shared/types.ts";
import type { ApiEnv } from "./access.ts";
import type { Db } from "./db.ts";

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
    scopes: env.OIDC_SCOPES || "openid profile email",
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
  /** JSON array, as the provider sent it at sign-in. */
  group_names: string;
  name: string;
  email: string | null;
  id_token: string | null;
  expires_at: number;
}

/** Only same-app paths, so the login link cannot be used as an open redirect. */
export function safeReturnTo(value: string | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.startsWith("/auth/")) {
    return "/";
  }
  return value;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function createOidcAuth(db: Db, cfg: OidcConfig) {
  const maxAgeMs = cfg.sessionDays * DAY_MS;
  const secure = cfg.appUrl.protocol === "https:";
  const callbackUrl = new URL("/auth/callback", cfg.appUrl);
  const signedOutUrl = new URL("/signed-out", cfg.appUrl);
  const pending = new Map<string, PendingLogin>();

  const q = {
    upsertUser: db.prepare(
      "INSERT INTO users (sub, name) VALUES (?, ?) ON CONFLICT (sub) DO UPDATE SET name = excluded.name",
    ),
    insert: db.prepare(
      `INSERT INTO sessions (id, sub, name, email, id_token, group_names, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    get: db.prepare(
      `SELECT users.id AS user_id, sessions.name, email, id_token, group_names, expires_at
       FROM sessions JOIN users ON users.sub = sessions.sub
       WHERE sessions.id = ? AND expires_at > ?`,
    ),
    touch: db.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?"),
    remove: db.prepare("DELETE FROM sessions WHERE id = ?"),
    purge: db.prepare("DELETE FROM sessions WHERE expires_at <= ?"),
  };

  // Discovery is lazy and retried, so the app starts even while authentik is still booting.
  let discovered: Promise<oidc.Configuration> | null = null;
  const configuration = () => {
    discovered ??= oidc
      .discovery(cfg.issuer, cfg.clientId, cfg.clientSecret, cfg.clientSecret ? undefined : oidc.None(), {
        execute: cfg.issuer.protocol === "http:" ? [oidc.allowInsecureRequests] : [],
      })
      .catch((err) => {
        discovered = null;
        throw err;
      });
    return discovered;
  };

  const cookieOptions = { httpOnly: true, secure, sameSite: "Lax" as const, path: "/" };

  /** The signed-in user, extending the session once a day while it is used. */
  function session(c: Context): SessionRow | null {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return null;
    const id = hashToken(token);
    const now = Date.now();
    const row = q.get.get(id, now) as SessionRow | undefined;
    if (!row) return null;
    if (row.expires_at - now < maxAgeMs - DAY_MS) {
      q.touch.run(now + maxAgeMs, id);
      setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: maxAgeMs / 1000 });
    }
    return row;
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
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    const name = text(claims.name) ?? text(claims.preferred_username) ?? text(claims.email) ?? claims.sub;

    const groups = Array.isArray(claims.groups) ? claims.groups.filter((g) => typeof g === "string") : [];

    const now = Date.now();
    q.purge.run(now);
    q.upsertUser.run(claims.sub, name);
    const token = randomBytes(32).toString("base64url");
    q.insert.run(
      hashToken(token),
      claims.sub,
      name,
      text(claims.email) ?? null,
      tokens.id_token ?? null,
      JSON.stringify(groups),
      now + maxAgeMs,
    );
    setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: maxAgeMs / 1000 });
    return c.redirect(login.returnTo, 303);
  });

  routes.post("/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const row = token ? (q.get.get(hashToken(token), Date.now()) as SessionRow | undefined) : undefined;
    if (token) q.remove.run(hashToken(token));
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
    const row = session(c);
    if (!row) return c.json({ error: "Sign in to continue" }, 401);
    c.set("viewer", { userId: row.user_id, canEditAll: isAdmin(row) });
    await next();
  };

  const me = (c: Context) => {
    const row = session(c);
    if (!row) return c.json({ error: "Sign in to continue" }, 401);
    return c.json({ mode: "oidc", user: { id: row.user_id, name: row.name, email: row.email } } satisfies Me);
  };

  return { routes, requireSession, me };
}
