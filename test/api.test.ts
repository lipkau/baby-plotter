import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../server/app.ts";
import { type Db, openDb } from "../server/db.ts";

let db: Db;
let app: ReturnType<typeof createApp>;

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

const twin = { name: "Mia", sex: "female", birthDate: "2026-03-01", dueDate: "2026-04-19" };

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp({ db });
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
});

describe("kids", () => {
  it("creates kids with distinct colours and validates input", async () => {
    const a = await (await app.request("/api/kids", json("POST", twin))).json();
    const b = await (await app.request("/api/kids", json("POST", { ...twin, name: "Lea" }))).json();
    expect(a).toMatchObject({ id: 1, name: "Mia", dueDate: "2026-04-19", color: 0 });
    expect(b.color).toBe(1);

    const bad = await app.request("/api/kids", json("POST", { name: "", sex: "x", birthDate: "2026-02-30" }));
    expect(bad.status).toBe(422);
    const body = await bad.json();
    expect(body.issues.map((i: { path: string }) => i.path).sort()).toEqual(["birthDate", "name", "sex"]);
    expect(body.issues.find((i: { path: string }) => i.path === "birthDate").message).toBe("Enter a valid date");
  });

  it("refuses bodies that are not JSON, so cross-site forms cannot post", async () => {
    const res = await app.request("/api/kids", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(twin),
    });
    expect(res.status).toBe(415);
    expect(await (await app.request("/api/kids")).json()).toEqual([]);
  });

  it("rejects implausible due dates", async () => {
    const res = await app.request("/api/kids", json("POST", { ...twin, dueDate: "2026-09-01" }));
    expect(res.status).toBe(422);
    expect((await res.json()).issues[0].path).toBe("dueDate");
  });

  it("asks only for the birth date when it is missing next to a due date", async () => {
    const res = await app.request("/api/kids", json("POST", { ...twin, birthDate: "" }));
    expect((await res.json()).issues).toEqual([{ path: "birthDate", message: "Enter a valid date" }]);
  });

  it("explains missing and overlong text in plain words", async () => {
    const issues = async (path: string, body: unknown) =>
      (await (await app.request(path, json("POST", body))).json()).issues;
    const { name: _, ...unnamed } = twin;
    expect(await issues("/api/kids", unnamed)).toEqual([{ path: "name", message: "Enter a name" }]);
    expect(await issues("/api/kids", { ...twin, name: "x".repeat(61) })).toEqual([
      { path: "name", message: "Use at most 60 characters" },
    ]);
    expect(await issues("/api/entries", { date: "2026-03-02", weightKg: 1.9 })).toEqual([
      { path: "kidId", message: "Choose a kid" },
    ]);
  });

  it("deletes a kid with its measurements", async () => {
    await app.request("/api/kids", json("POST", twin));
    await app.request("/api/entries", json("POST", { kidId: 1, date: "2026-03-02", weightKg: 1.9 }));
    expect((await app.request("/api/kids/1", { method: "DELETE" })).status).toBe(204);
    expect(await (await app.request("/api/entries")).json()).toEqual([]);
  });
});

describe("unknown API paths", () => {
  it("answer with a JSON 404, even with the single-page app's catch-all route behind them", async () => {
    // server/index.ts adds this after createApp() to serve the page for client-side routes.
    app.get("*", (c) => c.html("<!doctype html>"));
    for (const path of ["/api", "/api/", "/api/nope", "/api/kids/1/nope"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(404);
      expect(await res.json(), path).toEqual({ error: "Not found" });
    }
    expect((await app.request("/api/kids", { method: "PATCH" })).status).toBe(404);
    expect((await app.request("/kids/1")).status).toBe(200);
  });
});

describe("without user accounts", () => {
  it("lets everyone edit every kid and gives new kids no owner", async () => {
    const created = await app.request("/api/kids", json("POST", twin));
    expect(await created.json()).toMatchObject({ owners: [], canEdit: true });
    expect((await app.request("/api/kids/1", json("PUT", { ...twin, name: "Lea" }))).status).toBe(200);
  });
});

describe("entries", () => {
  beforeEach(async () => {
    await app.request("/api/kids", json("POST", twin));
  });

  it("stores a visit with several measurements and an event", async () => {
    const res = await app.request(
      "/api/entries",
      json("POST", { kidId: 1, date: "2026-04-05", event: " U3 ", weightKg: 2.61, lengthCm: 47.5, headCm: "" }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ event: "U3", weightKg: 2.61, lengthCm: 47.5, headCm: null });
  });

  it("requires at least one measurement and a date after birth", async () => {
    const none = await app.request("/api/entries", json("POST", { kidId: 1, date: "2026-04-05" }));
    expect(none.status).toBe(422);
    const early = await app.request("/api/entries", json("POST", { kidId: 1, date: "2026-02-01", weightKg: 2 }));
    expect((await early.json()).issues[0].path).toBe("date");
  });

  it("refuses to move a birth date past existing measurements", async () => {
    await app.request("/api/entries", json("POST", { kidId: 1, date: "2026-03-02", weightKg: 1.9 }));
    const res = await app.request("/api/kids/1", json("PUT", { ...twin, birthDate: "2026-03-10" }));
    expect(res.status).toBe(422);
  });

  it("updates and deletes", async () => {
    await app.request("/api/entries", json("POST", { kidId: 1, date: "2026-03-02", weightKg: 1.9 }));
    const upd = await app.request("/api/entries/1", json("PUT", { kidId: 1, date: "2026-03-03", weightKg: 1.95 }));
    expect(await upd.json()).toMatchObject({ date: "2026-03-03", weightKg: 1.95 });
    expect((await app.request("/api/entries/1", { method: "DELETE" })).status).toBe(204);
    expect((await app.request("/api/entries/1", { method: "DELETE" })).status).toBe(404);
  });
});

describe("Baby Buddy import", () => {
  const pages: Record<string, unknown> = {
    "/api/children/": { results: [{ id: 7, first_name: "Mia", last_name: "L", birth_date: "2026-03-01" }], next: null },
    "/api/weight/": {
      results: [{ child: 7, weight: 1890, date: "2026-03-02", notes: "", tags: [] }],
      next: "http://bb.example/api/weight/?limit=500&offset=1",
    },
    "/api/weight/?offset=1": {
      results: [{ child: 7, weight: 2610, date: "2026-04-05", notes: "x".repeat(600), tags: ["U3"] }],
      next: null,
    },
    "/api/height/": { results: [{ child: 7, height: 47.5, date: "2026-04-05", tags: [] }], next: null },
    "/api/head-circumference/": { results: [], next: null },
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", async (input: URL, init: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe("https://bb.example");
      expect((init.headers as Record<string, string>).Authorization).toBe("Token secret");
      const key = url.pathname + (url.searchParams.has("offset") ? `?offset=${url.searchParams.get("offset")}` : "");
      return new Response(JSON.stringify(pages[key]), { status: pages[key] ? 200 : 404 });
    });
  });

  it("previews children with counts and guesses grams", async () => {
    const res = await app.request(
      "/api/import/babybuddy/preview",
      json("POST", { url: "https://bb.example", token: "secret" }),
    );
    expect(await res.json()).toEqual({
      weightUnit: "g",
      children: [{ id: 7, name: "Mia L", birthDate: "2026-03-01", counts: { weight: 2, length: 1, head: 0 } }],
    });
  });

  it("imports, merges same-day values and is idempotent", async () => {
    const req = {
      url: "https://bb.example/",
      token: "secret",
      weightUnit: "g",
      children: [{ babyBuddyId: 7, create: twin }],
    };
    const first = await (await app.request("/api/import/babybuddy", json("POST", req))).json();
    expect(first).toEqual({ kidsCreated: 1, entriesCreated: 2, entriesUpdated: 0, valuesSkipped: 0 });
    const entries = await (await app.request("/api/entries")).json();
    expect(entries).toMatchObject([
      { date: "2026-03-02", weightKg: 1.89, event: null },
      { date: "2026-04-05", weightKg: 2.61, lengthCm: 47.5, event: "U3", note: "x".repeat(500) },
    ]);

    const again = await (
      await app.request("/api/import/babybuddy", json("POST", { ...req, children: [{ babyBuddyId: 7, kidId: 1 }] }))
    ).json();
    expect(again).toEqual({ kidsCreated: 0, entriesCreated: 0, entriesUpdated: 0, valuesSkipped: 3 });
  });

  it("skips a value that any entry of that day already has", async () => {
    const children = [{ babyBuddyId: 7, kidId: 1 }];
    const req = json("POST", { url: "https://bb.example/", token: "secret", weightUnit: "g", children });
    const runImport = async () => (await app.request("/api/import/babybuddy", req)).json();
    await app.request("/api/kids", json("POST", twin));
    const head = { kidId: 1, date: "2026-04-05", headCm: 33 };
    const weight = { kidId: 1, date: "2026-04-05", weightKg: 2.6 };
    await app.request("/api/entries", json("POST", head));
    await app.request("/api/entries", json("POST", weight));

    // Only the length is missing on that day; the weight is in the second entry.
    expect(await runImport()).toEqual({
      kidsCreated: 0,
      entriesCreated: 1,
      entriesUpdated: 1,
      valuesSkipped: 1,
    });
    expect(await (await app.request("/api/entries")).json()).toMatchObject([
      { date: "2026-03-02", weightKg: 1.89 },
      { ...head, weightKg: null, lengthCm: 47.5 },
      { ...weight, lengthCm: null, headCm: null },
    ]);
    expect(await runImport()).toMatchObject({ entriesCreated: 0, entriesUpdated: 0, valuesSkipped: 3 });
  });

  it("reports a rejected key", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
    const res = await app.request(
      "/api/import/babybuddy/preview",
      json("POST", { url: "https://bb.example", token: "x" }),
    );
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/rejected the API key/);
  });
});

describe("basic auth", () => {
  it("protects the API but not the health check", async () => {
    const secured = createApp({ db, auth: { mode: "basic", username: "u", password: "p" } });
    expect((await secured.request("/api/kids")).status).toBe(401);
    expect((await secured.request("/api/health")).status).toBe(200);
    const ok = await secured.request("/api/kids", { headers: { Authorization: `Basic ${btoa("u:p")}` } });
    expect(ok.status).toBe(200);
  });
});
