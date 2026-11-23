<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Headless CLI: `madep-cp interpreteer`, `madep-cp doorsnede` and `madep-cp stratigrafie`

madep-cp driven from outside (by civiel, the Belgian geotechnical platform), with the app's own
modules and without changing the browser app. Three commands plus a version query:

```bash
node bin/madep-cp.mjs --versie
node bin/madep-cp.mjs interpreteer S1.gef S2.xlsx --uit project.madep.json [--methode <id>] [--param <id>] [--naam <naam>]
node bin/madep-cp.mjs doorsnede project.madep.json --lijn "x1,y1;x2,y2[;…]" --max-dwars <m> \
     [--posities posities.json] [--cpts S1,S2] [--terrein profiel.json] --uit doorsnede.json
node bin/madep-cp.mjs stratigrafie project.madep.json --uit <map> [--posities posities.json] [--ingrepen ingrepen.json] \
     [--cpts S1,S2] [--naam <projectnaam>] [--datum <ISO>] [--opnieuw] [--pdf]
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

## `stratigrafie`

The app's multi-CPT stratigraphy (Correlatie phase) and its SCIA deliverables
(`src/lib/cpt-app/headless/stratigraphy.js`). The engine is the app's own store
(`createStratigraphyStore`) on the restored project, with the Stage 4 parameters of the
controller's `layerParamsFor` (`cptModelCtx` + `hsParams` + `khParams` per member CPT); the files
come from the app's own builders. On the `multi-3cpt` golden fixture the units CSV is byte-identical,
the SOILIN payload value-identical and the db4 SHA-256 identical to the app's exports
(`verify:stratigrafie` [1] against `stratigraphy/with-stage4-params.*`).

Written in `--uit` (created if needed; only after every check passed):

| File | Content |
|---|---|
| `eenheden.csv` | `buildUnitsCsv`: aggregate table per unit + presence matrix (m TAW per CPT) |
| `soilin.json` | `buildSoilinReportPayload`: units with E_def, ν, γ_dry, γ_sat, m; one borehole per CPT with every unit in fixed order, 0,01 m where absent |
| `soilin.html` | the `/report/soilin` report as one self-contained, printable file (logo and fonts inlined) |
| `EP_GeologicProfile.db4` | `buildGeologicProfilesPayload` + `wrapDb4Container` (zlib via `node:zlib`) — the SCIA geologic-profile library |
| `stratigrafie.json` | canonical JSON (form of `doorsnede`): tool, input hashes, settings, `basis`, CPTs with the source of surface level and groundwater, units with members (`cpt_id`, `laag` 1-based, depths), strength and SOILIN parameters, `boorprofielen` with `afwezig: ontbreekt / niet_bereikt` for every 0,01 m row, methods with their land, `aannames`, `waarschuwingen`, SHA-256 of every file above |
| `soilin.pdf` | only with `--pdf`: the HTML printed by a headless Chromium browser (`MADEP_CP_CHROMIUM` or Chrome/Chromium/Edge/Brave; throw-away profile). Not byte-reproducible (creation date); refused up front (`BROWSER_ONTBREEKT`) when no browser is found |

**Review gate.** Where the app silently leaves a CPT out, the command refuses (`GEGEVEN_ONTBREEKT`,
nothing written) with one reason per CPT: no surface level, no layer model, no position, or a
groundwater level that is madep-cp's default (`wtFromFile` false) — the groundwater feeds the
Stage 4 stresses and is the water depth of every SCIA profile. `--posities`
`{"<id>": {"x", "y", "maaiveld"?, "grondwater"?}}` (grondwater in m below surface level) supplies
what the engineer confirmed and must cover every chosen CPT. The app's 50 m fallback spacing is
never used. Fewer than two CPTs: `TE_WEINIG_SONDERINGEN`. `--cpts` chooses CPTs; the others are
listed in `uitgesloten`.

**Interpretation.** The snapshot's saved stratigraphy is used when its fingerprint still matches
(as in the app). When only the chainage changed (confirmed positions) it is carried over if it was
fresh in the app and the CPT set, the surface levels and the order along the section (or its
reverse) are the app's. Otherwise an automatic correlation is recomputed; a saved interpretation
with the engineer's edits is never dropped silently: `STRATIGRAFIE_VEROUDERD` with the reasons,
unless `--opnieuw` (then a warning says the edits are not in the result). `basis` is `snapshot` or
`automatisch`, `handmatig` whether edits are in it.

**Edits** (`--ingrepen`), the store's own operations replayed in order, ids as written in
`stratigrafie.json` (`U<n>`, stable over edits; letters follow the elevation order):

```json
{
  "instellingen": { "minMatch": 0.45, "karakteristiek": "wmean" },
  "stappen": [
    { "actie": "toewijzen", "cpt": "S2", "laag": 3, "eenheid": "U4" },
    { "actie": "toewijzen", "cpt": "S2", "laag": 4, "eenheid": "nieuw" },
    { "actie": "samenvoegen", "van": "U5", "in": "U3" },
    { "actie": "hernoemen", "eenheid": "U2", "naam": "Tertiaire klei" },
    { "actie": "m_soilin", "eenheid": "U1", "m": 0.2, "reden": "overgeconsolideerde korst" },
    { "actie": "code", "eenheid": "U4", "code": "C2" }
  ],
  "verlengingen": [
    { "tot_m": 6.2, "reden": "klei van de onderste laag tot de weigering van een diepere sondering" },
    { "cpt": "S3", "eenheid": "U5", "tot_mTAW": 98.5, "reden": "…" }
  ],
  "vervormingszone": [{ "tot_m": 8.0, "reden": "σz = m·σor onder de plaat, eigen berekening" }]
}
```

Instead of correlating, the units can be given (`"eenheden"`, top to bottom, the engineer's
correlation): `[{"naam": "Leem", "leden": [{"cpt": "S1", "laag": 1}, …]}, …]`. Every layer of every
chosen CPT belongs to exactly one unit; the order by mean elevation must be the given order
(`EENHEDEN_VOLGORDE` otherwise); `minMatch` is refused next to it; `basis` is `ingrepen`. Steps
(`hernoemen`, `m_soilin`, …) follow on these units. A unit of `eenheden` may carry its `code`.

`code` gives a unit the engineer's short label (1–8 ASCII letters, digits, `_`, `-`; `null` returns
to the letter). It replaces madep-cp's letter everywhere: the SCIA layer name in the db4 and the
SOILIN report, the CSV, `letter` in `stratigrafie.json`. Two units with the same name in SCIA:
`EENHEID_CODE`. The report lists every SCIA layer name with the unit's own name.

`verlengingen` continues the lowest unit of a profile below the layer model to a stated depth
(`tot_m` m below surface level, or `tot_mTAW`), with a mandatory `reden`; `cpt` chooses one profile,
without it the entry holds for every profile without its own entry; `eenheid` chooses a unit lower
in the SCIA order than the profile's lowest unit (default: that unit). The extended row is sized so
that the SCIA profile ends at the stated depth (rows above, 0,01 m placeholders included); the row is
`verlengd` in `boorprofielen`, the profile carries `verlenging {eenheid_id, letter, van_m, tot_m,
reden}`, the report a footnote and `aannames` a line. A depth not below the profile or a unit above
the lowest one: `VERLENGING_ONGELDIG`.

`vervormingszone` states per profile (same form, no `eenheid`) the depth of the deformation zone,
where σz still exceeds m·σor in the ČSN 73 1001 settlement s = Σ (σz,i − m_i·σor,i)/E_oed,i·h_i
(SCIA Engineer 25 help, Defining a new geologic profile); SCIA needs the profile down to where the
bearing pressure is still active (Soilin: Subsoil in the 3D model). madep-cp does not compute σz
(it knows no load): a profile ending above the stated depth gives `VERVORMINGSZONE_DIEPER`, a
profile without a stated depth `VERVORMINGSZONE_ONBEKEND`.

**Supplied CPTs.** A caller (civiel) can write the snapshot itself from its confirmed
interpretation: per CPT `method` and `paramMethod` = `"aangeleverd"`, `data` [{z, qc}], `layers`
[{top, bot, type, subtype, g, gs, phi, c, cu, avgQc?, avgRf?}] with `type` a madep-cp class and
`subtype` empty or a Tabel 3 row (`GEGEVEN_ONGELDIG` otherwise, also for gaps between layers). A
layer without `avgQc` gets the mean of its readings with qc > 0,02 MPa, as Stage 3. The method and
its land stay with the caller (warning `METHODE_AANGELEVERD`, not `METHODE_LAND`).

`m_soilin` sets the SOILIN coefficient m of one unit to a value of the ČSN 73 1001 table (0,1 – 0,5)
with its reason (required); `"m": null` returns to the derived value. The derived m (per unit,
`eenheden[].soilin.m` with `m_regel`): fine soil 0,1 when E_def < 4 MPa (E_def of the unit by
`karakteristiek`, unrounded), else 0,2; sand and gravel
without fines 0,2 below / 0,3 above the groundwater level; with fines 0,3; the smallest member value
for a mixed unit. It is NOT the Hardening Soil stress exponent, which stays in `eenheden[].m_HS`
(PLAXIS). The edit makes the stratigraphy manual (`handmatig: true`).

`minMatch` (0,2–0,8, the app's range) changes the correlation and follows the staleness rule above;
`karakteristiek` (`wmean` | `min`) the strength parameters and the SOILIN E_def (weighted mean or the
smallest member E_def; `eenheden[].soilin.E_def_afleiding`); ν, γ and the other stiffnesses stay
weighted means. E_def is tested against the 4 MPa limit of m unrounded and written to the N/m² (the
storage of the db4); the report shows it to 0,01 MPa. Unknown keys, steps, CPTs, layers
or units: `INGREPEN_ONGELDIG`.

**Warnings** (`waarschuwingen: [{code, tekst}]`, fixed codes for the caller: `METHODE_LAND`, `TABEL3_VERIFICATIE`,
`PARAMETERS_DEF`, `PARAMETERS_HANDMATIG`, `METHODEN_GEMENGD`, `METHODE_AANGELEVERD`, `SOILIN_STIJFHEID`, `SOILIN_M`, `EENHEID_NIET_BEREIKT`,
`EENHEID_GEMENGD`, `EENHEID_NIET_AANEENGESLOTEN`, `INGREPEN_VERVALLEN`, `VERVORMINGSZONE_DIEPER`, `VERVORMINGSZONE_ONBEKEND`) carried in every result: the classification and parameter methods with their land (as
`doorsnede`), the SOILIN stiffness route (E_def by the ČSN 73 1001 convention, α per
SB260-21-6.4.10, m = the ČSN 73 1001 coefficient of structural strength, both [CZ]), the
store's unit warnings, and every CPT that does not reach a unit (`niet_bereikt`: in the SCIA profile
at 0,01 m, but not measured, not absent).

`--datum` (ISO) is the report date; without it the date is empty and the files are byte-identical
for the same input.

## Verification

```bash
npm run verify:headless   # interpreteer = import / classification / layers goldens (5 methods), review gate,
                          # snapshot round trip and determinism, CLI, controller newCptState equality
npm run verify:site       # projection by hand, engine unchanged, constructed 4-CPT site, terrain, manual
                          # stratigraphy, determinism and file form
npm run verify:stratigrafie   # parity with the app's exports, edits = store operations, carry-over and
                              # staleness, db4 parsed back, CLI exit codes, determinism, --pdf refusal
npm run golden:check -- --filter stratigrafie-cli   # every file and every refusal locked
```

The constructed site lives in `scripts/fixtures/site/` (`build.mjs --write` regenerates it).
