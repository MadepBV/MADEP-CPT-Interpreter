// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// SCIA Engineer SOILIN report: payload builder + localStorage hand-off.
//
// SOILIN's geological model is entered per borehole, and the *layer order
// must be identical in every borehole* — where a unit is locally absent it
// is entered with thickness 0. This module builds exactly that: for every
// CPT a borehole table listing ALL soil units in stratigraphic order with
// the local thickness (0.00 where the unit pinches out) and the unit's
// derived SOILIN parameters: E_def [MN/m²], ν, γ_dry, γ_sat and m.
//
// E_def = β·E_oed,i with β = 1 − 2ν²/(1 − ν) = (1 + ν)(1 − 2ν)/(1 − ν) (Stage 4, hs-params.js),
// the Czech convention of SOILIN [CZ]; per unit the weighted mean or the smallest member value
// (settings.characteristic), unrounded for the m test, to the N/m² in the payload. m is SOILIN's coefficient of structural strength of
// ČSN 73 1001 [CZ] (soilin-m.js) — not the Hardening Soil stress exponent, which stays in the
// unit params (`mHS` here, PowerM in the PLAXIS export).
//
// The payload is rendered by the /report/soilin route (print → PDF), using
// the same storage hand-off pattern as the Stage 7 report.

import { soilinCoefficientM } from './soilin-m.js';

export const SOILIN_REPORT_STORAGE_PREFIX = 'soilin-report:';
export const SOILIN_REPORT_VERSION = 1;

const round = (v, d) => (v == null || !Number.isFinite(v) ? null : +(+v).toFixed(d));

/**
 * The unit's E_def for SOILIN [MPa], unrounded: the characteristic choice of the stratigraphy
 * (settings.characteristic: 'wmean' thickness-weighted mean, 'min' smallest member value) over
 * the members' E_def = β·E_oed,i. The ČSN m test takes this value; it is rounded only where it is
 * written (whole N/m², the storage of the db4 format, scia-db4.js).
 */
export function soilinEdefMPa(unit, characteristic) {
  const e = unit.params?.EdefExact;
  if (!e) return null;
  const v = characteristic === 'min' ? e.min : e.wmean;
  return v == null || !Number.isFinite(v) ? null : v / 1000;
}

/**
 * SOILIN coefficient m (ČSN 73 1001, soilin-m.js) of every unit of the view model, in unit order.
 * @returns {Array<{m:number|null, regel:string, handmatig:boolean, bron:string}>}
 */
export function soilinMOfUnits(derived) {
  // Every CPT layer of the profiles, with whether it reaches below the groundwater level of its
  // CPT (no groundwater level known → taken as below: the smaller m).
  const layerInfo = new Map();
  derived.profiles.cpts.forEach((c) => {
    const waterTaw = c.wt == null || !Number.isFinite(c.wt) ? null : c.elev - c.wt;
    c.layers.forEach((l) => {
      layerInfo.set(`${c.cptIdx}:${l.layerIdx}`, {
        type: l.type,
        subtype: l.subtype,
        belowWater: waterTaw == null || l.botTaw < waterTaw
      });
    });
  });

  return derived.units.map((u) => {
    const EdefMPa = soilinEdefMPa(u, derived.settings.characteristic);
    const members = u.members.map((mem) => layerInfo.get(`${mem.cptIdx}:${mem.layerIdx}`)).filter(Boolean);
    return soilinCoefficientM({ members, EdefMPa, override: u.soilinM || null });
  });
}

/**
 * @param {object} derived  stratigraphy store view model (fresh, not stale)
 * @param {{projectName?: string, generatedAt?: string}} meta
 */
export function buildSoilinReportPayload(derived, meta = {}) {
  const mOf = soilinMOfUnits(derived);
  const units = derived.units.map((u, ui) => {
    // whole N/m², as the db4 stores it (scia-db4.js)
    const EdefMPa = round(soilinEdefMPa(u, derived.settings.characteristic), 6);
    const csn = mOf[ui];
    return {
      // the SCIA layer name: the unit's code when the engineer gave one, else its letter
      letter: u.letter,
      name: u.name,
      type: u.type,
      subtype: u.subtype || u.type,
      color: u.color,
      // SOILIN layer parameters, unit-level (same values in every borehole —
      // that is the point of correlating the layers into shared units).
      // E_def by the characteristic choice; ν and the unit weights are weighted means.
      EdefMPa,
      nu: u.params ? round(u.params.nu.wmean, 2) : null,
      beta: u.params ? round(u.params.beta.wmean, 3) : null,
      gammaDry: round(u.characteristic.g, 1),
      gammaSat: round(u.characteristic.gs, 1),
      // SOILIN m: ČSN 73 1001 coefficient of structural strength, with the rule that gave it.
      m: csn.m,
      mRule: csn.regel,
      mManual: csn.handmatig,
      // Hardening Soil stress exponent of Stage 4 (PLAXIS), for reference only.
      mHS: u.params ? round(u.params.m, 2) : null
    };
  });

  const unitByMember = new Map();
  derived.units.forEach((u, ui) => {
    u.members.forEach((m) => unitByMember.set(`${m.cptIdx}:${m.layerIdx}`, ui));
  });

  const boreholes = derived.profiles.cpts.map((cpt) => {
    // Local thickness per unit (a unit may own several stacked layers here).
    const thickness = new Array(units.length).fill(0);
    cpt.layers.forEach((l) => {
      const ui = unitByMember.get(`${cpt.cptIdx}:${l.layerIdx}`);
      if (ui != null) thickness[ui] += l.thk;
    });
    return {
      id: cpt.id,
      elev: round(cpt.elev, 2),
      dist: round(cpt.dist, 1),
      waterDepth: cpt.wt ?? null,
      // SOILIN rejects zero-thickness layers, but the layer order must be
      // identical in every borehole — locally absent units are entered with
      // a nominal 0.01 m.
      rows: units.map((u, ui) => ({
        unit: ui,
        absent: thickness[ui] === 0,
        thickness: thickness[ui] === 0 ? 0.01 : round(thickness[ui], 2)
      }))
    };
  });

  return {
    version: SOILIN_REPORT_VERSION,
    kind: 'soilin',
    generatedAt: meta.generatedAt || '',
    project: { name: meta.projectName || 'CPT Project' },
    characteristic: derived.settings.characteristic,
    units,
    boreholes
  };
}

// ── storage hand-off (same pattern as report-storage.js) ──────────────────

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isSoilinPayload(payload) {
  return (
    isPlainObject(payload) &&
    payload.version === SOILIN_REPORT_VERSION &&
    payload.kind === 'soilin' &&
    isPlainObject(payload.project) &&
    Array.isArray(payload.units) &&
    Array.isArray(payload.boreholes) &&
    payload.boreholes.every((b) => isPlainObject(b) && Array.isArray(b.rows) && b.rows.length === payload.units.length)
  );
}

export function saveSoilinPayload(storage, payload) {
  if (!storage || !isSoilinPayload(payload)) return '';
  const key = `${SOILIN_REPORT_STORAGE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  storage.setItem(key, JSON.stringify(payload));
  // Keep only the latest payload around.
  const staleKeys = [];
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i);
    if (k && k.startsWith(SOILIN_REPORT_STORAGE_PREFIX) && k !== key) staleKeys.push(k);
  }
  staleKeys.forEach((k) => storage.removeItem(k));
  return key;
}

export function loadSoilinPayload(storage, key) {
  if (!storage || !key) return null;
  try {
    const payload = JSON.parse(storage.getItem(key) || 'null');
    return isSoilinPayload(payload) ? payload : null;
  } catch {
    return null;
  }
}
