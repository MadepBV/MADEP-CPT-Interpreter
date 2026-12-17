# Hardening Soil stiffness from the CPT: ratios per class aligned with Belgian practice (Stage 4)

Date: 2026-12-17. Branch `hs-belgian-practice`, based on `v0.6.0` (39da82c). Aligns the per-class stiffness ratios
of the standard of worklog 08 with the published Belgian practice (MADEP house standard of 2026-12-17); the
expected values come from an independent reference calculation of that standard. The rest of the chain is
unchanged: σ′v0 layering, α of SB 260 with the CPT-only and transition rules, the Eoed,ref conversion, rounding,
Tabel 13 for Mohr-Coulomb, the OC branch and K0.

## 1. Chain change

| Class | Rows; CPT type | m | r = E50,ref/Eoed,ref | k = Eur,ref/E50,ref | Eur,ref/Eoed,ref | Source |
|---|---|---|---|---|---|---|
| 1–2 | zand, grind, grind (kh), zand (lh); Sand, Gravel, Silty sand | 0.50 | 1.0 | 3 | 3 | BGGG TA20 (2018) p. 92 "Sand"; BGGG TA02 (2011) p. 83 |
| 3 | leem, leem (zh); Sandy clay | 0.65 | 1.5 | 4 | 6 | TA20 p. 92 "Silts of low plasticity" |
| 4–5 | klei (zh); klei matig vast, vrij vast, vast; Clay | 0.70 | 1.5 | 4 | 6 | TA20 p. 92 "Clay of low plasticity" |
| 6 | klei or leem with the option plastic (MH/CH) | 0.80 | 2.0 | 5 | 10 | TA20 p. 92 "Highly plastic silts and clays"; TA02 p. 83 |
| 7 | klei weinig vast; Soft clay | 1.0 | 2.0 | 5 | 10 | BGGG TA16 (2015) p. 75 "Slappe grondsoorten (OCR = 1): 1/2/8 tot 1/2/16", klei m = 1; TA02 p. 83 |
| 8 | veen; Peat / organic | 0.90 | 2.0 | 5 | 10 | TA20 p. 92 "Peat and organic clay" |

Against v0.6.0: Eur,ref = 3·E50,ref for every class becomes k·E50,ref with k per class; r = 2.0 for soft clay, peat
and the option plastic (was 1.5); m = 0.9 for peat (was 1.0); the option plastic (MH/CH), which changed only α, now
also sets class 6. Eur,ref = k·E50,ref is taken from the rounded E50,ref and rounded to 1 kPa half up (order
Eoed,i, Eoed,ref, E50,ref, Eur,ref as before). Method B stays as it was: E50,ref = Eoed,ref, Eur,ref = 3·E50,ref.

The option plastic acts on every klei and leem layer (and on Clay, Soft clay and Sandy clay without a Tabel 3
subtype), whatever the α source: it sets class 6, and with SB 260 α also the row MH/CH. Before, it
was shown only with SB 260 α and no engineer α, because it acted only on α; with α method A or an engineer α it is
now shown too, since it sets the class. It does not act on klei (zh), leem (zh) or veen.

The docs state where the choice is discussed that a softer set is not automatically conservative: it raises the
predicted displacements, but it can lower or raise wall moments and support forces.

## 2. Code

`model-params/hs-stiffness.js`: `CLASS_PARAMS` carries m, r, k and the source per class; `stiffnessClass(type,
subtype, plastic)` returns class 6 for classes 3, 4, 5 and 7 with plastic; `hsChain` takes `k`; the constant
`HS_EUR_E50` becomes `HS_EUR_E50_METHOD_B`. `hs-params.js`: `layerOptionsInEffect(l, ctx)` derives the family
itself; `layerStiffnessClass(l, ctx)` is the one place that decides the class of a layer (used by `hsParams` and
`tuning/fit.js`); `k`, `kDefault`, `stiffClassSource` are new keys; k is overridable per layer as r
(`l.ovr.k`, `l.k_ovr`; `editK`, reset through `resetLayerOvr`), with one row `k = E_ur,ref / E_50,ref` under the r row
of the layer card. The E50,ref and Eur,ref source tags of the card name the class source. CSV: last column
`k_Eur_E50`; Stage 7 payload `hs.k` and a column E_ur,ref/E_50,ref; stiffness-method labels and the Stage 4 tooltip
state k. The peat note no longer cites the PLAXIS rejection of the set with m = 1.0, which was established for that
set only. `docs/logic.md` §4, the theory, full-specification and reference docs pages and the docs references
carry the table and the three BGGG sources.

`npm run verify:hs` checks V1–V13 and the class-6 examples V2p, V12p, V14p to 1 kPa against the reference
calculation of 2026-12-17, the OC branch of V6 (E50 at initial stress 9 061 / 9 801 / 10 500 kPa, unchanged; Eur at
initial stress 36 244 / 39 203 / 42 000 kPa for OCR 1.5 / 2 / 3, from Eur,ref = 4·11 520 = 46 080 kPa), and the
OCR/POP limits: 264 / 264. Every expected value agreed with the code at the first run.

## 3. Golden changes

All explained by the ratios above; details in `tests/golden/CHANGELOG.md` (2026-12-17). Node tier
(`golden:check --update`, full run), 274 cases: `model` (153), `tuning` (36), `exports` (16), `report` (7),
`project-io` (3), `bishop` (13), `stage6-bearing` (25), `stage6-beam` (20), `seepage` (1). With the old ratios
patched back in temporarily, every digest of `stage6-beam`, `stage6-bearing`, `bishop` and `seepage` reproduced the
previous golden, so the digest changes carry only the stiffness values. Not updated: the five `stratigraphy/*.db4`
cases, which fail identically on the tip.

Browser tier (`GOLDEN_MODE=update`), 76 files, no PNG: states, Stage 4 DOMs (k row, option plastic under α method A),
CSV exports, Stage 7 report, Stage 6 materials and their digests. With the old ratios patched back in against the
previous goldens, only the DOM / CSV / payload files of the new row, column, label and option differed, no digest.

## 4. Gates (2026-12-17, Node 26.13; each run separately under a memory guard; tip = 39da82c in its own worktree)

| Gate | Branch | v0.6.0 tip (same machine) |
|---|---|---|
| `verify:hs` | 264 / 264 | — |
| `verify:core` scripts without a base ref | all pass (handlers, core-helpers, model-params 191/191, export-report 57/57, classification-layers, load, nen6740, stratigraphy, import-review, project-io, scia-db4, qc-only, retaining, wasm, bishop-phase-a, bishop-layered-slice-base) | — |
| `verify:core` scripts with a base ref, run with `--base origin/v0.6.0` | all pass (bearing, pile, settlement-dewatering-beam, seepslope-state/run/geometry/canvas/panels/report, project-section-tuning) except seepslope-model: 3 failures (stiffness-toggle walk, sync replay, mirrorHsParams key order) | seepslope-model the same 3 |
| `check` | 6 errors (vite.config.ts, wall-result-staleness.js) | the same 6 (worklog 08) |
| `verify:tokens`, `golden:wasm-check`, `build` | pass | — |
| `golden:check` (twice) | 2081 pass, 5 fail: `stratigraphy/*.db4` | the same 5 |
| `golden:browser` | `03-layers` / `04-layers-edited` DOMs of two journeys fail; PNGs soft | the same |
| `test:e2e` (e2e project) | 3 / 3 | 3 / 3 |
| `test:visual` | 14 / 14 fail | the same 14 |
| `verify:hs-phase-2/3/4/6/7`, `hs-app-safety-path`, `hs-solver-dispatch`, `initial-stiffness` | pass | pass |
| `verify:hs-phase-1/5/8`, `hs-ui-tangent-plumbing`, `hs-tangent-oracle`, `hs-acceptance` | fail | fail, identical output |
| `verify:hs-app-analytical-k0-seed` | stopped after 150 s | stopped after 150 s |

## 5. Open for the engineer

PLAXIS checks the K0nc of a Hardening Soil set against a valid range that depends on Eoed,ref/E50,ref and
Eur,ref/E50,ref; the soft-clay set of V8 with r = 2 and Eur = 3·E50 was accepted at 0.011 from the upper bound. With
k = 5 for classes 6–8 the range moves; whether PLAXIS accepts these sets (and the peat set with m = 0.9) is not yet
checked in PLAXIS.
