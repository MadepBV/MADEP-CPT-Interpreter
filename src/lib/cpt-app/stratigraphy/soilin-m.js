// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// SCIA SOILIN coefficient m — the structural strength coefficient of ČSN 73 1001 [CZ].
//
// SOILIN's layer parameter "m" is NOT the Hardening Soil stress exponent (Stage 4 `hs.m`,
// CUR 2003-7, 0.5 / 1.0, kept for the PLAXIS export). It is the coefficient of structural
// strength of ČSN 73 1001, which sets the depth limit of the deformation zone: the settlement
// is s = Σ (σz,i − m_i·σor,i)/E_oed,i·h_i (SCIA Engineer 25 help, "Defining a new geologic
// profile", Czech standard), so a smaller m gives a deeper zone and a larger settlement.
//
// Source: SCIA Engineer 25 online help, Foundations › Soilin › "Subsoil in the 3D model",
// https://help.scia.net/25.0/en/foundations/soilin/soilin_03-subsoil_in_the_3d_model.htm
// (fetched 2026-11-22): "m coefficient: structural strength coefficient, according to the
// Eurocode7 is 0,2 (ČSN 73 1001 defines a table)", and the table "Coefficient m according to
// ČSN 73 1001":
//   0,1  F1–F8 with Edef < 4 MPa, not over consolidated and soft or solid consistency;
//        R1, R2 and R4, R5 not affected by erosion
//   0,2  F1–F8 which don't belong to the first group; S1, S2, G1, G2 under the water level; R3
//   0,3  S1, S2, G1, G2 above the water level; S3–S5; G3–G5; R4, R5 not in the first group
//   0,4  R6
//   0,5  loess, loess loam
//
// Mapping of madep-cp's soil classes onto these ČSN groups (only what a CPT can tell):
//   - veen / klei / leem (Tabel 3 groups) and the cohesive Robertson types → fine soil F:
//     0,1 when the unit's E_def < 4 MPa (over-consolidation is not established by a CPT, so the
//     first group is assumed), else 0,2. Organic soil has no ČSN class; it is taken as fine soil.
//   - zand / grind without fines (S1, S2, G1, G2) → 0,2 when the unit lies (partly) below the
//     groundwater level in any of its boreholes, 0,3 when it lies entirely above.
//   - zand (lh) (S3–S5) and grind (kh) (G3–G5) → 0,3.
//   - Robertson 'Silty sand' without a Tabel 3 subtype: S4 (SM) or F3 (MS) cannot be told
//     apart; taken as fine soil (the smaller m).
//   - Rock (R1–R6) and loess (0,5) are never assigned automatically: the engineer sets them per
//     unit (store setUnitSoilinM, headless edit `m_soilin`), with a reason.
// A unit whose members fall in different groups takes the smallest m of its members.

import { tabel3Group } from './soil-knowledge.js';

/** The values of the ČSN 73 1001 table (the only values an override may take). */
export const CSN_M_VALUES = [0.1, 0.2, 0.3, 0.4, 0.5];

/** E_def limit of the first group of fine soils [MPa] (strict: E_def < 4 MPa). */
export const CSN_M_EDEF_LIMIT_MPA = 4;

export const CSN_M_SOURCE =
  'ČSN 73 1001 [CZ], tabel van de coëfficiënt m in de SCIA Engineer 25-help, Soilin: Subsoil in the 3D model';

const COHESIVE_TYPES = new Set(['Peat / organic', 'Soft clay', 'Clay', 'Sandy clay']);

/**
 * ČSN group of one layer from its madep-cp class.
 * @returns {'F'|'S12G12'|'S35G35'} fine soil; sand/gravel without fines; sand/gravel with fines
 */
export function csnGroupOf(type, subtype) {
  const sub = String(subtype || '').trim();
  const grp = tabel3Group(sub);
  if (grp === 'veen' || grp === 'klei' || grp === 'leem') return 'F';
  if (grp === 'zand') return sub.startsWith('zand (lh)') ? 'S35G35' : 'S12G12';
  if (grp === 'grind') return sub.startsWith('grind (kh)') ? 'S35G35' : 'S12G12';
  if (COHESIVE_TYPES.has(type) || type === 'Silty sand') return 'F';
  if (type === 'Sand' || type === 'Gravel') return 'S12G12';
  return 'F';
}

const GROUP_LABEL = {
  F: 'fijne grond (F1–F8)',
  S12G12: 'zand of grind zonder fijne fractie (S1, S2, G1, G2)',
  S35G35: 'zand of grind met fijne fractie (S3–S5, G3–G5)'
};

/* E_def in the rule text to the kPa (the precision of the member values, hs-params.js). */
const mpa = (v) => v.toFixed(3).replace('.', ',');

function mOfMember(group, EdefMPa, belowWater) {
  if (group === 'F') {
    // The test takes E_def unrounded (the unit's characteristic value, soilin-report.js): a value
    // just under 4 MPa is in the first group even where the report shows it rounded.
    return EdefMPa < CSN_M_EDEF_LIMIT_MPA
      ? {
          m: 0.1,
          regel: `${GROUP_LABEL.F}, E_def = ${mpa(EdefMPa)} MPa < 4 MPa, overconsolidatie niet aangetoond`
        }
      : { m: 0.2, regel: `${GROUP_LABEL.F}, E_def = ${mpa(EdefMPa)} MPa ≥ 4 MPa` };
  }
  if (group === 'S12G12') {
    return belowWater
      ? { m: 0.2, regel: `${GROUP_LABEL.S12G12}, onder de grondwaterstand` }
      : { m: 0.3, regel: `${GROUP_LABEL.S12G12}, boven de grondwaterstand` };
  }
  return { m: 0.3, regel: GROUP_LABEL.S35G35 };
}

/**
 * SOILIN m of one unit.
 *
 * @param {{members: Array<{type:string, subtype:string, belowWater:boolean}>, EdefMPa: number|null,
 *          override?: {m:number, reden:string}|null}} unit
 *   members: the unit's CPT layers with their class and whether the layer reaches below the
 *   groundwater level of its CPT; EdefMPa: the unit's characteristic E_def (weighted mean or lower
 *   bound, settings.characteristic), unrounded.
 * @returns {{m:number|null, regel:string, handmatig:boolean, bron:string}}
 */
export function soilinCoefficientM({ members, EdefMPa, override = null }) {
  if (override && CSN_M_VALUES.includes(override.m)) {
    return {
      m: override.m,
      regel: `ingenieur: ${override.reden}`,
      handmatig: true,
      bron: CSN_M_SOURCE
    };
  }
  if (EdefMPa == null || !Number.isFinite(EdefMPa) || !members.length) {
    return {
      m: null,
      regel: 'E_def of leden ontbreken',
      handmatig: false,
      bron: CSN_M_SOURCE
    };
  }
  let best = null;
  members.forEach((mem) => {
    const r = mOfMember(csnGroupOf(mem.type, mem.subtype), EdefMPa, !!mem.belowWater);
    if (!best || r.m < best.m) best = r;
  });
  return { m: best.m, regel: best.regel, handmatig: false, bron: CSN_M_SOURCE };
}
