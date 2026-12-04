# Layered slice base (IA-04): independent reference values

Golden for `scripts/verify_bishop_layered_slice_base.mjs`: twenty circle results on layered soil where the slice-base
material rule decides F, checked on both soil sources (`regions`, `legacy-bands`) at |ΔF| ≤ 5·10⁻⁴.

## Provenance

| File | What | sha256 |
|---|---|---|
| `reviewer/ia04.py` | the reviewer's script, copied unchanged | `3da623ca…c5cfd3` |
| `reviewer/le.py` | the reviewer's limit-equilibrium library (first-principles statics, own slicing), unchanged | `955876c2…a921fd` |
| `reviewer/ia04-output.txt` | its output, run 2026-12-04 with python 3 | `3e6e36c7…dbe907` |
| `circles.json` | circles, model inputs, reference and recorded values (below) | — |

- Review: Kering `docs/reports/stab-opt-2026-12-04/wp-a-review.md` §4 (IA-04, material at the slice base).
- `ia04.py` reads Kering's R8 cases `tests/reference/R8-stability/cases/t3_two_layer.json` (sha256 `6dae0008…a3f3de`)
  and `layered_water_load_spencer.json` (sha256 `879c3a80…8fa43`); those hold madep-cp v0.6.0 (905b7e5) model inputs
  and the circles of its search. The paths in the script are the reviewer's; the script is kept as run.
- `reference.bishop` = column "own exact-base n=2000" (material at the base midpoint, crossings as cuts, 2 000
  slices); `reference.spencer` = column "own spencer" (2 000 chord slices). Neither comes from madep-cp.
- `madepCpV060` = madep-cp v0.6.0's own values for the same circles (base material read 0.05 m above the base,
  crossing cuts mergeable): a record of the defect, never asserted.
- Circles: `t3_two_layer` #0–#11 (Bishop), `layered_water_load_spencer` #3, #5, #6, #8 (Bishop and Spencer). Layers,
  terrain, phreatic line and load as in Kering's `run_madep_cp.mjs`; entry, exit and centre from the cases, full
  precision.
