import { scaleLinear } from "d3-scale";
import { area, curveMonotoneX, line } from "d3-shape";
import { useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { Wordmark } from "../components/Wordmark.tsx";
import { normalQuantile, percentileCurve } from "../growth/reference.ts";
import { expireDraft } from "../lib/draft.ts";
import { kidColor } from "../lib/palette.ts";

/** Matches the error codes the server's /auth routes redirect with. */
const PROBLEMS: Record<string, string> = {
  denied: "authentik did not let you in. Ask whoever runs authentik to give your account access to Baby Plotter.",
  expired: "That sign-in took too long or was finished in a different browser. Start it again.",
  failed: "Sign-in did not complete. Try again; if it keeps failing, the container logs say why.",
  unreachable: "authentik is not reachable right now. Try again in a moment.",
};

export function SignedOut() {
  const [location] = useLocation();
  const search = useSearch();
  useEffect(expireDraft, []);
  const error = new URLSearchParams(search).get("error");
  const afterSignOut = location === "/signed-out" && !error;
  const returnTo = location === "/signed-out" ? "/" : `${location}${search ? `?${search}` : ""}`;

  return (
    <>
      <header className="topbar">
        <Wordmark />
      </header>
      <main id="main" className="page signed-out">
        <div className="signed-out-text">
          {error && (
            <p className="notice notice-error" role="alert">
              {PROBLEMS[error] ?? PROBLEMS.failed}
            </p>
          )}
          <h1>{afterSignOut ? "You’re signed out" : "Sign in to see the growth charts"}</h1>
          <p>
            {afterSignOut
              ? "Sign in again whenever you want to look at or add measurements."
              : "Your kids’ measurements are only shown to signed-in family members. You’ll continue to the authentik sign-in page."}
          </p>
          <a
            className="button button-primary button-large"
            href={`/auth/login?returnTo=${encodeURIComponent(returnTo)}`}
          >
            Sign in
          </a>
        </div>
        <ReferenceArt />
      </main>
    </>
  );
}

/** Real WHO weight bands for girls, 0–2 years, with an illustrative line along them. */
function ReferenceArt() {
  const width = 560;
  const height = 360;
  const x = scaleLinear()
    .domain([0, 730])
    .range([8, width - 8]);
  const y = scaleLinear()
    .domain([2, 15])
    .range([height - 8, 8]);
  const curve = (p: number) =>
    percentileCurve("who", "weight", "female", normalQuantile(p / 100), 0, 730, 60)[0].points;
  const [p3, p15, p50, p85, p97] = [3, 15, 50, 85, 97].map(curve);
  const band = (lo: Array<[number, number]>, hi: Array<[number, number]>) =>
    area<[number, number]>()
      .x((d) => x(d[0]))
      .y0((d) => y(d[1]))
      .y1((_, i) => y(hi[i][1]))
      .curve(curveMonotoneX)(lo) ?? "";
  const path = line<[number, number]>()
    .x((d) => x(d[0]))
    .y((d) => y(d[1]))
    .curve(curveMonotoneX);
  const sample: Array<[number, number]> = [
    [0, 3.0],
    [60, 4.9],
    [150, 6.6],
    [270, 7.9],
    [420, 9.1],
    [600, 10.4],
  ];

  return (
    <svg className="signed-out-art" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path className="band band-outer" d={band(p3, p97)} />
      <path className="band band-inner" d={band(p15, p85)} />
      <path className="ref-median" d={path(p50) ?? ""} />
      <g className="series">
        <path d={path(sample) ?? ""} stroke={kidColor(1)} />
        {sample.map(([a, v]) => (
          <circle key={a} cx={x(a)} cy={y(v)} r={4} fill={kidColor(1)} />
        ))}
      </g>
    </svg>
  );
}
