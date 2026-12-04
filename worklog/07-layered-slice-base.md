# Slice base on layered soil (IA-04)

Fix of the slope-stability slicing in `src/lib/cpt-app/stage6-bishop.js` (Bishop and the Spencer recheck share it).
Date: 2026-12-04. Branch `fix/layered-slice-base`, based on `v0.6.0` (905b7e5). Defect from the independent review
of Kering's stability engine, `docs/reports/stab-opt-2026-12-04/wp-a-review.md` §4 (Kering repository).

## 1. Defect

v0.6.0 read the base material 0.05 m above the base at the slice midpoint, and the cut at a layer crossing could be
merged away by the minimum-width cleanup. A slice base could straddle a layer boundary and take the strength of the
wrong layer: the boundary moved along the base by up to half a slice plus 0.05 m / tan α. On the 20 layered circles
below F differs from the independent value by up to 3.1 % (0.071); with the weaker layer below the same rule is on
the unsafe side (review §4: 1.1–2.0 %).

## 2. Rule

| Source | Rule | Applied as |
|---|---|---|
| [usace-em-1110-2-1902, p. 70] [US] | "c′ and φ′ = shear strength parameters for the center of the base of the slice" | strength of the material at the base midpoint itself, no probe offset |
| [seequent-stability-2022, p. 109–110] [CA] | slice widths vary so "only one soil type exists at the bottom of each slice"; a section edge where "the slip surface crosses a stratigraphic boundary" and where it crosses the piezometric line | crossings of the active arc with a layer boundary and with the phreatic line are protected cuts, never merged |
| [deltares-d-stability-2024, p. 101] [NL] | "The entire base of any slice ... is located totally within one soil layer and completely above or below the phreatic line" | same |
| [deltares-d-stability-2024, p. 102–103] [NL] | bottom very close to a boundary, slices with an almost horizontal bottom: τ = c + σ′v tan φ just above and below, the lower side used | a base midpoint within 0.1 mm of a boundary takes the side with the lower c′ + σ′v tan φ′, σ′v = V/b − u of the slice |

The last row is a Dutch software rule, adopted and labelled [NL]: the US and CA rules leave the material undefined
when the base runs along a boundary, the weaker side is the safe reading, and it is a numerical tie-break, not a
design parameter. With protected crossings a base midpoint lies on a boundary only where the base runs along it; for
the horizontal bands of the CPT model that is the bottom of the circle, where the base is horizontal, which is
D-Stability's condition. On an inclined custom-region boundary the same comparison is used.

Two consequences of the rule:

- A slice narrower than the minimum width between two protected cuts is kept (it was dropped, with its weight).
- `boundaryYs` take the band datum `cptTopY` (the levels of the bands and auto regions); they used the terrain level
  at the CPT, which differs from the bands when the CPT insertion offset is not zero.

## 3. Files

| File | Change |
|---|---|
| `src/lib/cpt-app/stage6-bishop.js` | `materialAtPoint` / `materialAtLegacy` (no 0.05 m probe), `baseMaterialCandidates`, `weakerBaseMaterial`; protected crossings in `computeSliceBreaks` (only crossings on the active arc); no dropped narrow slice in `buildSlicesForCircle`; `boundaryYs` on `cptTopY`; test exports `debugAnalyzeCircleForTest`, `debugBaseMaterialForTest` |
| `src/routes/docs/engineering/bishop/+page.svelte` | §5.1 protected crossings, §5.2 base material rule, with sources |
| `scripts/verify_bishop_layered_slice_base.mjs` | new verifier, in `verify:core` (`npm run verify:bishop-layered-slice-base`) |
| `scripts/fixtures/bishop-layered-slice-base/` | the 20 circles with the independent values; the reviewer's `ia04.py`, `le.py` and output, with provenance (`README.md`) |
| `tests/golden/node/bishop/*`, `tests/golden/browser/*`, `tests/golden/CHANGELOG.md` | golden update, §5 |
| `tests/e2e/golden-journey.spec.mjs` | seep-slope journey waits a frame after the BC setters, §5 |

## 4. The 20 circles

Independent = the reviewer's script (Bishop: material at the base, 2 000 slices; Spencer: 2 000 chord slices),
never madep-cp. After = this branch; the `regions` and `legacy-bands` soil sources give the same values to 10⁻⁵.

| Circle | Method | v0.6.0 | After | Independent | After − independent |
|---|---|---:|---:|---:|---:|
| `t3_two_layer #0` | Bishop | 2.19488 | 2.26415 | 2.26401 | +0.00014 |
| `t3_two_layer #1` | Bishop | 2.20477 | 2.21211 | 2.21191 | +0.00020 |
| `t3_two_layer #2` | Bishop | 2.21328 | 2.24951 | 2.24934 | +0.00017 |
| `t3_two_layer #3` | Bishop | 2.21497 | 2.22155 | 2.22128 | +0.00027 |
| `t3_two_layer #4` | Bishop | 2.22457 | 2.24216 | 2.24201 | +0.00015 |
| `t3_two_layer #5` | Bishop | 2.23039 | 2.24696 | 2.24681 | +0.00015 |
| `t3_two_layer #6` | Bishop | 2.23462 | 2.27152 | 2.27134 | +0.00018 |
| `t3_two_layer #7` | Bishop | 2.24373 | 2.28896 | 2.28893 | +0.00003 |
| `t3_two_layer #8` | Bishop | 2.24448 | 2.28317 | 2.28297 | +0.00020 |
| `t3_two_layer #9` | Bishop | 2.24777 | 2.30443 | 2.30441 | +0.00002 |
| `t3_two_layer #10` | Bishop | 2.25065 | 2.29195 | 2.29192 | +0.00003 |
| `t3_two_layer #11` | Bishop | 2.25615 | 2.32695 | 2.32680 | +0.00015 |
| `layered_water_load_spencer #3` | Bishop | 1.80445 | 1.81086 | 1.81064 | +0.00022 |
| `layered_water_load_spencer #3` | Spencer | 1.80503 | 1.81114 | 1.81144 | -0.00030 |
| `layered_water_load_spencer #5` | Bishop | 1.83142 | 1.82613 | 1.82604 | +0.00009 |
| `layered_water_load_spencer #5` | Spencer | 1.82912 | 1.82397 | 1.82381 | +0.00016 |
| `layered_water_load_spencer #6` | Bishop | 1.85642 | 1.85800 | 1.85792 | +0.00008 |
| `layered_water_load_spencer #6` | Spencer | 1.85685 | 1.85835 | 1.85866 | -0.00031 |
| `layered_water_load_spencer #8` | Bishop | 1.85717 | 1.86416 | 1.86398 | +0.00018 |
| `layered_water_load_spencer #8` | Spencer | 1.86068 | 1.86738 | 1.86776 | -0.00038 |

All 20 within 3.8·10⁻⁴ of the independent values (test tolerance 5·10⁻⁴, absolute), on both soil sources; v0.6.0
fails all 20 (by 0.08–3.1 %). The Bishop values equal Kering's listed product values to 1·10⁻⁵. The Spencer values
lie 1.6–3.8·10⁻⁴ from the independent ones: madep-cp's Spencer stops at |F_m − F_f| ≤ 10⁻³ and λ to 10⁻³ (its
`SpencerConfig`), unchanged here. The verifier also checks that no slice base straddles a boundary and the boundary side rule (upper c′ = 0, φ′ = 35°; lower c′ = 20 kPa, φ′ = 10°:
upper side at σ′v = 10 kPa, lower side at 100 kPa).

## 5. Tests

All runs through `memguard.sh 6`, headless, Node 26.13 (`.nvmrc` 22.12), dev servers on ports 5517/5518.

| Check | Result |
|---|---|
| `verify:bishop-layered-slice-base` (new) | 48 checks pass; fails on v0.6.0 (all 20 circles) |
| `verify:core` | all steps pass; the controller-parity verifiers (`bearing`, `pile`, `settlement-dewatering-beam`, `seepslope-*`, `project-section-tuning`) run with `--base HEAD`, their default base `integration-r` is not in this clone |
| `golden:check` (Node) | 2 081 pass after the bishop update (17 cases, `tests/golden/CHANGELOG.md`); 5 `stratigraphy/*.db4` fail before and after this change (deflated container bytes under Node 26, payloads equal) |
| `golden:browser` | seep-slope, multi-cpt, save-load pass; demo and gef-import fail only on `03-layers` / `04-layers-edited` DOM (Tabel 3 label of 905b7e5, no golden update there) |
| `test:e2e` | 3 pass, 5 skipped (the golden journeys, run above) |
| `npm run check` | 6 errors, all in `vite.config.ts` and `deformation/wall-result-staleness.js`, which this change does not touch |
| `npm run build` | passes |

Golden changes (critical F, search results): Node `cpt.qc-only` 2.7281 → 2.6895 (two slices whose base lies in the
weak layer below a boundary took the stronger layer above), `layered_phreatic` 1.5600 → 1.5541, `cpt.layered`
2.2075 → 2.2044, `steep_exit` 1.4177 → 1.4209, `benchmark_spencer` 1.5361 → 1.5377; browser demo 1.896 → 1.920
(old critical circle: two toe slices 0–2 cm below a boundary in the layer below, stronger at that stress, took the
layer above), seep-slope 1.674 → 1.666. Both signs occur, as the review predicts. "Cannot identify base material"
rejections are gone: the 0.05 m probe lay above the ground on shallow end slices.

The seep-slope journey lost its second BC click in most runs with the new results (the app re-renders after the BC
setters and re-binds the canvas handlers in the next frame); the journey now waits that frame (`537c283`), stable
over three runs, and passes on the old code too.
