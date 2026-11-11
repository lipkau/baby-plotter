import { OAuth2Server } from "oauth2-mock-server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { ConfigError, type OidcConfig, readAuthConfig, safeReturnTo } from "../server/auth.ts";
import { type Db, openDb } from "../server/db.ts";

const APP_URL = "https://plotter.example";
let provider: OAuth2Server;
let db: Db;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  provider = new OAuth2Server();
  await provider.issuer.keys.generate("RS256");
  await provider.start(0, "127.0.0.1");
  provider.service.on("beforeTokenSigning", (token) => {
    if ("nonce" in token.payload || token.payload.aud === "baby-plotter") {
      Object.assign(token.payload, { sub: "user-1", name: "Oliver", email: "oliver@example.com" });
    }
  });
});
afterAll(() => provider.stop());

beforeEach(() => {
  db = openDb(":memory:");
  const auth: OidcConfig = {
    mode: "oidc",
    issuer: new URL(provider.issuer.url as string),
    clientId: "baby-plotter",
    clientSecret: "secret",
    appUrl: new URL(APP_URL),
    scopes: "openid profile email",
    sessionDays: 30,
  };
  app = createApp({ db, auth });
});
afterEach(() => db.close());

const cookie = (res: Response, name: string) => {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  return raw?.split(";")[0];
};

/** Runs the browser's side of the redirect dance and returns the callback response. */
async function signIn(returnTo = "/kids/1", tamper?: (callback: URL) => void) {
  const login = await app.request(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  expect(login.status).toBe(302);
  const authorize = new URL(login.headers.get("location") as string);
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${APP_URL}/auth/callback`);
  expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");

  const approved = await fetch(authorize, { redirect: "manual" });
  const callback = new URL(approved.headers.get("location") as string);
  expect(callback.origin + callback.pathname).toBe(`${APP_URL}/auth/callback`);
  tamper?.(callback);
  return app.request(`/auth/callback${callback.search}`, {
    headers: { cookie: cookie(login, "bp_login") ?? "" },
  });
}

describe("OIDC sign-in", () => {
  it("keeps the API closed and the health check open without a session", async () => {
    expect((await app.request("/api/kids")).status).toBe(401);
    expect((await app.request("/api/me")).status).toBe(401);
    expect((await app.request("/api/health")).status).toBe(200);
  });

  it("signs in, returns to the original page and opens the API", async () => {
    const res = await signIn("/kids/1?tab=head");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/kids/1?tab=head");
    const raw = res.headers.getSetCookie().find((c) => c.startsWith("bp_session="));
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Secure/i);
    expect(raw).toMatch(/SameSite=Lax/i);

    const session = { headers: { cookie: cookie(res, "bp_session") as string } };
    expect(await (await app.request("/api/me", session)).json()).toEqual({
      mode: "oidc",
      user: { name: "Oliver", email: "oliver@example.com" },
    });
    expect((await app.request("/api/kids", session)).status).toBe(200);

    // Only a hash of the cookie is stored.
    const token = (cookie(res, "bp_session") as string).split("=")[1];
    const stored = db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>;
    expect(stored).toHaveLength(1);
    expect(stored[0].id).not.toBe(token);
  });

  it("signs out locally and at the provider", async () => {
    const res = await signIn();
    const session = { headers: { cookie: cookie(res, "bp_session") as string } };
    const logout = await app.request("/auth/logout", { method: "POST", ...session });
    expect(logout.status).toBe(303);
    const endSession = new URL(logout.headers.get("location") as string);
    expect(endSession.href.startsWith(provider.issuer.url as string)).toBe(true);
    expect(endSession.searchParams.get("post_logout_redirect_uri")).toBe(`${APP_URL}/signed-out`);
    expect(endSession.searchParams.get("id_token_hint")).toBeTruthy();
    expect((await app.request("/api/me", session)).status).toBe(401);
  });

  it("rejects a callback whose state was tampered with", async () => {
    const res = await signIn("/", (cb) => cb.searchParams.set("state", "forged"));
    expect(res.headers.get("location")).toBe("/signed-out?error=failed");
    expect(cookie(res, "bp_session")).toBeUndefined();
  });

  it("rejects a callback without the browser's login cookie", async () => {
    const login = await app.request("/auth/login");
    const approved = await fetch(login.headers.get("location") as string, { redirect: "manual" });
    const callback = new URL(approved.headers.get("location") as string);
    const res = await app.request(`/auth/callback${callback.search}`);
    expect(res.headers.get("location")).toBe("/signed-out?error=expired");
  });

  it("explains when the provider denies access", async () => {
    const res = await app.request("/auth/callback?error=access_denied&state=x");
    expect(res.headers.get("location")).toBe("/signed-out?error=denied");
  });

  it("reports an unreachable provider instead of crashing", async () => {
    const offline = createApp({
      db,
      auth: {
        mode: "oidc",
        issuer: new URL("http://127.0.0.1:9/application/o/x/"),
        clientId: "x",
        appUrl: new URL(APP_URL),
        scopes: "openid",
        sessionDays: 1,
      },
    });
    const res = await offline.request("/auth/login");
    expect(res.headers.get("location")).toBe("/signed-out?error=unreachable");
  });
});

describe("auth configuration", () => {
  it("only returns to paths inside the app", () => {
    expect(safeReturnTo("/kids/2")).toBe("/kids/2");
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/auth/logout", undefined]) {
      expect(safeReturnTo(bad)).toBe("/");
    }
  });

  it("validates the environment", () => {
    expect(readAuthConfig({})).toEqual({ mode: "none" });
    expect(readAuthConfig({ BASIC_AUTH_USER: "u", BASIC_AUTH_PASSWORD: "p" }).mode).toBe("basic");
    const oidc = { OIDC_ISSUER: "https://auth.example/application/o/bp/", OIDC_CLIENT_ID: "id", APP_URL: APP_URL };
    expect(readAuthConfig(oidc)).toMatchObject({ mode: "oidc", scopes: "openid profile email", sessionDays: 30 });
    expect(() => readAuthConfig({ ...oidc, APP_URL: undefined })).toThrow(/APP_URL/);
    expect(() => readAuthConfig({ ...oidc, APP_URL: `${APP_URL}/sub` })).toThrow(/origin/);
    expect(() => readAuthConfig({ ...oidc, BASIC_AUTH_USER: "u", BASIC_AUTH_PASSWORD: "p" })).toThrow(ConfigError);
    expect(() => readAuthConfig({ BASIC_AUTH_USER: "u" })).toThrow(/both/);
  });
});
