"""Build web/src/growth/reference-data.json from the published LMS tables.

Sources (download into separate folders, pass the folders as arguments):
  --who      WHO Child Growth Standards 2006 (weianthro/lenanthro/hcanthro.txt)
             https://github.com/WorldHealthOrganization/anthro/tree/master/data-raw/growthstandards
  --who2007  WHO Reference 2007 (wfawho2007/hfawho2007.txt)
             https://github.com/WorldHealthOrganization/anthroplus/tree/master/data-raw/growthstandards
  --childsds kro.ref.rda, kiggs.ref.rda, preterm.ref.rda
             https://github.com/mvogel78/childsds/tree/master/data

Run:  uv run --python 3.12 --with rdata --with pandas python -I scripts/build_reference.py \
        --who DIR --who2007 DIR --childsds DIR --out web/src/growth/reference-data.json
"""
import argparse
import csv
import json
import os
import warnings

DAYS_PER_MONTH = 30.4375
DAYS_PER_YEAR = 365.25
SEXES = {"1": "male", "2": "female"}


def table(rows):
    rows = sorted(rows)
    return {
        "age": [round(a, 2) for a, *_ in rows],
        "l": [round(l, 5) for _, l, _, _ in rows],
        "m": [round(m, 4) for _, _, m, _ in rows],
        "s": [round(s, 5) for _, _, _, s in rows],
    }


def read_who_txt(path, age_factor, keep=lambda age: True):
    out = {"male": [], "female": []}
    with open(path, newline="") as fh:
        for r in csv.DictReader(fh, delimiter="\t"):
            age = float(r["age"])
            if not keep(age):
                continue
            out[SEXES[r["sex"]]].append((age * age_factor, float(r["l"]), float(r["m"]), float(r["s"])))
    return {sex: table(rows) for sex, rows in out.items()}


def who2006_keep(age_days):
    # Daily rows for the first 13 weeks, weekly after that; LMS is smooth, so
    # linear interpolation between weekly rows is far below measurement error.
    # Days 728-735 stay daily so the step from lying length to standing height
    # at 24 months (731 days) is not smeared across a week.
    return age_days <= 91 or 728 <= age_days <= 735 or age_days % 7 == 0 or age_days == 1826


def read_childsds(path, item, age_to_days, age_filter):
    import rdata

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        ref = list(rdata.read_rda(path, default_encoding="utf8").values())[0]
    out = {}
    for sex in ("male", "female"):
        df = ref.refs[item].params[sex]
        rows = [
            (age_to_days(float(a)), float(nu), float(mu), float(sigma))
            for a, nu, mu, sigma in zip(df["age"], df["nu"], df["mu"], df["sigma"])
            if age_filter(float(a))
        ]
        out[sex] = table(rows)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--who", required=True)
    ap.add_argument("--who2007", required=True)
    ap.add_argument("--childsds", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    # Gestational tables are by completed week: "33 weeks" covers 33+0 to 33+6,
    # so each row sits mid-week, 3.5 days after the week starts.
    MID_WEEK = 3.5
    years = lambda y: y * DAYS_PER_YEAR
    years_or_gestation = lambda y: y * DAYS_PER_YEAR + (MID_WEEK if y < 0 else 0)
    gest_weeks = lambda w: (w - 40) * 7 + MID_WEEK  # gestational week -> days relative to term
    rda = lambda name: os.path.join(a.childsds, f"{name}.ref.rda")

    data = {
        "who2006.weight": read_who_txt(os.path.join(a.who, "weianthro.txt"), 1, who2006_keep),
        "who2006.length": read_who_txt(os.path.join(a.who, "lenanthro.txt"), 1, who2006_keep),
        "who2006.head": read_who_txt(os.path.join(a.who, "hcanthro.txt"), 1, who2006_keep),
        "who2007.weight": read_who_txt(os.path.join(a.who2007, "wfawho2007.txt"), DAYS_PER_MONTH),
        "who2007.length": read_who_txt(os.path.join(a.who2007, "hfawho2007.txt"), DAYS_PER_MONTH),
        # Kromeyer-Hauschild carries Voigt's birth-size-by-gestational-age data
        # (Voigt et al. 1996, births from 1992) at negative ages, so one table
        # spans 23 weeks of gestation to 18 years.
        "kh.weight": read_childsds(rda("kro"), "weight", years_or_gestation, lambda y: y <= 18),
        "kh.length": read_childsds(rda("kro"), "height", years_or_gestation, lambda y: y <= 18),
        "kiggs.head": read_childsds(rda("kiggs"), "hc", years, lambda y: y <= 18),
        "olsen.weight": read_childsds(rda("preterm"), "weight", gest_weeks, lambda w: w <= 40),
        "olsen.length": read_childsds(rda("preterm"), "length", gest_weeks, lambda w: w <= 40),
        "olsen.head": read_childsds(rda("preterm"), "hc", gest_weeks, lambda w: w <= 40),
    }
    with open(a.out, "w") as fh:
        json.dump(data, fh, separators=(",", ":"))
    for k, v in data.items():
        m = v["male"]
        print(f"{k:16} rows={len(m['age']):4} days {m['age'][0]:8.1f} .. {m['age'][-1]:8.1f}")


if __name__ == "__main__":
    main()
