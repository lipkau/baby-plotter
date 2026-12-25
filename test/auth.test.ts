import { OAuth2Server } from "oauth2-mock-server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../server/app.ts";
import { ConfigError, type OidcConfig, readAuthConfig, safeReturnTo } from "../server/auth.ts";
import { type Db, openDb } from "../server/db.ts";
import { seal, open as unseal } from "../server/token-cipher.ts";

const APP_URL = "https://plotter.example";
const oliver = { sub: "user-1", name: "Oliver", email: "oliver@example.com" };
/** Who the provider signs in next. */
let identity: { sub: string; name: string; email?: string; groups?: unknown } = oliver;
let provider: OAuth2Server;
let db: Db;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  provider = new OAuth2Server();
  await provider.issuer.keys.generate("RS256");
  await provider.start(0, "127.0.0.1");
  provider.service.on("beforeTokenSigning", (token) => {
    if ("nonce" in token.payload || token.payload.aud === "baby-plotter") {
      Object.assign(token.payload, identity);
    }
  });
});
afterAll(() => provider.stop());

beforeEach(() => {
  identity = oliver;
  db = openDb(":memory:");
  const auth: OidcConfig = {
    mode: "oidc",
    issuer: new URL(provider.issuer.url as string),
    clientId: "baby-plotter",
    clientSecret: "secret",
    appUrl: new URL(APP_URL),
    scopes: "openid profile email",
    sessionDays: 30,
    adminGroup: "Plotter Admins",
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
      user: { id: 1, name: "Oliver", email: "oliver@example.com" },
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

describe("session length", () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  let refreshes: number;
  /** Changes what the provider answers to a refresh. */
  let answer: ((response: { statusCode: number; body: unknown }) => void) | undefined;

  type TokenRequest = { body: { grant_type?: string } };
  type TokenResponse = { statusCode: number; body: unknown };
  const onToken = (response: TokenResponse, req: TokenRequest) => {
    if (req.body.grant_type !== "refresh_token") return;
    refreshes++;
    answer?.(response);
  };
  const onRevoke = vi.fn();

  beforeEach(() => {
    refreshes = 0;
    answer = undefined;
    onRevoke.mockClear();
    provider.service.on("beforeResponse", onToken as never);
    provider.service.on("beforeRevoke", onRevoke);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    provider.service.off("beforeResponse", onToken as never);
    provider.service.off("beforeRevoke", onRevoke);
    vi.restoreAllMocks();
  });

  async function open() {
    const headers = { cookie: cookie(await signIn(), "bp_session") as string };
    return (path = "/api/me") => app.request(path, { headers });
  }
  /** Lets time pass for every session. */
  const wait = (ms: number) =>
    db.exec(`UPDATE sessions SET checked_at = checked_at - ${ms}, expires_at = expires_at - ${ms}`);

  it("lasts for as long as the app is used, and asks the provider at most hourly", async () => {
    const get = await open();
    for (let i = 0; i < 4; i++) {
      wait(20 * DAY);
      const res = await get();
      expect(res.status).toBe(200);
      expect(cookie(res, "bp_session")).toBeTruthy();
      expect((await get()).status).toBe(200);
    }
    expect(refreshes).toBe(4);
    wait(31 * DAY);
    expect((await get()).status).toBe(401);
  });

  it("uses a refresh token once for requests that arrive together", async () => {
    const get = await open();
    wait(2 * HOUR);
    const all = await Promise.all(["/api/me", "/api/kids", "/api/entries", "/api/users"].map(get));
    expect(all.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(refreshes).toBe(1);
  });

  it("ends when the provider refuses the refresh token", async () => {
    const get = await open();
    answer = (response) => Object.assign(response, { statusCode: 400, body: { error: "invalid_grant" } });
    expect((await get()).status).toBe(200);
    wait(HOUR);
    expect((await get()).status).toBe(401);
    expect(db.prepare("SELECT * FROM sessions").all()).toEqual([]);
  });

  it("ends when the provider answers for another account", async () => {
    const get = await open();
    identity = { sub: "user-2", name: "Someone else" };
    wait(HOUR);
    expect((await get()).status).toBe(401);
    expect(onRevoke).toHaveBeenCalledOnce();
  });

  it("applies a change of groups at the next check", async () => {
    db.exec("INSERT INTO kids (name, sex, birth_date) VALUES ('Mia', 'female', '2026-03-01')");
    identity = { ...oliver, groups: ["Plotter Admins"] };
    const get = await open();
    expect(await (await get("/api/kids")).json()).toMatchObject([{ canEdit: true }]);
    identity = { ...oliver, groups: [] };
    wait(HOUR);
    expect(await (await get("/api/kids")).json()).toMatchObject([{ canEdit: false }]);
  });

  it("survives a provider that is down, but not for more than a day", async () => {
    const get = await open();
    answer = (response) => Object.assign(response, { statusCode: 502, body: {} });
    wait(2 * HOUR);
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(200);
    expect(refreshes).toBe(1);
    wait(23 * HOUR);
    expect((await get()).status).toBe(401);
  });

  it("isn't extended without a refresh token", async () => {
    const get = await open();
    db.exec("UPDATE sessions SET refresh_token = NULL");
    wait(29 * DAY);
    expect((await get()).status).toBe(200);
    wait(2 * DAY);
    expect((await get()).status).toBe(401);
    expect(refreshes).toBe(0);
  });

  it("revokes the refresh token when signing out", async () => {
    const headers = { cookie: cookie(await signIn(), "bp_session") as string };
    expect((await app.request("/auth/logout", { method: "POST", headers })).status).toBe(303);
    expect(onRevoke).toHaveBeenCalledOnce();
  });

  it("stores the refresh token so that only the cookie can decrypt it", () => {
    const sealed = seal("cookie", "refresh");
    expect(Buffer.from(sealed).includes("refresh")).toBe(false);
    expect(unseal("cookie", sealed)).toBe("refresh");
    expect(() => unseal("another cookie", sealed)).toThrow();
  });
});

describe("kid ownership", () => {
  type Send = (method: string, path: string, body?: unknown) => Promise<Response>;

  const kid = (name: string) => ({ name, sex: "female", birthDate: "2026-03-01", dueDate: null });
  const entry = (kidId: number) => ({ kidId, date: "2026-03-02", weightKg: 3.4 });
  const ids = { parent: 1, cousin: 2 };
  let parent: Send;
  let cousin: Send;

  async function signInAs(user: typeof identity): Promise<Send> {
    identity = user;
    const session = cookie(await signIn(), "bp_session") as string;
    return async (method, path, body) =>
      app.request(`/api${path}`, {
        method,
        headers: { cookie: session, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
  }

  beforeEach(async () => {
    parent = await signInAs({ sub: "parent", name: "Parent" });
    cousin = await signInAs({ sub: "cousin", name: "Cousin", groups: ["Family"] });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gives a new kid to its creator and lets everyone else only look", async () => {
    const created = await parent("POST", "/kids", kid("Mia"));
    expect(await created.json()).toMatchObject({ owners: [{ id: ids.parent, name: "Parent" }], canEdit: true });
    await parent("POST", "/entries", entry(1));

    expect(await (await cousin("GET", "/kids")).json()).toMatchObject([{ name: "Mia", canEdit: false }]);
    expect(await (await cousin("GET", "/entries")).json()).toHaveLength(1);
    for (const res of [
      await cousin("PUT", "/kids/1", kid("Renamed")),
      await cousin("PUT", "/kids/1", { ...kid("Mia"), ownerIds: [ids.cousin] }),
      await cousin("DELETE", "/kids/1"),
      await cousin("POST", "/entries", entry(1)),
      await cousin("PUT", "/entries/1", { ...entry(1), weightKg: 9 }),
      await cousin("DELETE", "/entries/1"),
    ]) {
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("Only Mia's owners can change this");
    }
    expect(await (await parent("GET", "/kids")).json()).toMatchObject([
      { name: "Mia", owners: [{ id: ids.parent }], canEdit: true },
    ]);
    expect(await (await parent("GET", "/entries")).json()).toMatchObject([{ kidId: 1, weightKg: 3.4 }]);
  });

  it("refuses to move a measurement from or to someone else's kid", async () => {
    await parent("POST", "/kids", kid("Mia"));
    await cousin("POST", "/kids", kid("Ben"));
    await parent("POST", "/entries", entry(1));
    await cousin("POST", "/entries", entry(2));

    expect((await cousin("PUT", "/entries/1", entry(2))).status).toBe(403);
    expect((await cousin("PUT", "/entries/2", entry(1))).status).toBe(403);
    expect(await (await parent("GET", "/entries")).json()).toMatchObject([{ kidId: 1 }, { kidId: 2 }]);
  });

  it("shares a kid between several owners, but never leaves it without one", async () => {
    await parent("POST", "/kids", kid("Mia"));
    expect(await (await parent("GET", "/users")).json()).toEqual([
      { id: ids.cousin, name: "Cousin" },
      { id: ids.parent, name: "Parent" },
    ]);

    for (const ownerIds of [[], [99]]) {
      const res = await parent("PUT", "/kids/1", { ...kid("Mia"), ownerIds });
      expect(res.status).toBe(422);
      expect((await res.json()).issues[0].path).toBe("ownerIds");
    }
    const shared = await parent("PUT", "/kids/1", { ...kid("Mia"), ownerIds: [ids.parent, ids.cousin] });
    expect((await shared.json()).owners).toHaveLength(2);

    // Without ownerIds the owners stay as they are.
    expect((await (await cousin("PUT", "/kids/1", kid("Mia L"))).json()).owners).toHaveLength(2);

    const handedOver = await parent("PUT", "/kids/1", { ...kid("Mia"), ownerIds: [ids.cousin] });
    expect(await handedOver.json()).toMatchObject({ owners: [{ id: ids.cousin }], canEdit: false });
    expect((await parent("DELETE", "/kids/1")).status).toBe(403);
    expect((await cousin("DELETE", "/kids/1")).status).toBe(204);
  });

  it("lets only admins edit kids without an owner and assign one", async () => {
    db.exec("INSERT INTO kids (name, sex, birth_date) VALUES ('Mia', 'female', '2026-03-01')");
    const admin = await signInAs({ ...oliver, groups: ["Family", "Plotter Admins"] });

    const refused = await cousin("PUT", "/kids/1", { ...kid("Mia"), ownerIds: [ids.cousin] });
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toBe("Mia has no owner yet. Ask an admin to assign one.");

    expect(await (await admin("GET", "/kids")).json()).toMatchObject([{ owners: [], canEdit: true }]);
    expect((await admin("PUT", "/kids/1", { ...kid("Mia"), ownerIds: [ids.cousin] })).status).toBe(200);
    expect((await cousin("POST", "/entries", entry(1))).status).toBe(201);
    expect((await admin("DELETE", "/entries/1")).status).toBe(204);
  });

  it("takes admin rights only from a list of groups", async () => {
    await parent("POST", "/kids", kid("Mia"));
    const pretender = await signInAs({ sub: "x", name: "X", groups: "Plotter Admins" });
    expect((await pretender("DELETE", "/kids/1")).status).toBe(403);
  });

  it("keeps ownership across sign-ins, also after a rename at the provider", async () => {
    await parent("POST", "/kids", kid("Mia"));
    const renamed = await signInAs({ sub: "parent", name: "Parent Two" });
    expect(await (await renamed("GET", "/kids")).json()).toMatchObject([
      { owners: [{ id: ids.parent, name: "Parent Two" }], canEdit: true },
    ]);
  });

  it("applies the same rules to a Baby Buddy import", async () => {
    await parent("POST", "/kids", kid("Mia"));
    const results: Record<string, unknown[]> = {
      "/api/children/": [{ id: 7, first_name: "Ben", last_name: "", birth_date: "2026-03-01" }],
      "/api/weight/": [{ child: 7, weight: 3.4, date: "2026-03-02" }],
    };
    vi.stubGlobal("fetch", async (url: URL) => Response.json({ results: results[url.pathname] ?? [], next: null }));
    const request = (...children: object[]) => ({
      url: "https://bb.example",
      token: "secret",
      weightUnit: "kg",
      children: children.map((child) => ({ babyBuddyId: 7, ...child })),
    });

    // The refused mapping comes second, so this also checks that the first one is rolled back.
    const mixed = request({ create: kid("Ben") }, { kidId: 1 });
    expect((await cousin("POST", "/import/babybuddy", mixed)).status).toBe(403);
    expect(await (await cousin("GET", "/kids")).json()).toHaveLength(1);
    expect(await (await cousin("GET", "/entries")).json()).toEqual([]);

    expect((await cousin("POST", "/import/babybuddy", request({ create: kid("Ben") }))).status).toBe(200);
    expect(await (await cousin("GET", "/kids")).json()).toMatchObject([
      { name: "Mia", canEdit: false },
      { name: "Ben", owners: [{ id: ids.cousin }], canEdit: true },
    ]);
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
    expect(readAuthConfig(oidc)).toMatchObject({
      mode: "oidc",
      scopes: "openid profile email offline_access",
      sessionDays: 30,
    });
    expect(readAuthConfig({ ...oidc, OIDC_ADMIN_GROUP: "Admins" })).toMatchObject({ adminGroup: "Admins" });
    // Compose passes an unset variable as an empty string, which must not match any group.
    expect(readAuthConfig({ ...oidc, OIDC_ADMIN_GROUP: "" })).toMatchObject({ adminGroup: undefined });
    expect(() => readAuthConfig({ ...oidc, APP_URL: undefined })).toThrow(/APP_URL/);
    expect(() => readAuthConfig({ ...oidc, APP_URL: `${APP_URL}/sub` })).toThrow(/origin/);
    expect(() => readAuthConfig({ ...oidc, BASIC_AUTH_USER: "u", BASIC_AUTH_PASSWORD: "p" })).toThrow(ConfigError);
    expect(() => readAuthConfig({ BASIC_AUTH_USER: "u" })).toThrow(/both/);
  });
});
