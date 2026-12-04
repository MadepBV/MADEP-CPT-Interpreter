# Review: slice base on layered soil (IA-04)

Branch `fix/layered-slice-base`, six commits on `905b7e5` (v0.6.0). Independent review, fresh context, read-only,
2026-12-04. Author's report read after my own pass.

## Verdict: MERGE

The rule is mechanically right, implemented exactly, and shared by Bishop and the Spencer recheck. The two largest
golden changes are explained by the rule (reproduced slice by slice). No high or medium findings. The low findings below
are cheap follow-ups; none blocks the merge.

## What was checked

| Item | Evidence |
|---|---|
| Sources | [usace-em-1110-2-1902, p. 70] "c′ and φ′ … for the center of the base of the slice"; [seequent-stability-2022, p. 109–110] sections where the slip surface crosses the piezometric line and stratigraphic boundaries; [deltares-d-stability-2024, p. 101] base "totally within one soil layer and completely above or below the phreatic line"; p. 102–103 τ = c + σ′v tan φ just above and below a boundary, the lower side used, for slices with an almost horizontal bottom. The code follows all four as cited; the [NL] label is correct. |
| Shared slicing | `analyzeBishopSearch` builds the slices once (`stage6-bishop.js:2692`); the Spencer recheck runs on `cloneSlicesForSolver(result.slices)` (`:2730`), which copies `baseMaterial` (`:1203`). The seep-slope worker uses the same `analyzeBishopSearch` (`seepslope/run/search.js:80-95`). No other base-material lookup or 0.05 m probe is left in `src/lib`. |
| Verifier | `verify_bishop_layered_slice_base.mjs`: 48 checks pass (rerun under memguard). The six layered-water circles left out of the fixture (#0, 1, 2, 4, 7, 9) also pass (Bishop ≤ 3.4·10⁻⁴, Spencer ≤ 4.9·10⁻⁴). They were left out because the rule does not change them (after = v0.6.0), so the selection is not cherry-picked. |
| cpt.qc-only 2.7281 → 2.6895 | Same critical circle, same 34 cuts before and after. Only slices 10.832–11.067 and 16.667–16.835 change: their base midpoints lie 3.5 cm and 2.5 cm below the boundary at y = −0.617, in `layer_2` (c′ = 2 kPa). The 0.05 m probe gave them `layer_1` (c′ = 15 kPa). Bishop 2.7299 → 2.6914. This is the unsafe direction of the old defect. |
| Demo journey 1.896 → 1.920 | Two effects. (1) The old critical circle (centre 19.73, 31.67) rises to 1.9379: three slices change, 7.630–7.800 (3.6 cm below 2.753, `layer_1` c′ 0/φ′ 27° instead of `layer_0` c′ 2/φ′ 20°) and the two toe slices 18.392–19.000 (0.3–1.4 cm below 0.353, `layer_2` c′ 4 instead of `layer_1` c′ 0); at those low stresses the lower layer is stronger. (2) The new critical circle (centre 22.35, 41.67, F 1.9203) was rejected by v0.6.0 with "cannot identify base material": its last slice is 3 cm thick, so the probe lay above the ground. Rejection counts confirm this: 58 such rejections before, none after, and no new rejection type in any golden. |
| Edge cases (scratch runs, independent of the fixture) | Fine slicing (n = 3000) is compared with n = 30. **Thin layer** (3 cm weak layer crossed by the arc): new 2.2528 / 2.2527; v0.6.0 2.1576 / 2.2413. **Arc dipping 5 cm into a weaker layer below**: new 2.6381 / 2.6381; v0.6.0 2.8290, which is +7 % and unsafe. **Inclined custom boundary**: new 2.8213 / 2.8210. **Vertical custom boundary**: a protected cut lands at the boundary x and the base materials are right on both sides. **Phreatic line**: new 1.6379 / 1.6380; v0.6.0 1.6402 / 1.6641. **Crossing at a slice edge**: `uniqueSorted` and `isProtected` share the 10⁻⁶ tolerance, so a backbone cut within 10⁻⁶ of a crossing becomes protected. **Insertion offset** (−1.5 m and +0.7 m): `boundaryYs` coincide with the auto-region levels, and no base straddles on either soil source. |
| Dead code | None introduced. `minSliceWidth` is now used only in `computeSliceBreaks`, as intended. `buildLegacyHorizontalBandPolygons` (`:205`) is unused, but it was already unused in v0.6.0. |

## Findings

| # | Where | Severity | Finding and evidence | Fix |
|---|---|---|---|---|
| 1 | `tests/e2e/golden-journey.spec.mjs:368-373` | Low | The frame wait is a real fix of a test race, not masking: the BC setters re-render, and the next click needs the re-bound handlers. But the guard that should have caught the lost click is too weak. In the second iteration `waitState(selectedEdgeKey !== '')` passes at once, because the left edge is still selected (`seepslope/host.js:569`; nothing clears it). A lost right click therefore goes silently on and writes the right-side head −0.5 onto the left edge. | Wait on `selectedEdgeKey === sides[side].key`, keeping the frame wait. A lost click then fails loudly instead of producing a wrong golden. |
| 2 | `stage6-bishop.js:3039-3044` | Low | The `boundaryYs` datum fix (`yGround` → `cptTopY`) is correct (my scratch runs at offsets −1.5 and +0.7 m), but no suite covers it. Every golden model has offset 0, and the `guards.offsetCpt` golden does not record `boundaryYs`. | Add `boundaryYs` to `guards.offsetCpt` in `scripts/golden/suites/bishop.mjs:65`, or add an offset case to the new verifier asserting that `boundaryYs` equal the auto-region levels. |
| 3 | `tests/golden/CHANGELOG.md` (2026-12-04 entry), `worklog/07-layered-slice-base.md` §5 | Low | The demo-journey explanation ("the old critical circle ends in two toe slices…") is incomplete. Three slices change on the old circle (also 7.630–7.800 at the entry). The new critical circle is a different one, which v0.6.0 rejected ("cannot identify base material", 3 cm last slice). The record should say why the critical circle moved. | Reword: the old critical circle rises to 1.938 (three slices now take the layer at their base), and the new critical circle, which v0.6.0 rejected because the probe lay above the ground, gives 1.920. |
| 4 | `stage6-bishop.js:318-322` | Info | The weaker-side test applies wherever the base midpoint is within 0.1 mm of a boundary. In practice that only happens near the circle bottom, as the comment says. For a circle exactly tangent to a boundary, F then depends a little on slicing (scratch: 2.8292 at n = 30, 2.8184 at n = 3000). Both values bracket the physically continuous trend (+1 mm above the boundary 2.8292, 1 mm below 2.8023), so this is acceptable as a tie-break. | None. |
| 5 | `stage6-bishop.js:964-969`, `:1018-1022` | Info, pre-existing | Terrain vertices and surcharge edges are still unprotected cuts, so they can be merged away when another cut lies within `minSliceWidth`. On a custom-region model this made slice weight sum vary by 0.04 % with the slice count (149.26 / 149.20 / 149.26 / 149.20 kN/m for n = 30 / 100 / 1000 / 3000). This is outside IA-04; SLOPE/W and D-Stability also cut at these points ([seequent-stability-2022, p. 110]; [deltares-d-stability-2024, p. 101–102]). | Separate ticket: protect terrain vertices and load edges like the crossings. |
| 6 | `stage6-bishop.js:987-997` | Info | The plain-cut branch for CPT levels keys on `model.regionMode === 'custom'`, not on the soil source. A custom-region model evaluated with `soilSource: 'legacy-bands'` would leave the band crossings unprotected. No production path does this (`legacy-bands` appears only in the golden suite). | None now; note it if `legacy-bands` ever reaches the app. |

## Tests run

All through `memguard.sh 6`, headless, no dev server:

- `node scripts/verify_bishop_layered_slice_base.mjs --table`: 48 checks pass.
- Scratch scripts comparing v0.6.0 (`git archive 905b7e5`) with the branch. They ran on the `cpt.qc-only` and demo-journey models, the ten layered-water circles, and the edge cases above. The scripts sit in the session scratchpad, outside the worktree.
- The full `verify:core`, `golden:check` and the browser journeys were not rerun; the author's results are in the worklog §5.
