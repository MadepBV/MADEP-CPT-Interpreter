// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// model-params/hs-stiffness.js — the CPT → Hardening Soil stiffness standard, pure (JSDoc types kept).

/* ════════════════════════════════════════════════════════════════════════
   Hardening Soil stiffness from the CPT — pure functions (no DOM)

   Chain per layer (normally consolidated, OCR = 1):
     1. σ'v0 at mid-layer from the weights of every overlying layer
     2. family and Es = α·qc        SB 260 v3.0 §31-6.4.10.1, tabel 31-6-5
     3. Eoed,i = Es
     4. Eoed,ref = Eoed,i·((pref + a)/(σ'v0 + a))^m, a = c'·cot φ'
                                     PLAXIS Material Models Manual 2024.1, vgl. [152]
     5. E50,ref = r·Eoed,ref         r per stiffness class (CLASS_PARAMS)
     6. Eur,ref = k·E50,ref          k per stiffness class (CLASS_PARAMS); method B: k = 3,
                                     PLAXIS Material Models Manual 2024.1, p. 69
     7. E50,i, Eur,i at σ'3 = min(K0, 1)·σ'v0 (display and checks only);
        K0 = K0nc, or K0nc·√OCR for an overconsolidated layer (NBN EN 1997-1 eq. (9.1))
   Mohr-Coulomb: E NC of Tabel 13 (Richtlijnen beschoeiingen 2022, bijlage 4)
   at the layer qc (E OC for an overconsolidated layer whose row has one),
   ν = 0,3; E' = (26/35)·Es alongside.

   Rounding: Eoed,i, Eoed,ref, E50,ref, Eur,ref each to 1 kPa in that order,
   half up (Number.toFixed); Eur,ref = k·(rounded E50,ref); E50,i and Eur,i from
   the rounded reference values.
   σ'v0, α, K0nc and the stress factors stay unrounded.
════════════════════════════════════════════════════════════════════════ */

export const HS_PREF = 100;       // kPa
export const GAMMA_W = 9.81;      // kN/m³
export const HS_NU_UR = 0.2;
export const HS_RF = 0.9;
export const HS_EUR_E50_METHOD_B = 3;   // method B: Eur,ref = 3·E50,ref, PLAXIS MM 2024.1 p. 69
export const MC_NU = 0.3;
export const OPEN_QC_MAX = 99;    // CAT marks an open qc class with qcMax 99

/** @typedef {{top:number, bot:number, g:number, gs:number}} StressLayer */
/** @typedef {{grp:string, subtype:string, type:string, qcMin:number, qcMax:number}} Table3Row */
/** @typedef {{type?:string, subtype?:string, rf?:number|null, qc:number, plastic?:boolean, transitionConfirmed?:boolean}} EsInput */
/** @typedef {{kind:'OCR'|'POP', value:number}} OcInput */

/** Round to 1 kPa, half up (as Number.toFixed). @param {number} x */
export function roundKpa(x){
  return +(+x).toFixed(0);
}

/* ── Stress ─────────────────────────────────────────────────────────────
   σv0 = Σ γi·hi over the layers above z (γ above, γsat below the water table).
   Each layer reaches up to the base of the layer above it; the first layer
   reaches up to the surface. Free water above the surface (wt < 0) adds γw·|wt|.
   layers: [{top, bot, g, gs}] sorted by depth. */
/** @param {number} z @param {number} wt @param {StressLayer[]} layers */
export function verticalStressAt(z, wt, layers){
  let sigV = wt < 0 ? GAMMA_W * -wt : 0;
  let prevBot = 0;
  for(const l of layers || []){
    const top = Math.min(prevBot, l.top);
    prevBot = l.bot;
    const a = Math.max(top, 0), b = Math.min(l.bot, z);
    if(b <= a) continue;
    const dry = Math.max(0, Math.min(b, wt) - a);
    const wet = (b - a) - dry;
    sigV += l.g * dry + l.gs * wet;
  }
  const u = z > wt ? GAMMA_W * (z - wt) : 0;
  return { sigV, u, sigVeff: Math.max(sigV - u, 1) };
}

/* ── SB 260 family and Es ───────────────────────────────────────────── */
/** @param {string|undefined} type @param {string|undefined} subtype @param {number|null|undefined} rf */
export function sb260AlphaFamily(type, subtype, rf){
  const sub = (subtype || '').toLowerCase();

  if(sub.includes('veen')) return 'cohesive-peat';
  if(sub.includes('klei (zh)')) return 'transition';
  if(sub.includes('leem (zh)')) return 'transition';
  if(sub.includes('zand (lh)')) return 'transition';
  if(sub.includes('grind')) return 'granular';
  if(sub.includes('zand')) return 'granular';
  if(sub.includes('klei')) return 'cohesive-clay';
  if(sub.includes('leem')) return 'cohesive-loam';

  // Fallback by type if no Tabel 3 subtype is available.
  if(type === 'Peat / organic') return 'cohesive-peat';
  if(type === 'Gravel') return 'granular';
  if(type === 'Sand' || type === 'Silty sand'){
    if(rf != null && rf >= 1 && rf <= 2) return 'transition';
    return 'granular';
  }
  if(type === 'Clay' || type === 'Soft clay') return 'cohesive-clay';
  if(type === 'Sandy clay') return 'cohesive-loam';
  return 'cohesive-clay';
}

/** Sand and gravel: Es = 4·qc (qc ≤ 10); 2·qc + 20 (10 < qc ≤ 50); 120 MPa (qc > 50). @param {number} qc */
export function granularEs(qc){
  if(qc <= 10) return 4 * qc;
  if(qc <= 50) return 2 * qc + 20;
  return 120;
}

/** Transition soils: α = 2 (qc < 2,5); Es = 4·qc − 5 (2,5 ≤ qc < 5); α = 3 (qc ≥ 5). @param {number} qc */
export function transitionEs(qc){
  if(qc < 2.5) return 2 * qc;
  if(qc < 5) return 4 * qc - 5;
  return 3 * qc;
}

/** Clay and loam. CPT only: the smaller α of the rows CL and ML (4 / 3 / 1,5).
    Plastic (MH/CH, Atterberg limits or published formation data): 3 / 2.
    @param {number} qc @param {boolean} [plastic] */
export function cohesiveAlpha(qc, plastic = false){
  if(plastic) return qc < 2 ? 3 : 2;
  return qc < 0.7 ? 4 : (qc < 2 ? 3 : 1.5);
}

/** Base soil of a transition row: zand (lh) and sandy types → granular; klei (zh), leem (zh) → cohesive. */
/** @param {string|undefined} type @param {string|undefined} subtype */
export function transitionBase(type, subtype){
  const sub = (subtype || '').toLowerCase();
  if(sub.includes('zand (lh)')) return 'granular';
  if(sub.includes('klei (zh)') || sub.includes('leem (zh)')) return 'cohesive';
  return type === 'Sand' || type === 'Silty sand' || type === 'Gravel' ? 'granular' : 'cohesive';
}

/** Es [MPa] by SB 260 for one qc [MPa].
    Transition soil without confirmation (boring, lab, map): the smaller of the
    transition value and the value of the base soil.
    @param {EsInput} input */
export function sb260Es({ type, subtype, rf, qc, plastic = false, transitionConfirmed = false }){
  const family = sb260AlphaFamily(type, subtype, rf);
  const q = Math.max(+qc || 0, 0.01);
  let Es;
  if(family === 'granular') Es = granularEs(q);
  else if(family === 'cohesive-peat') Es = 1.5 * q;
  else if(family === 'transition'){
    Es = transitionEs(q);
    if(!transitionConfirmed){
      const base = transitionBase(type, subtype) === 'granular' ? granularEs(q) : cohesiveAlpha(q) * q;
      Es = Math.min(Es, base);
    }
  } else Es = cohesiveAlpha(q, plastic) * q;
  return { Es, alpha: Es / q, family };
}

/* ── Stiffness class: m, r = E50,ref/Eoed,ref, k = Eur,ref/E50,ref ─────
   class  rows; CPT type                               m     r    k   Eur/Eoed
   1–2    zand, grind, grind (kh), zand (lh);          0,50  1,0  3   3
          Sand, Gravel, Silty sand
   3      leem, leem (zh); Sandy clay                  0,65  1,5  4   6
   4–5    klei (zh), klei matig vast and stiffer; Clay 0,70  1,5  4   6
   6      klei or leem with the option plastic         0,80  2,0  5   10
   7      klei weinig vast; Soft clay                  1,0   2,0  5   10
   8      veen; Peat / organic                         0,90  2,0  5   10
   Sources: BGGG TA20 (2018), p. 92 (sand; silts and clays of low plasticity; highly plastic
   silts and clays; peat and organic clay); BGGG TA02 (2011), p. 83 (sand E50 = Eoed,
   Eur = 3·E50; clay E50 = 2·Eoed, Eur = 5·E50); BGGG TA16 (2015), p. 75 (soft soil, OCR = 1:
   Eoed/E50/Eur 1/2/8 to 1/2/16; clay m = 1).
   Without a Tabel 3 subtype the class follows the CPT type. */
/** @type {Record<string, {m:number, r:number, k:number, source:string}>} */
const CLASS_PARAMS = {
  '1-2': { m: 0.5, r: 1.0, k: 3, source: 'BGGG TA20 (2018), p. 92; TA02 (2011), p. 83' },
  3: { m: 0.65, r: 1.5, k: 4, source: 'BGGG TA20 (2018), p. 92' },
  4: { m: 0.7, r: 1.5, k: 4, source: 'BGGG TA20 (2018), p. 92' },
  5: { m: 0.7, r: 1.5, k: 4, source: 'BGGG TA20 (2018), p. 92' },
  6: { m: 0.8, r: 2.0, k: 5, source: 'BGGG TA20 (2018), p. 92; TA02 (2011), p. 83' },
  7: { m: 1.0, r: 2.0, k: 5, source: 'BGGG TA16 (2015), p. 75; TA02 (2011), p. 83' },
  8: { m: 0.9, r: 2.0, k: 5, source: 'BGGG TA20 (2018), p. 92' }
};

/** @param {string|undefined} subtype */
export function isTable3Subtype(subtype){
  return /^(klei|leem|veen|zand|grind)\b/.test((subtype || '').toLowerCase());
}

/** Stiffness class of a layer. plastic: high plasticity established (layer option plastic (MH/CH),
    acting on klei and leem): class 6 instead of 3, 4, 5 or 7.
    @param {string|undefined} type @param {string|undefined} subtype @param {boolean} [plastic] */
export function stiffnessClass(type, subtype, plastic = false){
  const sub = (subtype || '').toLowerCase();
  /** @type {string|number} */
  let id;
  if(isTable3Subtype(sub)){
    if(sub.startsWith('veen')) id = 8;
    else if(sub.startsWith('leem')) id = 3;
    else if(sub.startsWith('klei (zh)')) id = 4;
    else if(sub.startsWith('klei, weinig vast')) id = 7;
    else if(sub.startsWith('klei')) id = 5;
    else id = '1-2';
  } else if(type === 'Peat / organic') id = 8;
  else if(type === 'Soft clay') id = 7;
  else if(type === 'Clay') id = 5;
  else if(type === 'Sandy clay') id = 3;
  else id = '1-2';
  if(plastic && (id === 3 || id === 4 || id === 5 || id === 7)) id = 6;
  return { id, ...CLASS_PARAMS[String(id)], fromTable3: isTable3Subtype(sub) };
}

/* ── Hardening Soil chain ──────────────────────────────────────────── */
/** @param {number} c @param {number} phi */
export function cCotPhi(c, phi){
  return phi > 0 ? (+c || 0) / Math.tan(phi * Math.PI / 180) : 0;
}

/** K0 = (1 − sin φ')·√OCR, NBN EN 1997-1 §9.5.2(3) eq. (9.1), with K0nc = 1 − sin φ'.
    @param {number} k0nc @param {number} ocr */
export function k0FromOcr(k0nc, ocr){
  return k0nc * Math.sqrt(ocr);
}

/** Clamp an OCR or POP input to its valid range: OCR ≥ 1 (PLAXIS rejects OCR < 1), POP ≥ 0.
    @param {'OCR'|'POP'} kind @param {number} value */
export function clampOcValue(kind, value){
  const v = Number.isFinite(+value) ? +value : (kind === 'OCR' ? 1 : 0);
  return kind === 'OCR' ? Math.max(v, 1) : Math.max(v, 0);
}

/** PLAXIS property for the HS export: ['OCR', v] only when OCR > 1, ['POP', v] only when POP > 0.
    @param {OcInput|null|undefined} oc @returns {[string, number]|null} */
export function ocExportPair(oc){
  if(!oc) return null;
  const v = clampOcValue(oc.kind, oc.value);
  if(oc.kind === 'OCR') return v > 1 ? ['OCR', v] : null;
  return v > 0 ? ['POP', v] : null;
}

/** OCR at σ'v0 from an OCR or POP input; null when not overconsolidated.
    @param {OcInput|null|undefined} oc @param {number} sigVeff */
export function ocrAt(oc, sigVeff){
  const pair = ocExportPair(oc);
  if(!pair) return null;
  return pair[0] === 'POP' ? (sigVeff + pair[1]) / sigVeff : pair[1];
}

/**
 * EsMPa: oedometer modulus at σ'v0 [MPa]; sigVeff [kPa]; c [kPa]; phi [°];
 * m, r, k: exponent, E50,ref/Eoed,ref and Eur,ref/E50,ref; ocr: optional, for the checks only.
 * @param {{EsMPa:number, sigVeff:number, c:number, phi:number, m:number, r:number, k:number, ocr?:number|null}} input
 */
export function hsChain({ EsMPa, sigVeff, c, phi, m, r, k, ocr = null }){
  const a = cCotPhi(c, phi);
  const ratioV = Math.max((sigVeff + a) / (HS_PREF + a), 0.05);
  const Eoed_i = roundKpa(EsMPa * 1000);
  const Eoed_ref = roundKpa(Eoed_i / Math.pow(ratioV, m));
  const E50_ref = roundKpa(r * Eoed_ref);
  const Eur_ref = roundKpa(k * E50_ref);
  const K0nc = 1 - Math.sin(phi * Math.PI / 180);
  const K0 = ocr != null && ocr > 1 ? k0FromOcr(K0nc, ocr) : K0nc;
  // σ'3 is the minor principal stress (PLAXIS MM 2024.1 p. 68): σ'3 = min(K0, 1)·σ'v0
  const f3 = Math.pow((Math.min(K0, 1) * sigVeff + a) / (HS_PREF + a), m);
  return {
    a, ratioV, Eoed_i, Eoed_ref, E50_ref, Eur_ref, K0nc, K0, f3,
    E50_i: roundKpa(E50_ref * f3),
    Eur_i: roundKpa(Eur_ref * f3),
    eoedOverE50: E50_ref > 0 ? Eoed_ref / E50_ref : null
  };
}

/* ── Tabel 13 (Richtlijnen beschoeiingen 2022, bijlage 4, p. 35) ───────
   E NC and E OC [MPa] per Tabel 3 row; Mohr-Coulomb only. */
/** @type {Record<string, {nc:number[], oc?:number[]}>} */
export const TABLE13 = {
  'grind, matig': { nc: [40, 60] },
  'grind, dicht': { nc: [60, 100] },
  'grind (kh), matig': { nc: [30, 50] },
  'grind (kh), dicht': { nc: [50, 90] },
  'zand, los': { nc: [6, 12] },
  'zand, matig': { nc: [12, 30] },
  'zand, dicht': { nc: [30, 45] },
  'zand, zeer dicht': { nc: [45, 75], oc: [90, 150] },
  'zand (lh), los': { nc: [6, 12] },
  'zand (lh), matig': { nc: [12, 30] },
  'zand (lh), dicht': { nc: [30, 45] },
  'zand (lh), z.dicht': { nc: [45, 60], oc: [90, 120] },
  'leem, weinig vast': { nc: [1, 2] },
  'leem, matig vast': { nc: [2, 5] },
  'leem, vrij vast': { nc: [5, 10] },
  'leem, vast': { nc: [10, 15] },
  'leem (zh), weinig vast': { nc: [2, 3] },
  'leem (zh), matig vast': { nc: [3, 6] },
  'leem (zh), vrij vast': { nc: [6, 12] },
  'leem (zh), vast': { nc: [12, 16] },
  'klei, weinig vast': { nc: [1, 2] },
  'klei, matig vast': { nc: [2, 5] },
  'klei, vrij vast': { nc: [5, 10], oc: [10, 20] },
  'klei, vast': { nc: [10, 15], oc: [20, 30] },
  'klei (zh), weinig vast': { nc: [2, 3] },
  'klei (zh), matig vast': { nc: [3, 6] },
  'klei (zh), vrij vast': { nc: [6, 12], oc: [12, 24] },
  'klei (zh), vast': { nc: [12, 16], oc: [24, 32] },
  'veen, weinig vast': { nc: [0.6, 1.4] },
  'veen, matig vast': { nc: [1.4, 2.6] },
  'veen, vast': { nc: [2.6, 4] }
};

/** Lowest qc of the Tabel 3 group of a row; below it Tabel 3 gives no strength. */
/** @param {Table3Row} row @param {Table3Row[]} catalogue */
export function table3GroupMinQc(row, catalogue){
  return Math.min(...catalogue.filter((r) => r.grp === row.grp).map((r) => r.qcMin));
}

/** Tabel 3 row of a layer at its qc, or null (no Tabel 3 subtype, or qc below the group). */
/** @param {string|undefined} subtype @param {number} qc @param {Table3Row[]} catalogue */
export function table3RowFor(subtype, qc, catalogue){
  const row = catalogue.find((r) => r.subtype === subtype);
  if(!row) return null;
  if(qc < table3GroupMinQc(row, catalogue)) return null;
  return row;
}

/** E NC [MPa] of Tabel 13 at qc: linear in the class (qc,min → lower, qc,max → upper bound);
    open class: proportional to qc from the lower bound, capped at the upper bound;
    qc outside the class of the row: the nearest bound. kind 'oc' interpolates the E OC band.
    @param {Table3Row|null} row @param {number} qc @param {'nc'|'oc'} [kind] */
export function table13E(row, qc, kind = 'nc'){
  const t = row && TABLE13[row.subtype];
  const bandMPa = t && (kind === 'oc' ? t.oc : t.nc);
  if(!row || !bandMPa) return null;
  const [lo, hi] = bandMPa;
  const open = !(row.qcMax < OPEN_QC_MAX);
  const q = Math.max(qc, row.qcMin);
  if(open) return Math.min(lo * q / row.qcMin, hi);
  const qq = Math.min(q, row.qcMax);
  return lo + (qq - row.qcMin) / (row.qcMax - row.qcMin) * (hi - lo);
}

/** Mohr-Coulomb E [kPa]: Tabel 13 E OC for an overconsolidated layer whose row has an OC band
    (Richtlijnen beschoeiingen 2022, bijlage 4), else E NC; outside Tabel 3 E' = (26/35)·Eoed,i.
    @param {{row:Table3Row|null, qc:number, ocr?:number|null, Eoed_i:number}} input */
export function mohrCoulombE({ row, qc, ocr = null, Eoed_i }){
  const E_el = elasticFromOedometer(Eoed_i);
  const t = row ? TABLE13[row.subtype] : null;
  if(!row || !t) return { E: E_el, source: "E'", band: null, E_el };
  const kind = ocr != null && ocr > 1 && t.oc ? 'oc' : 'nc';
  const E = roundKpa(/** @type {number} */ (table13E(row, qc, kind)) * 1000);
  return { E, source: kind === 'oc' ? 'Table 13, E OC' : 'Table 13, E NC', band: kind === 'oc' ? t.oc : t.nc, E_el };
}

/** Elastic conversion of the oedometer modulus, ν = 0,3: E' = (26/35)·Eoed. */
/** @param {number} Eoed */
export function elasticFromOedometer(Eoed){
  return roundKpa(Eoed * 26 / 35);
}

/* ── Checks ──────────────────────────────────────────────────────────── */
const ALPHA_BOUNDS = [0.7, 2, 2.5, 5, 10, 50];

/** α class boundaries within 10 % of qc where Es jumps; returns [{bound, EsBelow, EsAbove}] at qc. */
/** @param {EsInput} input */
export function alphaBoundariesNear(input){
  const qc = +input.qc;
  const out = [];
  for(const b of ALPHA_BOUNDS){
    if(Math.abs(qc - b) > 0.1 * b) continue;
    const below = sb260Es({ ...input, qc: b * (1 - 1e-9) }).alpha;
    const above = sb260Es({ ...input, qc: b }).alpha;
    if(Math.abs(above - below) / Math.max(above, below) < 0.01) continue;
    out.push({ bound: b, EsBelow: below * qc, EsAbove: above * qc });
  }
  return out;
}
