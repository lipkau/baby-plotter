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
      # BASIC_AUTH_USER: parent
      # BASIC_AUTH_PASSWORD: change-me

volumes:
  baby-plotter-data:
```

```bash
docker compose up -d
```

Then open <http://localhost:3000>. The image is built for `amd64` and `arm64` by the CI workflow on every push to
`main`. To build it yourself instead, replace `image:` with `build: .`.

| Variable                                 | Default | Purpose                                                                  |
| ---------------------------------------- | ------- | ------------------------------------------------------------------------ |
| `PORT`                                   | `3000`  | Port inside the container                                                |
| `DATA_DIR`                               | `/data` | Where `baby-plotter.db` lives                                            |
| `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD` | unset   | Set both to require a login. `/api/health` stays open for health checks. |

The container runs as the `node` user (uid 1000). With a named volume this just works. If you bind-mount a host folder
instead, make it writable for uid 1000 first: `chown 1000:1000 ./data`.

Back up by copying the volume, or download a JSON export from **Settings → Backup**.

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

|                            | Before the due date                          | From birth                 | Later                                               |
| -------------------------- | -------------------------------------------- | -------------------------- | --------------------------------------------------- |
| **WHO** weight, length     | Olsen 2010                                   | WHO 2006 standards to 5 y  | WHO 2007 reference (height to 19 y, weight to 10 y) |
| **WHO** head               | Olsen 2010                                   | WHO 2006 to 5 y            |                                                     |
| **Germany** weight, length | Voigt (as published with Kromeyer-Hauschild) | Kromeyer-Hauschild to 18 y |                                                     |
| **Germany** head           | Olsen 2010                                   | WHO 2006 to 4 months       | KiGGS (RKI) to 18 y                                 |

Percentiles come from the LMS method; WHO sources use WHO's restricted method beyond ±3 SD. The WHO set draws P3, P15,
P50, P85 and P97, and the German set P3, P10, P50, P90 and P97, matching what each source usually shows.

Percentiles are for orientation. Talk to your paediatrician about how your kids are growing.

## Develop

Needs Node 24 (it runs the TypeScript server directly and uses the built-in `node:sqlite`).

```bash
nvm use
npm install
npm run dev        # API on :3000, Vite on :5173 with a proxy to the API
npm test           # growth maths and API tests
npm run typecheck
```

| Path                                 | What lives there                                         |
| ------------------------------------ | -------------------------------------------------------- |
| `server/`                            | Hono API, SQLite schema and queries, Baby Buddy importer |
| `web/src/growth/`                    | Reference tables and the LMS / z-score maths             |
| `web/src/components/GrowthChart.tsx` | The SVG chart (d3 scales, React rendering)               |
| `shared/types.ts`                    | Types shared by server and client                        |
| `scripts/build_reference.py`         | Regenerates `reference-data.json` from the source tables |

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
