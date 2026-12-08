// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// model-params/legacy-load.js — bring a CPT restored from a project file onto the HS stiffness
// standard (called by project-io after the merge onto a fresh CPT state). Pure, no DOM.
//
//   stiffMethod     'B' stays 'B'; anything else (the removed 'A' ratios, absent) becomes 'std'.
//   ν override      before the standard there was one ν, the per-subtype Soilin proposal with an
//                   optional override; that override becomes the Soilin ν override. The
//                   Mohr-Coulomb ν (0.3 with Tabel 13) has its own override now.
//   Stage 6         Seep/Slope materials of such a file get `stage4` = the Emc, ν and OCR that
//                   v0.6.0 imported from Stage 4 (E50,i of the old chain, the single ν, OCR 1). The
//                   sync then refreshes every value still equal to it from the standard and keeps
//                   the ones the engineer edited in Stage 6.
//
// A CPT saved with the standard carries `stiffnessStandard: 1` and is left as saved.

import { normalizeAssumedRf } from '../classification-core.js';
import { AE, mohrCoulombNuDefault } from './soil-defaults.js';

export const STIFFNESS_STANDARD_VERSION = 1;

/* α of method B as v0.6.0 computed it (SB 260 2.0 reading, α rounded to 3 decimals). */
function v060AlphaB(type, qc0, subtype, rf){
  const qc = Math.max(qc0 || 0.1, 0.01);
  const sub = (subtype || '').toLowerCase();
  let family;
  if(sub.includes('veen')) family = 'peat';
  else if(sub.includes('klei (zh)') || sub.includes('leem (zh)') || sub.includes('zand (lh)')) family = 'transition';
  else if(sub.includes('grind') || sub.includes('zand')) family = 'granular';
  else if(sub.includes('klei')) family = 'clay';
  else if(sub.includes('leem')) family = 'loam';
  else if(type === 'Peat / organic') family = 'peat';
  else if(type === 'Gravel') family = 'granular';
  else if(type === 'Sand' || type === 'Silty sand') family = rf != null && rf >= 1 && rf <= 2 ? 'transition' : 'granular';
  else if(type === 'Sandy clay') family = 'loam';
  else family = 'clay';
  if(family === 'transition') return qc < 2.5 ? 2 : qc < 5 ? +(((4 * qc) - 5) / qc).toFixed(3) : 2;
  if(family === 'granular') return qc <= 10 ? 4 : qc <= 50 ? +(((2 * qc) + 20) / qc).toFixed(3) : +(120 / qc).toFixed(3);
  if(family === 'peat') return 1.5;
  if(family === 'loam') return qc < 2 ? 4 : 2;
  return qc < 0.7 ? 5 : qc < 2 ? 3 : 1.5;
}

/** The Mohr-Coulomb E (E50,i) v0.6.0 handed to Stage 6 for this layer, with the settings as saved. */
export function v060StageSixEmc(l, savedCpt){
  const aE = l.ovr?.aE ? l.aE_ovr
    : savedCpt.alphaMethod === 'A' ? (AE[l.type] || 10)
    : v060AlphaB(l.type, l.avgQc, l.subtype, l.avgRf ?? normalizeAssumedRf(savedCpt.assumedRf));
  const Eoed_i = +(aE * l.avgQc * 1000).toFixed(0);
  const cohesive = ['Clay', 'Soft clay', 'Peat / organic', 'Sandy clay'].includes(l.type);
  const stiffB = (savedCpt.stiffMethod ?? 'B') === 'B';   // v0.6.0 default 'B'
  return stiffB || !cohesive ? Eoed_i : +(1.25 * Eoed_i).toFixed(0);
}

/** The single ν v0.6.0 handed to Stage 6 (the per-subtype proposal or the engineer's ν). */
export function v060StageSixNu(l){
  return l.ovr?.nu ? Math.max(Math.min(Number(l.nu_ovr) || 0.30, 0.49), 0.05) : mohrCoulombNuDefault(l.type, l.subtype);
}

/**
 * @param {object} cpt       the restored CPT state (mutated)
 * @param {object} savedCpt  the CPT as read from the file (before the merge)
 */
export function migrateLoadedCpt(cpt, savedCpt){
  cpt.stiffMethod = cpt.stiffMethod === 'B' ? 'B' : 'std';
  if(savedCpt?.stiffnessStandard >= STIFFNESS_STANDARD_VERSION) return cpt;
  const materials = cpt.stage6?.bishop?.materials;
  if(Array.isArray(materials)){
    materials.forEach((m, i)=>{
      const l = (cpt.layers || [])[i];
      if(!m || !l || (m.stage4 && typeof m.stage4 === 'object')) return;
      m.stage4 = { Emc: v060StageSixEmc(l, savedCpt || {}), nu: v060StageSixNu(l), OCR: 1 };
    });
  }
  for(const l of cpt.layers || []){
    if(!l || !l.ovr) continue;
    if(l.ovr.nu){
      l.ovr.nuSoilin = true;
      l.nuSoilin_ovr = l.nu_ovr;
    }
    if('nu' in l.ovr) l.ovr.nu = false;
    delete l.nu_ovr;
  }
  cpt.stiffnessStandard = STIFFNESS_STANDARD_VERSION;
  return cpt;
}
