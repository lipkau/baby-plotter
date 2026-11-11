import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { type AuthConfig, ConfigError, readAuthConfig } from "./auth.ts";
import { openDb } from "./db.ts";

const port = Number(process.env.PORT ?? 3000);
const dataDir = process.env.DATA_DIR ?? join(process.cwd(), "data");
const webDir = join(import.meta.dirname, "..", "web", "dist");

let auth: AuthConfig;
try {
  auth = readAuthConfig(process.env);
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`Configuration error: ${err.message}`);
  process.exit(1);
}

const db = openDb(join(dataDir, "baby-plotter.db"));
const app = createApp({ db, auth });

if (existsSync(webDir)) {
  const root = relative(process.cwd(), webDir) || ".";
  const indexFile = join(webDir, "index.html");
  app.use(
    "/assets/*",
    serveStatic({
      root,
      onFound: (_path, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
    }),
  );
  // Hashed assets that do not exist (e.g. from an older build) are a 404, not the app.
  app.get("/assets/*", (c) => c.text("Not found", 404));
  app.use(
    "*",
    serveStatic({
      root,
      onFound: (path, c) => {
        if (path.endsWith(".html")) c.header("Cache-Control", "no-cache");
      },
    }),
  );
  // Client-side routes all render the single-page app; read per request so a rebuild is picked up.
  app.get("*", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.html(readFileSync(indexFile, "utf8"));
  });
}

const server = serve({ fetch: app.fetch, port }, (info) => {
  const signIn =
    auth.mode === "oidc" ? `OIDC via ${auth.issuer.href}` : auth.mode === "basic" ? "basic auth" : "no sign-in";
  console.log(`Baby Plotter listening on http://localhost:${info.port} (data in ${dataDir}, ${signIn})`);
});

const shutdown = () => {
  server.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
