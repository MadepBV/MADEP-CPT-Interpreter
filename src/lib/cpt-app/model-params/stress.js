// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// model-params/stress.js — total / pore / effective vertical stress at depth z for one CPT.
//
// Moved out of src/lib/cpt-app/legacy-controller.js (PR 5, refactor step 2), lines 1935-1951.
// The only change: the water-table depth is read from the explicit `cpt` argument
// (`cpt.wt`, m below surface) instead of the module-level active-CPT `S`. Any object
// with a numeric `wt` works (a CPT state or a model-params ctx). Returns
// { sigV, u, sigVeff } in kPa with the same rounding as before. stressAt stays the Stage 2
// classification stress (one weight to the surface); hsParams and fitLayer use layeredStressAt.

import { verticalStressAt } from './hs-stiffness.js';

export function stressAt(cpt, z, gamma_sat, gamma_unsat){
  /* Correct effective stress accounting for water table position.
     Above WT: use gamma_unsat (unsaturated unit weight = gamma, Stage 3).
     Below WT: use gamma_sat.
     If gamma_unsat not supplied, falls back to gamma_sat for both zones
     (conservative, used during Stage 2 classification where only gamma=18 known). */
  const wt = cpt.wt;
  const gu = gamma_unsat ?? gamma_sat; // fallback
  let sigV;
  if(z <= wt){
    sigV = gu * z;
  } else if(wt < 0){
    sigV = 9.81 * -wt + gamma_sat * z;   // free water above the surface: γw·|wt|, soil saturated from the surface
  } else {
    sigV = gu * wt + gamma_sat * (z - wt);
  }
  const u = z > wt ? 9.81 * (z - wt) : 0;
  return{sigV: +sigV.toFixed(2), u: +u.toFixed(2), sigVeff: Math.max(sigV - u, 1)};
}

/**
 * Stress at depth z from the weights of every overlying layer of the CPT (`ctx.layers`, each
 * {top, bot, g, gs}); the first layer reaches up to the surface. When `ctx.layers` does not hold
 * `layer` (a detached layer object), the layer's own weights reach up to the surface. Unrounded.
 */
export function layeredStressAt(ctx, z, layer){
  const all = Array.isArray(ctx.layers) ? ctx.layers : [];
  const holds = layer == null || all.includes(layer) || all.some((x) => x.top === layer.top && x.bot === layer.bot);
  return verticalStressAt(z, ctx.wt, holds && all.length ? all : [layer]);
}
