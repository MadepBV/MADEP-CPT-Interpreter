# Hardening Soil stiffness from the CPT: the standard chain (Stage 4)

Date: 2026-12-08. Branch `stiffness-standard-v060`, based on `v0.6.0` (7c5375c). Implements the CPT → Hardening Soil
stiffness standard defined and independently checked beforehand (reference calculation with worked examples V1–V13;
HSsmall is a later step). The first implementation was made on the old `main` line and ported here onto the refactored
package structure.

## 1. Chain

| Step | Rule | Source |
|---|---|---|
| σ′v0 | mid-layer, weights of every overlying layer (γ above, γsat below the water table); first layer up to the surface; free water above the surface adds γw·\|wt\| | SB 260 "σ′v" in Es = C·σ′v |
| Es = Eoed,i | family from the Tabel 3 subtype; sand/gravel 4qc / 2qc + 20 / 120 MPa; clay and loam with CPT data only the smaller α of CL and ML (4 / 3 / 1.5), option *plastic (MH/CH)* 3 / 2; peat 1.5; transition soil 2 / 4qc − 5 / 3 with the option *transition soil confirmed*, otherwise the smaller of the transition and base-soil value | SB 260 v3.0 §31-6.4.10.1, tabel 31-6-5 |
| Eoed,ref | Eoed,i·((pref + c′cot φ′)/(σ′v0 + c′cot φ′))^m | PLAXIS Material Models Manual 2024.1, eq. [152] |
| m, r | class from the subtype: zand/grind/zand (lh) 0.50, 1.0; leem 0.65, 1.5; klei (zh) and klei matig vast or stiffer 0.70, 1.5; klei weinig vast, Soft clay, veen 1.0, 1.5 | BGGG TA20 (2018); PLAXIS MM p. 68 |
| E50,ref, Eur,ref | r·Eoed,ref; 3·E50,ref; method B (E50 = Eoed) kept as a toggle; r overridable per layer | PLAXIS MM p. 7, 69 |
| E50,i, Eur,i (checks) | at σ′3 = min(K0, 1)·σ′v0; K0 = 1 − sin φ′, or (1 − sin φ′)·√OCR for a layer marked overconsolidated (OCR ≥ 1, or POP ≥ 0 with OCR = (σ′v0 + POP)/σ′v0) | NBN EN 1997-1 eq. (9.1); PLAXIS MM p. 68 |
| Mohr-Coulomb | E NC of Tabel 13 at the layer qc (E OC for an overconsolidated row that has one), ν = 0.3; E′ = (26/35)·Es alongside | Richtlijnen beschoeiingen 2022, p. 23, bijlage 4 |

Rounding: Eoed,i, Eoed,ref, E50,ref, Eur,ref each to 1 kPa, half up, in that order. `npm run verify:hs` checks the
worked examples V1–V13 of the reference calculation to 1 kPa, the over-consolidated V6 values (E50 at initial stress 9 061 / 9 801 /
10 500 kPa for OCR 1.5 / 2 / 3) and the OCR/POP limits.

## 2. Code

`model-params/hs-stiffness.js` holds the pure chain; `hs-params.js` applies it with the explicit ctx (`cptModelCtx`
gains `layers` and `paramMethod`); `stress.js` adds `layeredStressAt`; `tuning/fit.js` uses the same α, m and stress
per reading. The layer card (`panel.js`) shows the options, the overrides with a reset, the drainage type per layer,
E50,i / Eur,i with the Table 13 band and short notes; the editors live in `layers/handlers.js`. CSV, PLAXIS commands
(OCR or POP only when > 1 / > 0) and the Stage 7 report carry the per-layer choices.

## 3. What v0.6.0 had changed against the old main line

| v0.6.0 | Effect on the port |
|---|---|
| m binary 0.5 / 1.0 ("CUR 2003-7"), Sandy clay in the cohesive set of method A (1.25) | replaced by the class values; method A replaced by the standard |
| α method B with `l.avgRf ?? ctx.assumedRf` (qc-only CPTs) | kept: the family fallback by type uses the assumed R_f |
| ν per subtype (ČSN 73 1001 table), β and E_def for Soilin, R_inter | kept for Soilin as `nuSoilin`; the Mohr-Coulomb set uses ν = 0.3 with Tabel 13; an engineer ν overrides both; the SOILIN exports read `nuSoilin` |
| Stage 6 deformation and Bishop materials mirror the layer HS block (19acb81) | they inherit the new E50,ref / Eur,ref / Emc / ν / K0nc |
| PLAXIS ν′ ≥ 0.35 / Undrained A warning | kept; with ν = 0.3 it fires only on an engineer ν ≥ 0.35 |
| ecdf663 "initial stiffness" | a deformation-solver iteration scheme, unrelated to the HS parameters |

A saved project keeps its `stiffMethod`: `'B'` stays method B, a saved `'A'` (the removed CUR ratios) reads as the
standard. New CPTs start with the standard.

## 4. Golden changes

All explained by the chain above; no unexplained difference. Node tier (`golden:check --update`, 541 cases):
`model` (153), `tuning` (63), `chart-configs` (118: tuning charts and the Stage 6 charts that follow Eoed,ref and m),
`exports` (34), `stage6-bearing/pile/settlement/dewatering/beam` (131: Eoed,ref and m of the working layers),
`bishop` (21: mirrored material fields and the slice digests that carry them; critical F unchanged), `report` (7),
`project-io` (4), `seepage` (1: the cell digest carries the region materials; heads and fluxes unchanged),
`stratigraphy` (9: unit parameters, the new `nu_Soilin` column, SOILIN Edef and m). Details in
`tests/golden/CHANGELOG.md`.
Browser tier: 138 files (states, Stage 4–7 DOMs, exports, report payloads, the seep-slope deformation screen whose
settlement follows the Mohr-Coulomb E and ν), no PNG.

## 5. Gates (2026-12-08, Node 26.13; each run separately under a memory guard)

| Gate | Branch | v0.6.0 tip (same machine) |
|---|---|---|
| `check` | 6 errors (vite.config.ts types, wall-result-staleness.js) | the same 6 |
| `verify:hs` | 203 / 203 | — |
| `verify:core` scripts without a base ref | all pass (model-params 188/188, export-report 57/57, handlers, stratigraphy, project-io, qc-only, retaining, wasm, bishop …) | — |
| `verify:core` scripts that compare with `integration-r` (bearing, pile, settlement-dewatering-beam, seepslope-*, project-section-tuning) | the ref does not exist; run with `--base` = the integration-r tip merged in a9b5d7f: every base-vs-tree difference is the new default `stiffMethod` (with the tree default set to 'B' they agree) or the renamed stiffness buttons | settlement-dewatering-beam 135, seepslope-canvas 3, project-section-tuning 37 failures already |
| `verify:tokens`, `golden:wasm-check`, `build` | pass | — |
| `golden:check` (twice) | 2081 pass, 5 fail: `stratigraphy/*.db4` (Node 26 deflate bytes) | the same 5 |
| `golden:browser` | `03-layers` / `04-layers-edited` DOMs of two journeys fail; PNGs soft | the same |
| `test:e2e` (e2e project) | retaining-walls "every wall type" fails (`net::ERR_TIMED_OUT` on an external resource) | the same |
| `test:visual` | 14 / 14 fail (machine-wide drift) | the same 14 |
| `verify:hs-phase-2/3/4/6/7`, `hs-app-safety-path`, `hs-solver-dispatch`, `initial-stiffness` | pass | — |
| `verify:hs-phase-1/5/8`, `hs-ui-tangent-plumbing`, `hs-tangent-oracle`, `hs-acceptance` | fail | fail identically |

`verify:hs-app-analytical-k0-seed` was stopped after two minutes on both trees; it imports neither model-params nor
the controller.
