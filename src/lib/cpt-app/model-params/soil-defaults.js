// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// model-params/soil-defaults.js — Stage 4 soil parameter tables and the α helpers (fixed per type; SB 260).
//
// Moved verbatim out of src/lib/cpt-app/legacy-controller.js (PR 5, refactor step 2), lines 821-1035:
//   DEF                        821-829   generic per-type γ/γsat/φ/c/cu defaults
//   AE                         831-834   α method A (fixed α per CPT type)
//   MC_NU_BY_TYPE / _SUBTYPE   858-903   drained Poisson ratio ν' defaults (CSN 73 1001 / SCIA)
//   MC_RSHEAR_BY_TYPE/_SUBTYPE 906-951   interface shear ratio defaults
//   mohrCoulombNuDefault       954-958
//   mohrCoulombRShearDefault   960-964
//   sb260GranularAlpha         987-991   α method B — SB 260 v3.0 tabel 31-6-5 (now via hs-stiffness.js)
//   sb260TransitionAlpha       993-997
//   sb260AlphaFamily           999-1022
//   alphaEB                    1024-1035
// Pure constants and functions: no state, no DOM — safe under plain Node. The SB 260 α helpers
// delegate to hs-stiffness.js (the CPT → HS stiffness standard).

import { granularEs, sb260AlphaFamily, sb260Es, transitionEs } from './hs-stiffness.js';

export const DEF={
  'Peat / organic':{g:11,gs:12,phi:17,c:0,cu:10},
  'Soft clay':     {g:15,gs:16,phi:20,c:2,cu:25},
  'Clay':          {g:17,gs:18,phi:24,c:5,cu:50},
  'Sandy clay':    {g:18,gs:19,phi:28,c:2,cu:0},
  'Silty sand':    {g:19,gs:20,phi:31,c:0,cu:0},
  'Sand':          {g:19,gs:20,phi:34,c:0,cu:0},
  'Gravel':        {g:20,gs:21,phi:38,c:0,cu:0}
};
/* Alpha method A — fixed α per CPT type (not part of SB 260 tabel 31-6-5). */
export const AE={
  'Peat / organic':1.5,'Soft clay':3.0,'Clay':5.0,
  'Sandy clay':8.0,'Silty sand':10.0,'Sand':13.0,'Gravel':15.0
};

/* Default drained Poisson ratios nu' for Edef = beta*Eoed,i (beta = (1+nu)(1-2nu)/(1-nu),
   SCIA / CSN 73 1001). The Mohr-Coulomb set uses nu = 0.3 with E of Tabel 13 (Richtlijnen
   beschoeiingen 2022, p. 23; hs-params.js); an engineer nu override applies to both.
   Priority: selected EC7 subtype first, then broad CPT soil family fallback.
   Provenance (full derivation + bibliography in /docs/workflow#stage4-scia-edef):
   - Mineral soils are anchored to the CSN 73 1001 directive normative
     characteristics (as reproduced in the SCIA Engineer 25.0 help), the native
     parameter set of the beta/Edef convention: gravels G1-G5 0.20-0.30, sands
     S1-S5 0.28-0.35, fine soils F1-F4 0.35 / F5-F7 0.40; capped at 0.40
     (0.42-0.45 are near-undrained magnitudes; nu_u = 0.5 is a short-term
     state, not a drained parameter — EN 1997-2:2007 Annex K.2(3), prEN 1997-2
     9.1.2.2, Buildwise 2022 sec 4.2.5).
   - veen uses measured drained values: nu' = 0.10-0.15 for fibrous peat with
     a K0-implied ceiling of ~0.21-0.26 (O'Kelly 2017); CSN has no peat class
     and the previous 0.40-0.45 was an undrained magnitude (beta down to 0.26).
   - leem keeps the international silt band 0.30-0.35 (AASHTO 10.6.2.2.3b-1,
     Bowles Table 2-7) — a deliberate departure from CSN F5 = 0.40, since
     Belgian leem is a low-plasticity loess silt.
   - Density grading rises in granular soils (Kulhawy & Mayne 1990:
     nu_d = 0.1 + 0.3(phi'-25)/20); consistency grading falls in clays
     (K0nc = 1-sin phi' matching, PLAXIS MMM 3.3.2). Family ordering
     Gravel < Sand reflects fines/plasticity control, per CSN G1-G2 0.20
     < S1-S2 0.28: nu' tracks fines content, not grain size. */
export const MC_NU_BY_TYPE={
  'Peat / organic':0.20,
  'Soft clay':0.40,
  'Clay':0.38,
  'Sandy clay':0.33,
  'Silty sand':0.30,
  'Sand':0.30,
  'Gravel':0.28
};

export const MC_NU_BY_SUBTYPE={
  'veen, weinig vast':0.15,
  'veen, matig vast':0.20,
  'veen, vast':0.25,

  'klei, weinig vast':0.40,
  'klei, matig vast':0.38,
  'klei, vrij vast':0.36,
  'klei, vast':0.35,
  'klei (zh), weinig vast':0.35,
  'klei (zh), matig vast':0.34,
  'klei (zh), vrij vast':0.33,
  'klei (zh), vast':0.32,

  'leem, weinig vast':0.35,
  'leem, matig vast':0.33,
  'leem, vrij vast':0.32,
  'leem, vast':0.30,
  'leem (zh), weinig vast':0.33,
  'leem (zh), matig vast':0.32,
  'leem (zh), vrij vast':0.31,
  'leem (zh), vast':0.30,

  'zand, los':0.28,
  'zand, matig':0.30,
  'zand, dicht':0.33,
  'zand, zeer dicht':0.35,
  'zand (lh), los':0.30,
  'zand (lh), matig':0.32,
  'zand (lh), dicht':0.34,
  'zand (lh), z.dicht':0.35,

  'grind, matig':0.28,
  'grind, dicht':0.30,
  'grind (kh), matig':0.30,
  'grind (kh), dicht':0.32
};

export const MC_RSHEAR_BY_TYPE={
  'Peat / organic':0.12,
  'Soft clay':0.14,
  'Clay':0.16,
  'Sandy clay':0.22,
  'Silty sand':0.28,
  'Sand':0.33,
  'Gravel':0.34
};

export const MC_RSHEAR_BY_SUBTYPE={
  'veen, weinig vast':0.10,
  'veen, matig vast':0.12,
  'veen, vast':0.15,

  'klei, weinig vast':0.12,
  'klei, matig vast':0.15,
  'klei, vrij vast':0.18,
  'klei, vast':0.20,
  'klei (zh), weinig vast':0.15,
  'klei (zh), matig vast':0.18,
  'klei (zh), vrij vast':0.20,
  'klei (zh), vast':0.22,

  'leem, weinig vast':0.18,
  'leem, matig vast':0.20,
  'leem, vrij vast':0.22,
  'leem, vast':0.25,
  'leem (zh), weinig vast':0.20,
  'leem (zh), matig vast':0.22,
  'leem (zh), vrij vast':0.25,
  'leem (zh), vast':0.28,

  'zand, los':0.30,
  'zand, matig':0.33,
  'zand, dicht':0.35,
  'zand, zeer dicht':0.35,
  'zand (lh), los':0.28,
  'zand (lh), matig':0.30,
  'zand (lh), dicht':0.32,
  'zand (lh), z.dicht':0.33,

  'grind, matig':0.33,
  'grind, dicht':0.35,
  'grind (kh), matig':0.30,
  'grind (kh), dicht':0.33
};

export function mohrCoulombNuDefault(type, subtype){
  const key=(subtype||'').trim().toLowerCase();
  if(key && Object.prototype.hasOwnProperty.call(MC_NU_BY_SUBTYPE, key)) return MC_NU_BY_SUBTYPE[key];
  return MC_NU_BY_TYPE[type] ?? 0.30;
}

export function mohrCoulombRShearDefault(type, subtype){
  const key=(subtype||'').trim().toLowerCase();
  if(key && Object.prototype.hasOwnProperty.call(MC_RSHEAR_BY_SUBTYPE, key)) return MC_RSHEAR_BY_SUBTYPE[key];
  return MC_RSHEAR_BY_TYPE[type] ?? 0.25;
}

/* ════════════════════════════════
   ALPHA METHOD B — SB 260 v3.0 §31-6.4.10.1, tabel 31-6-5 (./hs-stiffness.js)

   Family from the Tabel 3 subtype, else from the CPT type.
   - zand, grind, grind (kh): Es = 4qc (qc <= 10); 2qc + 20 (10-50); 120 MPa (> 50)
   - klei, leem (CPT only): smaller α of CL and ML: 4 (qc < 0.7); 3 (< 2); 1.5 (>= 2)
     layer option plastic (MH/CH): 3 (qc < 2); 2 (>= 2)
   - veen: α = 1.5 (water content unknown)
   - zand (lh), leem (zh), klei (zh): α = 2 (qc < 2.5); Es = 4qc - 5 (< 5); α = 3 (>= 5)
     only with the layer option "transition soil confirmed"; otherwise the smaller
     of the transition value and the value of the base soil.
   Es comes from the formula of each family; α = Es/qc (unrounded) is for display.
════════════════════════════════ */
export { sb260AlphaFamily };

export function sb260GranularAlpha(qc){
  return granularEs(qc) / qc;
}

export function sb260TransitionAlpha(qc){
  return transitionEs(qc) / qc;
}

/** α = Es/qc by SB 260; flags: {plastic, transitionConfirmed} (both off by default). */
export function alphaEB(type, avgQc, subtype, avgRf, flags = {}){
  return sb260Es({type, subtype, rf:avgRf, qc:avgQc, ...flags}).alpha;
}
