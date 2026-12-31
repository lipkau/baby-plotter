import { type Context, Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { secureHeaders } from "hono/secure-headers";
import type { ZodType } from "zod";
import type { ApiError, Kid, Me } from "../shared/types.ts";
import { type ApiEnv, canEdit, ForbiddenError, NO_ACCOUNTS, requireEdit, type Viewer } from "./access.ts";
import { type AuthConfig, createOidcAuth } from "./auth.ts";
import { BabyBuddyError, importBabyBuddy, previewBabyBuddy } from "./babybuddy.ts";
import { exportBackup, previewRestore, restoreBackup } from "./backup.ts";
import { type Db, transaction } from "./db.ts";
import { createRepo, type StoredKid } from "./repo.ts";
import {
  babyBuddyConnectSchema,
  babyBuddyImportSchema,
  backupSchema,
  entrySchema,
  formatIssues,
  kidSchema,
  kidUpdateSchema,
  restoreSchema,
} from "./schemas.ts";

export interface AppOptions {
  db: Db;
  auth?: AuthConfig;
}

const fail = (c: Context, status: 400 | 403 | 404 | 415 | 422 | 502, body: ApiError) => c.json(body, status);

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

const toKid = (kid: StoredKid, viewer: Viewer): Kid => ({ ...kid, canEdit: canEdit(viewer, kid) });

export function createApp({ db, auth = { mode: "none" } }: AppOptions) {
  const repo = createRepo(db);
  const app = new Hono<ApiEnv>();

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
  if (auth.mode !== "oidc") {
    app.use("/api/*", async (c, next) => {
      c.set("viewer", NO_ACCOUNTS);
      await next();
    });
  }
  const defaultLimit = bodyLimit({ maxSize: 1024 * 1024 });
  // A backup holds every record at once, so it can outgrow the limit for a single one.
  const backupLimit = bodyLimit({ maxSize: 16 * 1024 * 1024 });
  app.use("/api/*", (c, next) => (c.req.path.startsWith("/api/import/backup") ? backupLimit : defaultLimit)(c, next));

  const api = new Hono<ApiEnv>();

  api.get("/kids", (c) => c.json(repo.listKids().map((kid) => toKid(kid, c.get("viewer")))));

  api.post("/kids", async (c) => {
    const p = await parse(c, kidSchema);
    if ("response" in p) return p.response;
    const viewer = c.get("viewer");
    const kid = transaction(db, () => repo.createKid(p.data, viewer.userId));
    return c.json(toKid(kid, viewer), 201);
  });

  api.put("/kids/:id", async (c) => {
    const id = idParam(c);
    const p = await parse(c, kidUpdateSchema);
    if ("response" in p) return p.response;
    const viewer = c.get("viewer");
    const current = id ? repo.getKid(id) : null;
    if (!current) return fail(c, 404, { error: "Kid not found" });
    requireEdit(viewer, current);
    const earliest = repo.earliestEntryDate(current.id);
    if (earliest && earliest < p.data.birthDate) {
      return fail(c, 422, {
        error: "Some fields need attention",
        issues: [{ path: "birthDate", message: `There are measurements from ${earliest}, before this birth date` }],
      });
    }
    const users = new Set(repo.listUsers().map((u) => u.id));
    if (p.data.ownerIds?.some((ownerId) => !users.has(ownerId))) {
      return fail(c, 422, {
        error: "Some fields need attention",
        issues: [{ path: "ownerIds", message: "One of these owners no longer exists. Reload and choose again." }],
      });
    }
    const kid = transaction(db, () => repo.updateKid(current.id, p.data));
    return kid ? c.json(toKid(kid, viewer)) : fail(c, 404, { error: "Kid not found" });
  });

  api.delete("/kids/:id", (c) => {
    const id = idParam(c);
    const kid = id ? repo.getKid(id) : null;
    if (!kid) return fail(c, 404, { error: "Kid not found" });
    requireEdit(c.get("viewer"), kid);
    repo.deleteKid(kid.id);
    return c.body(null, 204);
  });

  api.get("/users", (c) => c.json(repo.listUsers()));

  api.get("/entries", (c) => {
    const kidId = c.req.query("kidId");
    return c.json(repo.listEntries(kidId ? Number(kidId) : undefined));
  });

  const validateEntry = async (c: Context<ApiEnv>) => {
    const p = await parse(c, entrySchema);
    if ("response" in p) return p;
    const kid = repo.getKid(p.data.kidId);
    if (!kid)
      return {
        response: fail(c, 422, {
          error: "Kid not found",
          issues: [{ path: "kidId", message: "This kid no longer exists. Reload the page." }],
        }),
      };
    requireEdit(c.get("viewer"), kid);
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

  /** The stored measurement, once its current kid is known to be editable. */
  const editableEntry = (c: Context<ApiEnv>) => {
    const id = idParam(c);
    const entry = id ? repo.getEntry(id) : null;
    const kid = entry ? repo.getKid(entry.kidId) : null;
    if (!entry || !kid) return null;
    requireEdit(c.get("viewer"), kid);
    return entry;
  };

  api.post("/entries", async (c) => {
    const p = await validateEntry(c);
    if ("response" in p) return p.response;
    return c.json(repo.createEntry(p.data), 201);
  });

  api.put("/entries/:id", async (c) => {
    // This checks the kid the measurement moves to; editableEntry checks the one it belongs to now.
    const p = await validateEntry(c);
    if ("response" in p) return p.response;
    const current = editableEntry(c);
    const entry = current ? repo.updateEntry(current.id, p.data) : null;
    return entry ? c.json(entry) : fail(c, 404, { error: "Measurement not found" });
  });

  api.delete("/entries/:id", (c) => {
    const entry = editableEntry(c);
    return entry && repo.deleteEntry(entry.id) ? c.body(null, 204) : fail(c, 404, { error: "Measurement not found" });
  });

  api.get("/export", (c) => {
    c.header(
      "Content-Disposition",
      `attachment; filename="baby-plotter-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    return c.json(exportBackup(repo));
  });

  api.post("/import/backup/preview", async (c) => {
    const p = await parse(c, backupSchema);
    if ("response" in p) return p.response;
    return c.json(previewRestore(repo, p.data, c.get("viewer")));
  });

  api.post("/import/backup", async (c) => {
    const p = await parse(c, restoreSchema);
    if ("response" in p) return p.response;
    return c.json(restoreBackup(db, repo, p.data, c.get("viewer")));
  });

  api.post("/import/babybuddy/preview", async (c) => {
    const p = await parse(c, babyBuddyConnectSchema);
    if ("response" in p) return p.response;
    return c.json(await previewBabyBuddy(p.data.url, p.data.token));
  });

  api.post("/import/babybuddy", async (c) => {
    const p = await parse(c, babyBuddyImportSchema);
    if ("response" in p) return p.response;
    return c.json(await importBabyBuddy(db, repo, p.data, c.get("viewer")));
  });

  // A route, not api.notFound(): Hono only calls notFound when no route matches at all, and
  // server/index.ts adds a catch-all for the single-page app that would serve it the page instead.
  api.all("*", (c) => fail(c, 404, { error: "Not found" }));
  api.onError((err, c) => {
    if (err instanceof ForbiddenError) return fail(c, 403, { error: err.message });
    if (err instanceof BabyBuddyError) return fail(c, 502, { error: err.message });
    console.error(err);
    return c.json({ error: "Something went wrong on the server. Check the container logs." }, 500);
  });

  app.route("/api", api);
  return app;
}
