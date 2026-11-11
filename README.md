# Baby Plotter

Track your kids' weight, length and head circumference, and see them against WHO or German percentile curves. Kids
born early can be plotted at their actual age, their corrected age, or both at once.

![Kid page with weight chart, percentile bands and corrected-age view](docs/screenshot.png)

- Several kids, each with sex, birth date and an optional due date
- One entry per visit: any mix of weight, length and head circumference, tagged with an event such as `U3`
- Percentile curves from the WHO standards or German references (Kromeyer-Hauschild, KiGGS)
- Corrected age for kids born before 37 weeks, with an intrauterine reference before the due date
- An overview that compares kids by percentile (fair across boys and girls) or by raw value
- Import from [Baby Buddy](https://github.com/babybuddy/babybuddy)
- One container, one SQLite file, optional password

## Run it

```yaml
# docker-compose.yml
services:
  baby-plotter:
    image: ghcr.io/lipkau/baby-plotter:latest
    restart: unless-stopped
    ports:
      - "3000:3000"
    volumes:
      - baby-plotter-data:/data
    environment:
      TZ: Europe/Berlin
      # Sign in with authentik; see "Sign-in" below.
      # APP_URL: https://babyplotter.example.com
      # OIDC_ISSUER: https://authentik.example.com/application/o/baby-plotter/
      # OIDC_CLIENT_ID: ...
      # OIDC_CLIENT_SECRET: ...

volumes:
  baby-plotter-data:
```

```bash
docker compose up -d
```

Then open <http://localhost:3000>. CI builds the image for `amd64` and `arm64` on every push to `main`. To build it
yourself instead, replace `image:` with `build: .`. The package is private like the repository, so a host that pulls it
outside the deploy job needs `docker login ghcr.io` with a token that can read packages.

| Variable                                 | Default | Purpose                                                                  |
| ---------------------------------------- | ------- | ------------------------------------------------------------------------ |
| `PORT`                                   | `3000`  | Port inside the container                                                |
| `DATA_DIR`                               | `/data` | Where `baby-plotter.db` lives                                            |
| `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD` | unset   | Set both to require a login. `/api/health` stays open for health checks. |

Sign-in with authentik has its own settings, described under "Sign-in" below.

The container runs as the `node` user (uid 1000). With a named volume this just works. If you bind-mount a host folder
instead, make it writable for uid 1000 first: `chown 1000:1000 ./data`.

Back up by copying the volume, or download a JSON export from **Settings → Backup**.

## Sign-in

The environment picks one of three modes:

- **None** (default): anyone who can reach the app can use it.
- **Basic auth**: `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD`; the browser asks for them.
- **OpenID Connect**, e.g. authentik: the app shows its own sign-in screen and sends you to authentik. Only the page
  itself and `/api/health` are reachable without signing in; every other API call needs a session.

Basic auth and OpenID Connect can't be combined.

### Set up authentik

1. In the authentik admin interface, go to **Applications → Providers → Create** and choose **OAuth2/OpenID Provider**:
   - **Authorization flow**: `default-provider-authorization-implicit-consent` (or the explicit-consent flow if you
     want a confirmation screen)
   - **Client type**: Confidential
   - **Grant types**: only **Authorization code**. Without it, authentik rejects the sign-in with "invalid_request",
     and the app shows "Sign-in did not complete". The app keeps its own session, so it needs no refresh tokens.
   - **Redirect URIs**:
     - `https://babyplotter.example.com/auth/callback`, matching mode Strict, type **Authorization**
     - `https://babyplotter.example.com/signed-out`, matching mode Strict, type **Logout**. Without it, signing out
       ends on a blank authentik page.
   - **Invalidation flow** (under advanced flow settings): pick what **Sign out** should do, see [Signing out](#signing-out)
   - **Signing key**: `authentik Self-signed Certificate`
   - **Scopes**: keep `openid`, `email` and `profile`

2. Under **Applications → Applications → Create**, name it Baby Plotter, use the slug `baby-plotter`, and pick the
   provider. To control who may sign in, add a binding to your family group under the application's **Policy / Group /
   User Bindings**. Without bindings, every authentik user can sign in.

3. Give the container the provider's details:

   ```yaml
   environment:
     APP_URL: https://babyplotter.example.com
     OIDC_ISSUER: https://authentik.example.com/application/o/baby-plotter/
     OIDC_CLIENT_ID: <Client ID from the provider>
     OIDC_CLIENT_SECRET: ${BABY_PLOTTER_OIDC_SECRET} # keep it in .env
   ```

| Variable             | Default                | Purpose                                                                                   |
| -------------------- | ---------------------- | ----------------------------------------------------------------------------------------- |
| `APP_URL`            | required               | The address you open the app at, origin only. Sign-in returns to `APP_URL/auth/callback`. |
| `OIDC_ISSUER`        | required               | authentik shows it on the provider page as **OpenID Configuration Issuer**                |
| `OIDC_CLIENT_ID`     | required               | From the provider                                                                         |
| `OIDC_CLIENT_SECRET` | unset                  | From the provider; leave unset only for a public client                                   |
| `OIDC_SCOPES`        | `openid profile email` | Scopes to request                                                                         |
| `SESSION_DAYS`       | `30`                   | How long you stay signed in without using the app; each day of use extends it             |

The container talks to authentik directly to discover its endpoints and exchange the sign-in code, so `OIDC_ISSUER`
must be reachable from inside the container, not just from your browser. Sessions live in the database, so you stay
signed in across restarts and deploys.

### Signing out

**Sign out** always ends the app's own session, then hands over to authentik, which runs the provider's
**invalidation flow** and returns to `/signed-out`. The flow decides whether you stay signed in to authentik:

| Invalidation flow                              | After signing out                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `default-provider-invalidation-flow` (default) | You're still signed in to authentik, so **Sign in** brings you straight back without a password.                     |
| `default-invalidation-flow`                    | You're signed out of authentik too, which also signs you out of your other authentik apps. Best for a shared tablet. |

Either way, the provider needs the `/signed-out` redirect URI of type **Logout**. If it's missing, authentik has
nowhere to send you, and the default flow has no steps to show, so you're left on a blank page that only says "Powered
by authentik".

## Import from Baby Buddy

**Settings → Import from Baby Buddy** asks for your Baby Buddy address and API key (Baby Buddy user menu → API key).
It lists the children it finds; for each one you either create a new kid or add to an existing one. Baby Buddy does not
store a child's sex or due date, so you enter those here.

- Weight, height and head circumference recorded on the same day become one entry.
- The first tag of a measurement becomes its event, so a Baby Buddy tag `U4` shows up as `U4`.
- Baby Buddy stores numbers without units. The importer guesses grams or kilograms from the values; check the choice.
- Values that already exist are left alone, so you can run the import again after recording more in Baby Buddy.

The import runs on the server, so the Baby Buddy address must be reachable from the container.

## How the charts work

**Corrected age.** For a kid born before 37+0 weeks, corrected age counts from the due date instead of the birth date.
Twins born at 33+0 are 7 weeks early, so at 3 months they are compared with term babies of about 5 weeks. Measurements
taken before the due date land at negative corrected ages. In the **Both** view each measurement appears twice, at its
actual age (faded) and at its corrected age, joined by a line that shows the shift.

**Reference sets.** Each set stitches together sources by age. Where the source changes, the curves step slightly:
the populations behind them differ.

|                            | Before the due date                                                 | From birth                 | Later                                               |
| -------------------------- | ------------------------------------------------------------------- | -------------------------- | --------------------------------------------------- |
| **WHO** weight, length     | Olsen 2010                                                          | WHO 2006 standards to 5 y  | WHO 2007 reference (height to 19 y, weight to 10 y) |
| **WHO** head               | Olsen 2010                                                          | WHO 2006 to 5 y            |                                                     |
| **Germany** weight, length | Voigt 1996 (births from 1992), as published with Kromeyer-Hauschild | Kromeyer-Hauschild to 18 y |                                                     |
| **Germany** head           | Olsen 2010                                                          | WHO 2006 to 4 months       | KiGGS (RKI) to 18 y                                 |

The preterm tables (Olsen, Voigt) are by completed week, so "33 weeks" covers 33+0 to 33+6 and the app places each row
mid-week. The Voigt values come from the LMS fit in the childsds R package; their medians match the published 1992 data,
but the outer percentiles of a few weeks (around 31 weeks for boys) are up to about 100 g off.

Percentiles come from the LMS method; WHO sources use WHO's restricted method beyond ±3 SD. The WHO set draws P3, P15,
P50, P85 and P97, and the German set P3, P10, P50, P90 and P97, matching what each source usually shows.

Percentiles are for orientation. Talk to your paediatrician about how your kids are growing.

## CI and deployment

`.github/workflows/ci.yml` runs three jobs:

| Job                   | Runs on                                                                           | What it does                                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint, typecheck, test | every pull request and push                                                       | `biome ci`, `tsc`, Vitest, production build                                                                                                                             |
| Docker image          | after the checks pass                                                             | Pull requests only build it (amd64). Pushes to `main` publish `ghcr.io/lipkau/baby-plotter:latest` and `sha-…` for amd64 and arm64; `v*` tags also publish the version. |
| Deploy to NAS         | pushes to `main` and manual runs (Actions → CI → Run workflow), on the NAS runner | `docker compose pull` and `up -d` for the baby-plotter service, then waits for its health check                                                                         |

Dependabot (`.github/dependabot.yml`) opens update PRs every Monday: npm minor and patch updates grouped into one PR,
majors one by one, plus the Node base image and the GitHub Actions. Merging any of them deploys it like every other
merge. Node major versions are left to you, so the app stays on an LTS release: bump the `Dockerfile`, `.nvmrc` and
`engines` together.

### Set up the NAS once

The deploy job runs on a self-hosted runner on the NAS and drives your existing compose project, so the compose file
stays the source of truth.

1. Add the app to the NAS compose file:

   ```yaml
   baby-plotter:
     image: ghcr.io/lipkau/baby-plotter:latest
     container_name: baby-plotter
     restart: unless-stopped
     ports:
       - "3000:3000"
     volumes:
       - /share/mnt_volumes/baby-plotter:/data # chown 1000:1000 this folder first
     environment:
       TZ: Europe/Berlin
   ```

2. Create a fine-grained personal access token for the runner: repository access **Only select repositories →
   baby-plotter**, repository permission **Administration: Read and write** (the runner uses it to register itself).
   Put it in the NAS `.env` as `GITHUB_RUNNER_TOKEN`.

3. Add the runner next to it. Mount the folder that holds the compose file at the same path it has on the NAS, so
   `.env` and relative paths resolve the same way:

   ```yaml
   github-runner:
     image: myoung34/github-runner:latest
     container_name: github-runner
     restart: unless-stopped
     environment:
       REPO_URL: https://github.com/lipkau/baby-plotter
       RUNNER_SCOPE: repo
       RUNNER_NAME: nas
       LABELS: baby-plotter-deploy
       ACCESS_TOKEN: ${GITHUB_RUNNER_TOKEN:?Set GITHUB_RUNNER_TOKEN in .env}
       CONFIGURED_ACTIONS_RUNNER_FILES_DIR: /runner-data
     volumes:
       - /var/run/docker.sock:/var/run/docker.sock
       - /share/mnt_volumes/github-runner:/runner-data
       - /path/to/compose-folder:/path/to/compose-folder:ro
   ```

4. In GitHub, under **Settings → Secrets and variables → Actions → Variables**, add:

   | Variable              | Example                                      | Required                                                |
   | --------------------- | -------------------------------------------- | ------------------------------------------------------- |
   | `DEPLOY_COMPOSE_FILE` | `/path/to/compose-folder/docker-compose.yml` | yes                                                     |
   | `DEPLOY_PROJECT`      | `netalert`                                   | only if the compose project name is not the folder name |
   | `DEPLOY_SERVICE`      | `baby-plotter`                               | only if you named the service differently               |
   | `APP_URL`             | `http://nas.local:3000`                      | no; shown as the link on each deployment                |

The runner shows up under **Settings → Actions → Runners**. The first deploy creates a `production` environment, where
you can add protection rules if you ever want to approve deploys by hand. The job logs in to GHCR with the workflow's
own token, so the NAS needs no stored registry credentials for deploys.

The runner can control Docker on the NAS, which amounts to root access. Keep the repository private and the runner
registered to this repository only. Pull requests never reach it: only pushes to `main` run the deploy job.

## Develop

Needs Node 24 (it runs the TypeScript server directly and uses the built-in `node:sqlite`).

```bash
nvm use
npm install
npm run dev        # API on :3000, Vite on :5173 with a proxy to the API
npm test           # growth maths and API tests
npm run typecheck
npm run lint       # Biome lint and format check; lint:fix applies safe fixes, format formats
```

| Path                                 | What lives there                                                  |
| ------------------------------------ | ----------------------------------------------------------------- |
| `server/`                            | Hono API, SQLite schema and queries, sign-in, Baby Buddy importer |
| `web/src/growth/`                    | Reference tables and the LMS / z-score maths                      |
| `web/src/components/GrowthChart.tsx` | The SVG chart (d3 scales, React rendering)                        |
| `shared/types.ts`                    | Types shared by server and client                                 |
| `scripts/build_reference.py`         | Regenerates `reference-data.json` from the source tables          |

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

The WHO packages and `childsds` are GPL-3 licensed. Keep that in mind before publishing builds that bundle these
tables.
