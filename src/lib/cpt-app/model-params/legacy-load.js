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
//
// A CPT saved with the standard carries `stiffnessStandard: 1` and is left as saved.

export const STIFFNESS_STANDARD_VERSION = 1;

/**
 * @param {object} cpt       the restored CPT state (mutated)
 * @param {object} savedCpt  the CPT as read from the file (before the merge)
 */
export function migrateLoadedCpt(cpt, savedCpt){
  cpt.stiffMethod = cpt.stiffMethod === 'B' ? 'B' : 'std';
  if(savedCpt?.stiffnessStandard >= STIFFNESS_STANDARD_VERSION) return cpt;
  for(const l of cpt.layers || []){
    if(!l || !l.ovr) continue;
    if(l.ovr.nu){
      l.ovr.nuSoilin = true;
      l.nuSoilin_ovr = l.nu_ovr;
    }
    l.ovr.nu = false;
    delete l.nu_ovr;
  }
  cpt.stiffnessStandard = STIFFNESS_STANDARD_VERSION;
  return cpt;
}
