# Contributing to Baby Plotter

Use fictional records in tests, screenshots and reports. Keep backups and credentials out of Git.
[Report security problems privately](.github/SECURITY.md).

## Develop

Needs the Node version in `.nvmrc`, which `nvm use` picks. Node runs the TypeScript server directly and
provides the built-in `node:sqlite`.

```bash
nvm use
npm ci
npm run dev        # the API, and Vite with a proxy to it; each prints its URL

# In a separate terminal
npm test
npm run typecheck
npm run lint
npm run build
```

| Path                                 | What lives there                                            |
| ------------------------------------ | ----------------------------------------------------------- |
| `server/`                            | Hono API, SQLite, sign-in, permissions, Baby Buddy importer |
| `web/src/growth/`                    | Reference tables and the LMS / z-score maths                |
| `web/src/components/GrowthChart.tsx` | The SVG chart (d3 scales, React rendering)                  |
| `shared/types.ts`                    | Types shared by server and client                           |
| `scripts/build_reference.py`         | Regenerates `reference-data.json` from the source tables    |

### Reference data

`web/src/growth/reference-data.json` is generated from the published LMS tables. To rebuild it, download the source
files into separate folders and run the script:

- WHO 2006 (`weianthro.txt`, `lenanthro.txt`, `hcanthro.txt`) from
  [WorldHealthOrganization/anthro](https://github.com/WorldHealthOrganization/anthro/tree/master/data-raw/growthstandards)
- WHO 2007 (`wfawho2007.txt`, `hfawho2007.txt`) from
  [WorldHealthOrganization/anthroplus](https://github.com/WorldHealthOrganization/anthroplus/tree/master/data-raw/growthstandards)
- Kromeyer-Hauschild, KiGGS and Olsen (`kro.ref.rda`, `kiggs.ref.rda`, `preterm.ref.rda`) from the
  [childsds](https://github.com/mvogel78/childsds/tree/master/data) R package

```bash
uv run --python 3.12 --with rdata --with pandas python -I scripts/build_reference.py \
  --who path/to/who --who2007 path/to/who2007 --childsds path/to/childsds \
  --out web/src/growth/reference-data.json
```

The source packages declare GPL-3 for `anthro` and `childsds`, and GPL-3 or later for `anthroplus`.
Keep [the attribution notice](NOTICE.md) up to date when regenerating the tables.

## Pull requests

Use Conventional Commits. Run the four checks above before submitting. Use `npm run lint:fix` for safe Biome fixes.
For a change to growth calculations, cite the source table or paper and check a published value in
`test/growth.test.ts`. Regenerate the tables with the script above whenever their inputs change.

## CI and container images

[CI](.github/workflows/ci.yml) checks release labels first, then runs workflow lint, Biome, TypeScript, Vitest and the production build.
After those pass it builds the image, starts it with `tests/smoke.sh` and publishes it if that passes. Branch protection requires the combined **CI result** check.

| Event                        | Image at `ghcr.io/lipkau/baby-plotter`           |
| ---------------------------- | ------------------------------------------------ |
| Fork pull request            | amd64 build only                                 |
| Same-repository pull request | `pr-<number>` and `sha-…` for amd64              |
| Push to `main`               | `main`, `latest` and `sha-…` for amd64 and arm64 |

[Daily cleanup](.github/workflows/image-cleanup.yml) removes eligible previews after seven days.
Publishing an image leaves deployments unchanged.

[Renovate](renovate.json) opens pull requests. After CI passes, compatible minor, patch and digest updates
can merge automatically. Review majors and 0.x minor updates. When moving to a new Node LTS line, change
`.nvmrc` (`lts/<codename>`), the Dockerfile, `engines.node` and `@types/node` together.

## Releases

If a PR touches the image inputs listed in the `release-check` job, select exactly one release label.
This includes the npm lockfile and development dependencies because the browser build uses them.
Changes limited to documentation outside the image, tests or CI need no release label.

| Label           | Effect                                                      |
| --------------- | ----------------------------------------------------------- |
| `release:patch` | Compatible fix or maintenance                               |
| `release:minor` | Compatible feature                                          |
| `release:major` | Breaking change, such as a required configuration migration |

Replace Renovate's `release:review` with the appropriate label. After correcting labels, rerun failed jobs.
Use squash or merge commits so the release workflow can find the PR. Avoid rebase merges and direct pushes.

On `main`, CI checks all shipped changes since the last stable tag and uses the largest requested bump.
It promotes the published digest to the exact version (with and without the `v` prefix), updates the
major and minor aliases and creates a GitHub release. A documentation-only merge with no pending shipped
changes keeps the current version. If a merged PR blocks publication, fix its labels and rerun the newest
blocked `main` run.

### First release

1. From a checkout of [gh-tools](https://github.com/lipkau/gh-tools), run
   `scripts/setup-release-labels.sh lipkau/baby-plotter`. Disable rebase merges in repository settings.
2. Before merging the release workflow, review the current tip of `main` and approve a stable baseline.
   Fetch `origin` and tag the reviewed commit in Baby Plotter. For example, for a baseline of `v0.1.0`,
   run `git tag -a v0.1.0 <reviewed-sha> -m "Release baseline"` and `git push origin refs/tags/v0.1.0`.
3. Ensure any shipped changes between that commit and the merge have valid labels. The baseline establishes
   the starting version. The first patch merge after it publishes `v0.1.1`.
