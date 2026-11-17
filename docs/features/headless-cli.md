<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Headless CLI: `madep-cp interpreteer` and `madep-cp doorsnede`

madep-cp driven from outside (by civiel, the Belgian geotechnical platform), with the app's own
modules and without changing the browser app. Two commands plus a version query:

```bash
node bin/madep-cp.mjs --versie
node bin/madep-cp.mjs interpreteer S1.gef S2.xlsx --uit project.madep.json [--methode <id>] [--param <id>] [--naam <naam>]
node bin/madep-cp.mjs doorsnede project.madep.json --lijn "x1,y1;x2,y2[;…]" --max-dwars <m> \
     [--posities posities.json] [--cpts S1,S2] [--terrein profiel.json] --uit doorsnede.json
```

stdout carries one JSON object (`{"ok": true, …}` or `{"ok": false, "fout": {code, tekst, redenen}}`),
stderr the human report. Exit code 0 = done, 1 = refused (nothing written), 2 = wrong usage.
Node with TypeScript type stripping is required (≥ 22.18 / 23.6): the Stage 6 state schema that a
fresh CPT state contains reaches `src/lib/styles/theme.ts`.

## `--versie`

`{"naam": "madep-cp", "versie": "<package.json>", "commit": "<git HEAD>[+niet-gecommit]"}`. A
working tree with any change is marked `+niet-gecommit`; without git the commit is `onbekend`.

## `interpreteer`

Per file the app's "open and click through to the layer table", module by module
(`src/lib/cpt-app/headless/interpret.js`): fresh CPT state (`headless/cpt-state.js`, proven equal
to the controller's `newCptState()`), the app's parser, `applyParsedCpt`, the id = file name,
`classifyCpt`, `detectLayers` with the CPT's settings, stage rail at Stage 3, `buildProjectSnapshot`
serialised like the app's save (`savedAt` empty → same input, same bytes).

**Import review.** The app shows every file in a review dialog. Headless, a file is accepted only
when that dialog would need no human judgement (`headless/review-gate.js`); otherwise the whole run
is refused with the reasons (`NAZICHT_NODIG`) and the file can be opened in the app. Refused: no
depth/qc column, a unit the parser would *guess* from magnitudes (qc/fs without MPa/kPa/Pa, depth
without m, Rf without %), a GEF u2 column not in MPa (the parser takes u2 as written and
classification adds it to qc in MPa), a `#COLUMNVOID` value the parser would keep as a reading, a
channel found in several columns or two channels in one column, a CSV whose cell count varies per
line (separator not reliable). Of the golden fixtures, `layered.csv` (no units in the header) and
`layered-comma.csv` (the known separator misdetection) are refused; all others are accepted.

**stderr**, one line per CPT: readings, end depth, surface level with its source (or "maaiveld
ontbreekt"), groundwater with its source (or "ontbreekt in het bestand", with the 1,50 m that
madep-cp fills in after an import), layer count, and the methods with their country label.

**Coordinates.** The GEF parser ignores `#XYID` and takes the `#ZID` value as m TAW whatever its
height code; neither is changed. `headless/gef-xyid.js` reads both codes and reports them on stderr:
only `#XYID` 32000 (Lambert 72) and `#ZID` 32001 (m TAW) are certain, as stated by DOV in
"Toelichting DOV-GEF formaat" (https://confluence.omgeving.vlaanderen.be/confluence/x/5PQlC,
consulted 2026-11-17); every other code is `onbekend`. `#XYID` coordinates never enter the snapshot.

## `doorsnede`

The stratigraphy engine (`buildProfiles`, `correlateProfiles`, `deriveUnitProperties`,
`buildSectionPolygons`) along a given polyline (`src/lib/cpt-app/site/`).

- **Positions.** `--posities` `{"<id>": {"x": …, "y": …, "maaiveld": …}}` replaces x, y and the
  surface level and must cover every chosen CPT (no mix with snapshot positions). Without it, every
  chosen CPT needs x/y in the snapshot; otherwise refused (`GEGEVEN_ONTBREEKT`). The app's 50 m
  fallback spacing is never used, and no coordinate system is assumed: line and positions must be in
  the same plane coordinates.
- **Projection** (`site/polyline.js`): nearest point on the polyline; `afstand_langs_m` from the
  first point, `dwarsafstand_m` positive left of the line looking along it. Beyond the ends a CPT
  projects on the end point (warning; the offset is then the distance to that point). Offset above
  `--max-dwars` (inclusive maximum, always input): excluded with the reason. Two CPTs closer than
  0,01 m along the line: refused with both names.
- **Engine.** `buildProfiles(project, {chainage, include})` — an optional parameter; without it the
  output is the historical one byte for byte (`verify:site` [2], stratigraphy goldens). Settings
  (`minMatch`, `characteristic`) come from the snapshot's stratigraphy or the store defaults.
- **Manual stratigraphy.** A snapshot stratigraphy with the engineer's edits (`result.manual`) is
  used when it is fresh in the app (`store.js` fingerprint), the chosen CPTs belong to it, their
  surface level is unchanged and their order along the line is the app's (or reversed). Otherwise
  the correlation is recomputed and a warning says the edits are not in this section.
- **Terrain** (`site/terrain.js`): `--terrein [[afstand_m, z_mTAW], …]` along the same line, covering
  the section (no extrapolation). Each lobe is cut at the terrain and, where the model top lies below
  the terrain, the topmost unit present is extended up to it (extra polygons of that unit); at each
  CPT the terrain is replaced by the CPT's surface level, with a warning when the two differ by more
  than 0,25 m (`TERRAIN_WARNING_THRESHOLD_M`, a reporting threshold, not a code value). Exact
  piecewise-linear geometry. Both are assumptions and are written in `aannames`.
- **Methods.** `methoden` lists the classification and parameter methods of the chosen CPTs with
  their country (`headless/methods.js`): Robertson 1990/2016 `INT`, NEN 6740 and CUR `NL`, the Tabel 3
  route (`sb260`) `BE` with `bron` (Buildwise 2022, Tabel 3, from NBN EN 1997-1 ANB:2022), `editie`
  and `verificatie: "lopend"` (cell-by-cell check of the catalogue in progress), the DEF table
  `onbekend`. Every non-Belgian method and the running verification produce a warning; layers on the
  Tabel 3 route whose values are not their catalogue row (DEF fallback, manual override) are named.

Output (binding format of civiel WP-02 §3): keys sorted at every level, numbers rounded to 3
decimals, one-space indentation, LF and a trailing newline; `snapshot_sha256` is the SHA-256 of the
snapshot file bytes.

## Verification

```bash
npm run verify:headless   # interpreteer = import / classification / layers goldens (5 methods), review gate,
                          # snapshot round trip and determinism, CLI, controller newCptState equality
npm run verify:site       # projection by hand, engine unchanged, constructed 4-CPT site, terrain, manual
                          # stratigraphy, determinism and file form
```

The constructed site lives in `scripts/fixtures/site/` (`build.mjs --write` regenerates it).
