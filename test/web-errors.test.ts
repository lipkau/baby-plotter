import { QueryClientProvider } from "@tanstack/react-query";
import { createElement, type FunctionComponent } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Router } from "wouter";
import type { Me } from "../shared/types.ts";
import { App } from "../web/src/App.tsx";
import { formError, queryClient, RequestError } from "../web/src/api.ts";

// Without this, a query that failed before it had data renders as if it were still loading.
queryClient.setDefaultOptions({ queries: { retryOnMount: false } });

const render = () => {
  const page = createElement(QueryClientProvider, { client: queryClient }, createElement(App));
  return renderToString(
    createElement(Router as FunctionComponent<{ ssrPath: string }>, { ssrPath: "/nothing-here" }, page),
  );
};

const load = (key: string, data: unknown) => queryClient.setQueryData([key], data);
const failRefresh = (key: string) =>
  queryClient
    .getQueryCache()
    .build(queryClient, { queryKey: [key] })
    .setState({ status: "error", error: new Error("The server answered 502") });

afterEach(() => queryClient.clear());

describe("loading errors", () => {
  it.each(["me", "kids", "entries"])("keeps the loaded page when refreshing %s fails", (key) => {
    load("me", { mode: "none", user: null } satisfies Me);
    load("kids", []);
    load("entries", []);
    expect(render()).not.toContain("Could not refresh");

    failRefresh(key);
    const html = render();
    expect(html).toContain("Nothing here.");
    expect(html).toContain("Could not refresh");
    expect(html).toContain("The server answered 502");
  });

  it("shows only the error when nothing was loaded before", () => {
    failRefresh("me");
    expect(render()).toContain("The server answered 502");
    expect(render()).not.toContain("Could not refresh");

    load("me", { mode: "none", user: null } satisfies Me);
    load("kids", []);
    failRefresh("entries");
    const html = render();
    expect(html).toContain("The server answered 502");
    expect(html).not.toContain("Nothing here.");
  });
});

describe("form errors", () => {
  const failed = (...paths: string[]) =>
    new RequestError({
      error: "Some fields need attention",
      issues: paths.map((path) => ({ path, message: `${path}!` })),
    });

  it("reports what no field shows, so a failed save is never silent", () => {
    expect(formError(null, ["date"])).toBeUndefined();
    expect(formError(new RequestError({ error: "Not reachable" }), ["date"])).toBe("Not reachable");
    expect(formError(failed("date"), ["date"])).toBeUndefined();
    expect(formError(failed("date", "kidId"), ["date"])).toBe("kidId!");
  });
});
