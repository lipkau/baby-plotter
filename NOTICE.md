# Baby Plotter

Copyright 2026 Oliver Lipkau and contributors. Baby Plotter’s original code is distributed under
the GNU General Public License, version 3 only (GPL-3.0-only), without warranty. See LICENSE.

Source and build instructions are available at [lipkau/baby-plotter](https://github.com/lipkau/baby-plotter).
For the matching source, select the image's release tag or the commit in its
`org.opencontainers.image.revision` label.

## Growth references

The reference tables retain their upstream terms. Baby Plotter uses data from these R packages.

- World Health Organization, [anthro](https://github.com/WorldHealthOrganization/anthro/blob/master/DESCRIPTION)
  (GPL-3), WHO Child Growth Standards 2006.
- World Health Organization, [anthroplus](https://github.com/WorldHealthOrganization/anthroplus/blob/master/DESCRIPTION)
  (GPL-3 or later), WHO Growth Reference 2007.
- Mandy Vogel, [childsds](https://github.com/mvogel78/childsds/blob/master/DESCRIPTION)
  (GPL-3), Kromeyer-Hauschild, Voigt, KiGGS and Olsen references.

On 11 November 2026, Baby Plotter generated `web/src/growth/reference-data.json` from selected rows of
the source tables. The conversion normalizes ages to days, places gestational weeks at their midpoints,
rounds the LMS parameters and writes JSON. See `scripts/build_reference.py` and the reference data section
of CONTRIBUTING.md for the inputs and transformation.
