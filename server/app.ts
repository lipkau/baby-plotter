import { type Context, Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { secureHeaders } from "hono/secure-headers";
import type { ZodType } from "zod";
import type { ApiError, Me } from "../shared/types.ts";
import { type AuthConfig, createOidcAuth } from "./auth.ts";
import { BabyBuddyError, importBabyBuddy, previewBabyBuddy } from "./babybuddy.ts";
import type { Db } from "./db.ts";
import { createRepo } from "./repo.ts";
import { babyBuddyConnectSchema, babyBuddyImportSchema, entrySchema, formatIssues, kidSchema } from "./schemas.ts";

export interface AppOptions {
  db: Db;
  auth?: AuthConfig;
}

const fail = (c: Context, status: 400 | 404 | 415 | 422 | 502, body: ApiError) => c.json(body, status);

async function parse<T>(c: Context, schema: ZodType<T>): Promise<{ data: T } | { response: Response }> {
  // Cross-site forms can only send form or text/plain bodies, and cross-site scripts need a CORS
  // preflight for JSON, which this API never grants. Requiring JSON therefore blocks CSRF, and
  // unlike an Origin check it keeps working behind a TLS-terminating reverse proxy.
  if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) {
    return { response: fail(c, 415, { error: "Send the request body as JSON (Content-Type: application/json)" }) };
  }
  const json = await c.req.json().catch(() => undefined);
  if (json === undefined) return { response: fail(c, 400, { error: "Request body must be JSON" }) };
  const result = schema.safeParse(json);
  if (!result.success) {
    return { response: fail(c, 422, { error: "Some fields need attention", issues: formatIssues(result.error) }) };
  }
  return { data: result.data };
}

const idParam = (c: Context) => {
  const id = Number(c.req.param("id"));
  return Number.isInteger(id) && id > 0 ? id : null;
};

export function createApp({ db, auth = { mode: "none" } }: AppOptions) {
  const repo = createRepo(db);
  const app = new Hono();

  app.use(secureHeaders({ crossOriginEmbedderPolicy: false }));
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.use(compress());

  if (auth.mode === "basic") {
    app.use("*", basicAuth({ username: auth.username, password: auth.password }));
    app.get("/api/me", (c) => c.json({ mode: "basic", user: null } satisfies Me));
  } else if (auth.mode === "oidc") {
    // The page and its assets stay public so the app can show its signed-out screen;
    // everything under /api except the health check needs a session.
    const oidc = createOidcAuth(db, auth);
    app.route("/auth", oidc.routes);
    app.get("/api/me", oidc.me);
    app.use("/api/*", oidc.requireSession);
  } else {
    app.get("/api/me", (c) => c.json({ mode: "none", user: null } satisfies Me));
  }
  app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024 }));

  const api = new Hono();

  api.get("/kids", (c) => c.json(repo.listKids()));

  api.post("/kids", async (c) => {
    const p = await parse(c, kidSchema);
    if ("response" in p) return p.response;
    return c.json(repo.createKid(p.data), 201);
  });

  api.put("/kids/:id", async (c) => {
    const id = idParam(c);
    const p = await parse(c, kidSchema);
    if ("response" in p) return p.response;
    const earliest = id ? repo.earliestEntryDate(id) : null;
    if (earliest && earliest < p.data.birthDate) {
      return fail(c, 422, {
        error: "Some fields need attention",
        issues: [{ path: "birthDate", message: `There are measurements from ${earliest}, before this birth date` }],
      });
    }
    const kid = id ? repo.updateKid(id, p.data) : null;
    return kid ? c.json(kid) : fail(c, 404, { error: "Kid not found" });
  });

  api.delete("/kids/:id", (c) => {
    const id = idParam(c);
    return id && repo.deleteKid(id) ? c.body(null, 204) : fail(c, 404, { error: "Kid not found" });
  });

  api.get("/entries", (c) => {
    const kidId = c.req.query("kidId");
    return c.json(repo.listEntries(kidId ? Number(kidId) : undefined));
  });

  const validateEntry = async (c: Context) => {
    const p = await parse(c, entrySchema);
    if ("response" in p) return p;
    const kid = repo.getKid(p.data.kidId);
    if (!kid)
      return {
        response: fail(c, 422, { error: "Kid not found", issues: [{ path: "kidId", message: "Choose a kid" }] }),
      };
    if (p.data.date < kid.birthDate) {
      return {
        response: fail(c, 422, {
          error: "Some fields need attention",
          issues: [{ path: "date", message: `Date is before ${kid.name}'s birth date` }],
        }),
      };
    }
    return p;
  };

  api.post("/entries", async (c) => {
    const p = await validateEntry(c);
    if ("response" in p) return p.response;
    return c.json(repo.createEntry(p.data), 201);
  });

  api.put("/entries/:id", async (c) => {
    const id = idParam(c);
    const p = await validateEntry(c);
    if ("response" in p) return p.response;
    const entry = id ? repo.updateEntry(id, p.data) : null;
    return entry ? c.json(entry) : fail(c, 404, { error: "Measurement not found" });
  });

  api.delete("/entries/:id", (c) => {
    const id = idParam(c);
    return id && repo.deleteEntry(id) ? c.body(null, 204) : fail(c, 404, { error: "Measurement not found" });
  });

  api.get("/export", (c) => {
    c.header(
      "Content-Disposition",
      `attachment; filename="baby-plotter-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    return c.json({
      version: 1,
      exportedAt: new Date().toISOString(),
      kids: repo.listKids(),
      entries: repo.listEntries(),
    });
  });

  api.post("/import/babybuddy/preview", async (c) => {
    const p = await parse(c, babyBuddyConnectSchema);
    if ("response" in p) return p.response;
    return c.json(await previewBabyBuddy(p.data.url, p.data.token));
  });

  api.post("/import/babybuddy", async (c) => {
    const p = await parse(c, babyBuddyImportSchema);
    if ("response" in p) return p.response;
    return c.json(await importBabyBuddy(db, repo, p.data));
  });

  api.notFound((c) => fail(c, 404, { error: "Not found" }));
  api.onError((err, c) => {
    if (err instanceof BabyBuddyError) return fail(c, 502, { error: err.message });
    console.error(err);
    return c.json({ error: "Something went wrong on the server. Check the container logs." }, 500);
  });

  app.route("/api", api);
  return app;
}
