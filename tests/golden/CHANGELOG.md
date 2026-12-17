# Golden changelog

Every intentional golden update: date, commit, suite — reason — affected cases. CI requires an entry
here whenever `tests/golden/**` changes in a pull request.

## 2026-12-17 — stiffness ratios per class aligned with Belgian practice

Intentional behaviour change of the Stage 4 stiffness standard (`worklog/09-hs-stiffness-belgian-practice.md`):
Eur,ref = k·E50,ref with k per stiffness class (3 granular, 4 classes 3–5, 5 classes 6–8) instead of 3 for every class;
r = 2.0 for soft clay, peat and the option plastic (was 1.5); m = 0.9 for peat (was 1.0); the option plastic (MH/CH)
sets class 6 (m 0.8, r 2.0, k 5) and now acts on every klei / leem layer whatever the α source; method B keeps
E50 = Eoed, Eur = 3·E50. New hsParams keys `k`, `kDefault`, `stiffClassSource`; the layer card gains the k row; the CSV
gains the last column `k_Eur_E50`; the Stage 7 payload gains `hs.k`; the stiffness-method labels state k.
Node tier, `golden:check --update` (full run), 274 cases: `model` (153: k keys, Eur_ref / Eur_i of every cohesive
layer, E50 and r of soft-clay layers, `options.plastic` now true for klei / leem layers under α method A or an engineer
α, the `#ma` text with the k row), `tuning` (36), `exports` (16: CSV k column and values, PLAXIS HS `E50Ref` / `EURRef`),
`report` (7: `hs.k`, Eur values, the stiffness-method label, the Stage 6 annex digests that carry the working layers),
`project-io` (3: the restored projects' Stage 4 DOM with the k row; values unchanged, method B), `bishop` (13: the
mirrored E50_ref / Eur_ref and the slice digests that carry them; every critical F unchanged), `stage6-bearing` (25)
and `stage6-beam` (20) (working-layer E50_ref / Eur_ref and the `ksInfo.profile` digests that carry them; with the
old ratios patched back in, every digest of `stage6-beam`, `stage6-bearing`, `bishop` and `seepage` reproduces the
previous golden), `seepage` (1: `cpt.layered.mesh` cell digest). Not updated: the five `stratigraphy/*.db4` cases,
which fail identically on the v0.6.0 tip (Node 26 deflate bytes and the SOILIN m of 2026-12-08).

Browser tier, `GOLDEN_MODE=update`, 76 files (no PNG; the `03-layers` / `04-layers-edited` DOMs of `demo-journey`
and `gef-import-journey` left as they were, they fail identically on the tip): `demo-journey` (27),
`gef-import-journey` (27), `seep-slope-journey` (13), `save-load-journey` (7), `multi-cpt-journey` (2): states with
the new hsParams keys and values, the Stage 4 DOMs with the k row and the option plastic under α method A, the layer
CSV, the Stage 7 report, the units CSV, the Stage 6 materials and the digests that carry them. With the old ratios
patched back in and the previous goldens, only the 18 DOM / CSV / payload files of the new row, column, label and
option differ (4 of them the pre-existing ones); no digest or byte count.

## 2026-12-08 — SOILIN m is the structural strength coefficient, 0.2

SOILIN's `m` is the structural strength coefficient of ČSN 73 1001 ("Dimensionless value in the formula for settlement
according to CSN 73 1001 … For other codes (other than CSN) this coefficient is equal to 0.2", SCIA Engineer 25.0
Topic Training Foundations, p. 29; settlement where σz > m·σor, "for EC & DIN it is fixed at 0,2", p. 41). The SOILIN
report and the SCIA db4 now write m = 0.2 for every unit instead of the Hardening Soil stress exponent (0.5 / 0.65 /
0.70 / 1.0, or null → 0 for a unit without Stage 4 parameters). Node tier: `stratigraphy` 10 (`*.soilin`
`payload.units[].m` and the `*.db4-payload` texts, the decoded `m` of every layer). Browser tier: `multi-cpt-journey`
`05-soilin.payload.json` / `05-soilin.dom.txt` (m column, footnote) and `06-export-db4.json` (the browser-deflated
container: bytes, head, sha256), which passed on this machine before. Not regenerated: the five Node
`stratigraphy/*.db4` containers (`2cpt`, `2cpt.manual`, `3cpt`, `3cpt.manual`, `with-stage4-params`), whose deflate bytes
already differ under Node 26; their decoded payloads are the updated `*.db4-payload` goldens.

## 2026-12-08 — stiffness-standard review fixes (on 99c218b … f42b25c)

Node tier, `golden:check --update` (full run), 331 cases; the five `stratigraphy/*.db4` cases again left as they were
(Node 26 deflate bytes).
- Free water above the surface in the Stage 2 stress (99c218b): `classification` (11) and `layers` (6) of the
  `wt-above-surface` fixture only — σv now starts at γw·|wt|, so Qt, Ic and some reading types change, and with them
  the detected layers; every other fixture is unchanged. The Stage 6 stress functions take the same term; no Stage 6
  golden has the water table above the surface.
- Separate Soilin ν override (0c358ca): `layers` (7 `*.edited`: the subtype pick now clears `ovr.nuSoilin`
  instead of `ovr.nu`), `model` (9 `dom-ma` texts: the Soilin ν becomes an input), `project-io` (15: the restored
  projects carry `stiffnessStandard: 1`; their DOMs show the Soilin ν input), `exports` (9: `saveProject` carries
  `stiffnessStandard`), `report` (2 of the 7: `overrides.nuSoilin`).
- Stage 6 materials follow Stage 4 (a6beb0c): `bishop` (21: every material carries `stage4`, the Emc / ν / OCR last
  taken from Stage 4; slice digests carry the material copies; every critical F unchanged), `seepage` (1: the
  `cpt.layered.mesh` cell digest, cells carry the materials), working layers gain `ocr`: `stage6-bearing` (35),
  `stage6-beam` (28: `ksInfo.profile` layer copies), `report` (7: `stage6.layers[].ocr` and the annex digests).
- Unit PLAXIS export (1020044): `stratigraphy` (2: `with-stage4-params.derived` unit `drainage` / `ocExport`;
  `.plaxis` header notes for two units whose layers differ in drainage type — the commands themselves unchanged).
  hsParams exposes `ocExport`: `model` (144), `tuning` (36).

Browser tier, 106 files from a check run (no PNG; `03-layers` / `04-layers-edited` DOMs still failing as on the
v0.6.0 tip): `stiffnessStandard` in every state, `ovr.nuSoilin` for the subtype edit, `stage4` on the Stage 6
materials, the Stage 4 DOM with the Soilin ν input, the SOILIN report footnote, the unit PLAXIS header notes.

## 2026-12-08 — Hardening Soil stiffness standard (Stage 4, on a823a09 / 7c374c2)

Intentional behaviour change of the Stage 4 stiffness chain (`worklog/08-hs-stiffness-standard.md`): σ′v0 from the
weights of every overlying layer (free water above the surface adds γw·|wt|); SB 260 v3.0 tabel 31-6-5 with the
smaller α of CL and ML for clay and loam, α = 3 from 5 MPa and the smaller of transition and base-soil value for
unconfirmed transition soil, α unrounded (shown to 3 decimals); m and r = E50,ref/Eoed,ref per stiffness class,
E50,ref = r·Eoed,ref the new default (`stiffMethod` 'std'; method B kept); K0nc unrounded; Mohr-Coulomb E from Tabel 13
with ν = 0.3 (Soilin keeps its per-subtype ν as `nuSoilin`); new hsParams keys (r, E50_i, Eur_i, notes, band, options,
drainage, …). Node tier, `golden:check --update` (a full run, so the cross-suite DOM state of the `project-io`
controller DOMs is the recorded one), 541 cases: `model` (153), `tuning` (63; `wt-above-surface.preview-slider` is
produced again because the ponded-water term gives the top layer a stress gradient), `chart-configs` (118: tuning
regression/depth charts, Stage 6 settlement / dewatering / pile / beam charts), `exports` (34: CSV and PLAXIS text, the
saved `stiffMethod`, an empty ν′/Undrained A alert list), `stage6-bearing` (35), `stage6-beam` (34), `stage6-dewatering`
(23), `stage6-pile` (22), `stage6-settlement` (17) (Eoed,ref and m of the working layers), `bishop` (21: the mirrored
E50_ref / Eur_ref / Emc / ν / K0nc and the slice digests that carry them; every critical F unchanged), `report` (7),
`project-io` (4), `seepage` (1: `cpt.layered.mesh` cell digest, the cells carry the region materials; nodes, elements,
heads unchanged), `stratigraphy` (9: unit parameters, the new `nu_Soilin` units-CSV column, SOILIN Edef and m, unit
PLAXIS export). Not updated: the five `stratigraphy/*.db4` cases, which already differ in their deflated container
bytes under Node 26 (see the previous entry); `with-stage4-params.db4` also carries the intended SOILIN Edef/m change,
visible in the updated `with-stage4-params.db4-payload` and `.soilin` goldens, and has to be re-recorded on the
reference Node version. Browser tier, the 138 failing files of a check run taken from its `.actual` (no PNG): every
journey's `*.state.json` (the active CPT's `stiffMethod` 'std', the HS mirror of the Bishop / deformation materials,
the Stage 6 caches), the Stage 4–7 DOMs, `11-exportcsv.csv` / `11-exportplaxiscommands.txt` / `11-saveproject.json` /
`11-dialogs.json` (the ν′ alert no longer fires), `12-report.*`, the multi-CPT SOILIN unit payload, and in
`seep-slope-journey` the deformation screen (max settlement 22.3 → 28.4 mm: the Mohr-Coulomb E of Tabel 13 and ν 0.3
feed the elastic part; critical F unchanged at 1.666). The `05-model-alphaA-stiffA` step now shows the standard (a
saved or scripted `'A'` reads as the standard). Still failing and not part of this change, identical to the v0.6.0
tip: `03-layers.dom.txt` / `04-layers-edited.dom.txt` of `demo-journey` and `gef-import-journey`.

## 2026-12-04 — slice base from the material at the base, crossings protected (IA-04, on 905b7e5)

Intentional behaviour change of the slope-stability slicing (`worklog/07-layered-slice-base.md`): the base material
is read at the base midpoint itself instead of 0.05 m above it, layer and phreatic crossings of the active arc are
protected cuts, a base on a boundary takes the weaker side. Node tier, 17 cases of `bishop` rewritten with
`golden:update -- --filter bishop`: every layered fixture (`benchmark_spencer`, `layered_phreatic`, `retaining_wall`,
`steep_exit`, `surcharge_spencer`, each `.search` and `.legacy-bands`) and seven `cpt.*.search`. Critical F:
`cpt.qc-only` 2.7281 → 2.6895 (two slices whose base lies in the weak layer below a boundary took the stronger layer
above), `layered_phreatic` 1.5600 → 1.5541, `cpt.layered` / `cpt.wt-at-surface` 2.2075 → 2.2044, `steep_exit`
1.4177 → 1.4209, `benchmark_spencer` 1.5361 → 1.5377, `cpt.demo-anonymous` 2.1383 → 2.1387, the others equal to
four decimals (`retaining_wall`: every circle stable by the wall alone). The rejection reason "cannot identify base
material" is gone in every case (the probe 0.05 m above a shallow end slice lay above the ground): those circles are
now evaluated. Browser tier, the bishop-driven files only (taken from a check run's `.actual`): `demo-journey` and
`gef-import-journey` `07-bishop-stability.{state.json,dom.txt}`, `11-saveproject.json`,
`12-report.{payload.json,dom.txt}`, `13-final.state.json` (critical F 1.896 → 1.920 and 1.811 → 1.812;
in the demo the old critical circle ends in two toe slices whose base lies 0–2 cm below a boundary in the
stronger layer, which v0.6.0 gave the layer above); `seep-slope-journey` `08-stability.{state.json,dom.txt}`
(1.674 → 1.666) and the results digest of `09-seepage-bcs` / `10-seepage`. No PNG updated (the canvas is masked).
The seep-slope journey waits a frame after the BC setters (a lost click left one BC; see that commit). Still
failing and not part of this change: `03-layers.dom.txt` / `04-layers-edited.dom.txt` of `demo-journey` and
`gef-import-journey` carry the Tabel 3 label that 905b7e5 changed without a golden update.
Unrelated and not updated: the five `stratigraphy/*.db4` cases differ in their deflated container bytes
under Node 26.13 (`.nvmrc` 22.12); their payloads are equal and no file of this change is involved.

## 2026-10-14 — bearing depth-factor toggle, strict Annex D default (v0.6.0)

`stage6.bearing.depthFactors` added (`'none'` default = EN 1997-1:2004 Annex D, every d = 1; `'hansen'` = the
previous Brinch Hansen / Vesić embedment factors, now opt-in). Review: `worklog/06-bearing-eurocode-annex-d-review.md`.
Node tier, 95 cases rewritten with `golden:update`: `stage6-bearing` (56: every analysis / at-depth / config / dom —
d_q, d_c, d_cu → 1, lower q_ult / q_d, new `depthMode` / `depthModeLabel` keys, the new "Depth factors" select,
shape-factor label "Brinch Hansen / Annex D" → "EN 1997-1 Annex D"), `stage6-shared` (4: the new default key),
`project-io` (12: snapshot carries the key; byte counts), `exports` (9: saveProject snapshot), `report` (7: bearing
annex digests), `chart-configs` (7: bearing chart axis max follows the lower resistance). Browser tier (`GOLDEN_MODE=update`): every `*.state.json` / `*-saveproject.json` / report payload of the five journeys
(the new `bearing.depthFactors` key), the bearing and report DOMs of `demo-journey` / `gef-import-journey`, and only the
`07-bearing.png` / `12-report.png` screenshots of those two journeys; the other screenshots differed by local Chromium
rendering alone (soft signal) and were restored. Check mode green twice.

## 2026-08-29 — baseline

- Baseline characterization of branch `v0.6.0` at HEAD `462fc50` (unmodified app source). 1 619 Node-tier
  cases over 15 suites recorded with `npm run golden:record`; `npm run golden:check` green twice.
- Fixtures generated with seed 20260829 (`fixtures/manifest.json`); Chart.js 4.4.1 vendored; WASM pinned.
- Browser tier (Tier C) baseline: `browser/demo-journey` (63 steps) and `browser/gef-import-journey`
  (64 steps) recorded with `GOLDEN_MODE=record`, check green twice (macOS Chromium; PNGs are a soft
  signal off-CI). `normalize.mjs` gained the `<n> ms` substring mask; `tolerances.json#browser` gained
  `maxDiffPixelRatio: 0.02` (screenshots only — numeric tolerances unchanged).

## 2026-08-29 — PR 17 solver suites and remaining journeys (v0.6.0, on 07f0645)

New Node-tier suites recorded (no existing golden changed): `stratigraphy` (67), `report-svg` (48),
`chart-configs` (203), `bishop` (71), `seepage` (41), `deformation` (37) — 467 cases, tolerance class
`iterative` for the three solvers. New browser journeys recorded: `seep-slope-journey`,
`multi-cpt-journey`, `save-load-journey`. Fixtures: `models/seepage-*.json`, `models/deformation-*.json`
added (lifted from the verify scripts by `make-fixtures.mjs` via `scripts/golden/lib/solver-models.mjs`);
`projects/single-layered.madep.json` and `projects/multi-3cpt.madep.json` regenerated — they now carry the
drivability defaults (`drivability.push`, `vibrator.sheet.massSource`) that a9b5d7f added after the fixtures
were first written; `golden:check` is unchanged by this (1 619 / 1 619 before recording the new suites) because
`applyProjectSnapshot` + `ensureStage6State` merged the same defaults. `manifest.json` updated accordingly.

Normaliser (`scripts/golden/lib/normalize.mjs`, no Node golden changed): `<n> s` substring mask (the seepage
completion message embeds `stage6SecondsLabelFromMs`; units such as `0.5 s/m` are left alone), entity ids inside
longer strings (`seepage.geometryHash` carries the drain ids) and as object keys (`mesh.drainNodeIdsByDrain` →
`<id:n>`), `wall-material-wall_*` ids. Browser tier (`scripts/golden/lib/journey.mjs`): `DIGEST_ALWAYS` — the
Bishop model's embedded seepage / deformation state, `deformation.result.elementResults` / `.mesh`, per-cell mesh
geometry and the contour derivatives are stored as digests at every step (the seep-slope journey was 56 MB,
now 5 MB); the same text masks as the normaliser.

`browser/demo-journey` and `browser/gef-import-journey` updated with `GOLDEN_MODE=update`: 34 `state.json` per
journey gained the drivability defaults of a9b5d7f (the browser baseline had not been re-recorded then),
`cache.bishopModel.seepage/deformation` became digests (above), and the PNGs were re-recorded after the Phase 2a
restyle (f30d251) — soft signal only. No DOM text changed.

## 2026-08-29 — a9b5d7f drivability features (v0.6.0)
Suites `retaining` (59), `exports` (9), `project-io` (12), `stage6-shared` (4): intentional behaviour change —
new state defaults `drivability.push {force_kN, includeWeight}` and `drivability.vibrator.sheet.massSource`
(static push-in method; data-sheet essentials), new `sensitivity` key on vibratory results with a candidate,
drivability result card title "Achievable depth — …" and carrier-check rows in the DOM text. No numeric
result changed. Commits 1c2bdab, 2cc597b, 4367bea merged with integration-r in a9b5d7f.

## 2026-08-29 — browser journeys after the drivability features
`gef-import-journey` / `demo-journey` state snapshots: the same two new state keys as the Node update above
(`drivability.push`, `drivability.vibrator.sheet.massSource`) on every step that carries the retaining state.
No DOM text or numeric change.

## 2026-08-30 — chart-configs after the Stage 6 restyle (PR 13, db27c9c)
28 pile chart configs: series colours now come from the `--viz-*` tokens through `theme.ts` (teal / ink /
ochre / brick / slate / moss) instead of the legacy literal rgba values. Data unchanged. `vizTheme()` falls
back to the light-theme literals when no DOM is present, so the Node goldens carry the real palette.
