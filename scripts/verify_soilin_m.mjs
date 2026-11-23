#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Verification of the SCIA SOILIN coefficient m (stratigraphy/soilin-m.js) and of the E_def
// conversion of Stage 4 (model-params/hs-params.js):
//   [1] every row of the ČSN 73 1001 m table of the SCIA Engineer 25 help (Soilin: Subsoil in the
//       3D model) reached by its madep-cp soil class: fine soil 0.1 / 0.2 around E_def = 4 MPa,
//       sand and gravel without fines 0.2 below / 0.3 above the groundwater level, with fines 0.3;
//       a mixed unit takes the smallest m; the engineer's table value wins, any other is ignored
//   [2] β = (1+ν)(1−2ν)/(1−ν) of hs-params equals β = 1 − 2ν²/(1−ν) of the SCIA Engineer 25 help
//       (Defining a new geologic profile, Czech standard) for every ν default, and
//       E_def = β·E_oed,i on hsParams itself; the
//       ČSN anchors ν = 0.40 → β = 0.467, 0.35 → 0.623, 0.30 → 0.743, 0.28 → 0.782
//   [3] hand case (the SOILIN input of a project worked by hand): fine soil E_def 2.8 MPa → 0.1
//       unless the engineer sets 0.2 for an over-consolidated crust
//   [4] E_def of a unit by the characteristic choice (weighted mean or smallest member value),
//       tested against 4 MPa unrounded: 3,96 MPa is fine soil of the first group (0.1) although
//       it shows as 4,0 at one decimal; written to the N/m²

import { soilinCoefficientM, csnGroupOf, CSN_M_VALUES } from '../src/lib/cpt-app/stratigraphy/soilin-m.js';
import { MC_NU_BY_SUBTYPE, MC_NU_BY_TYPE } from '../src/lib/cpt-app/model-params/soil-defaults.js';
import { hsParams } from '../src/lib/cpt-app/model-params/hs-params.js';
import { buildSoilinReportPayload, soilinEdefMPa } from '../src/lib/cpt-app/stratigraphy/soilin-report.js';
import { deriveUnitProperties } from '../src/lib/cpt-app/stratigraphy/units.js';

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) console.log(`  ok  ${label}`);
  else {
    failures += 1;
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const one = (type, subtype, EdefMPa, belowWater, override = null) =>
  soilinCoefficientM({ members: [{ type, subtype, belowWater }], EdefMPa, override });

console.log('\n[1] ČSN 73 1001 m table (SCIA Engineer 25 help)');
check('table values', CSN_M_VALUES.join() === '0.1,0.2,0.3,0.4,0.5');
for (const sub of ['klei, weinig vast', 'klei (zh), vast', 'leem, matig vast', 'leem (zh), vrij vast', 'veen, vast']) {
  check(`${sub}: fine soil, E_def 3.9 MPa → 0.1`, one('Clay', sub, 3.9, true).m === 0.1);
  check(`${sub}: fine soil, E_def 4.0 MPa → 0.2 (limit is strict)`, one('Clay', sub, 4.0, true).m === 0.2);
}
for (const type of ['Peat / organic', 'Soft clay', 'Clay', 'Sandy clay', 'Silty sand']) {
  check(`${type} without subtype: fine soil`, csnGroupOf(type, '') === 'F');
}
for (const [type, sub] of [['Sand', 'zand, los'], ['Sand', 'zand, zeer dicht'], ['Gravel', 'grind, dicht'], ['Sand', ''], ['Gravel', '']]) {
  check(`${sub || type}: S1/S2/G1/G2 below the groundwater → 0.2`, one(type, sub, 30, true).m === 0.2);
  check(`${sub || type}: S1/S2/G1/G2 above the groundwater → 0.3`, one(type, sub, 30, false).m === 0.3);
}
for (const [type, sub] of [['Silty sand', 'zand (lh), los'], ['Sand', 'zand (lh), z.dicht'], ['Gravel', 'grind (kh), matig']]) {
  check(`${sub}: S3–S5 / G3–G5 → 0.3 above and below the groundwater`, one(type, sub, 3, true).m === 0.3 && one(type, sub, 3, false).m === 0.3);
}
const mixed = soilinCoefficientM({
  members: [
    { type: 'Sand', subtype: 'zand, matig', belowWater: false },
    { type: 'Sand', subtype: 'zand, matig', belowWater: true }
  ],
  EdefMPa: 20
});
check('a unit partly below the groundwater takes 0.2', mixed.m === 0.2 && mixed.regel.includes('onder de grondwaterstand'));
const mixedFamily = soilinCoefficientM({
  members: [
    { type: 'Sand', subtype: 'zand (lh), los', belowWater: false },
    { type: 'Clay', subtype: 'klei, weinig vast', belowWater: false }
  ],
  EdefMPa: 3
});
check('a mixed unit takes the smallest m of its members', mixedFamily.m === 0.1);
check('the engineer’s table value wins', one('Clay', 'klei, vast', 2, true, { m: 0.4, reden: 'R6' }).m === 0.4);
check('an override outside the table is ignored', one('Clay', 'klei, vast', 2, true, { m: 0.25, reden: 'x' }).m === 0.1);
check('no E_def → no m', one('Clay', 'klei, vast', null, true).m === null);

console.log('\n[2] β and E_def (Stage 4)');
const betaApp = (nu) => ((1 + nu) * (1 - 2 * nu)) / (1 - nu);
const betaCz = (nu) => 1 - (2 * nu * nu) / (1 - nu);
const nus = [...new Set([...Object.values(MC_NU_BY_SUBTYPE), ...Object.values(MC_NU_BY_TYPE)])];
check(`(1+ν)(1−2ν)/(1−ν) = 1 − 2ν²/(1−ν) for every ν default (${nus.length})`, nus.every((nu) => Math.abs(betaApp(nu) - betaCz(nu)) < 1e-12));
const anchors = [[0.4, 0.467], [0.35, 0.623], [0.3, 0.743], [0.28, 0.782], [0.2, 0.9]];
check('ČSN anchors ν → β (3 decimals)', anchors.every(([nu, b]) => +betaCz(nu).toFixed(3) === b), anchors.map(([nu]) => betaCz(nu).toFixed(3)).join(', '));
const ctx = { alphaMethod: 'A', stiffMethod: 'A', elev: 10, wt: 2, assumedRf: 2 };
const layer = { top: 1, bot: 3, type: 'Clay', subtype: 'klei, weinig vast', avgQc: 0.8, avgRf: 4, g: 17, gs: 18, phi: 22, c: 2, cu: 40, ovr: {} };
const hs = hsParams(layer, ctx);
check('hsParams: β from ν = 0.40 is 0.467', hs.nu === 0.4 && hs.beta === 0.467);
check('hsParams: E_def = β·E_oed,i', hs.Edef === +(hs.beta * hs.Eoed_i).toFixed(0), `${hs.Edef} vs ${hs.beta}×${hs.Eoed_i}`);
check('hsParams keeps the HS stress exponent (1.0 cohesive)', hs.m === 1);

console.log('\n[3] hand case: SOILIN input of a worked project');
check('fine soil E_def 2.8 MPa: derived 0.1', one('Clay', 'klei, vast', 2.8, false).m === 0.1);
check('same, crust over-consolidated by the engineer: 0.2', one('Clay', 'klei, vast', 2.8, false, { m: 0.2, reden: 'overgeconsolideerde korst' }).m === 0.2);

console.log('\n[4] E_def by the characteristic choice, unrounded against 4 MPa');
{
  // two members of one clay unit with E_def 3 920 kPa (2 m) and 4 040 kPa (1 m): weighted mean
  // 3 960 kPa (3,96 MPa, "4,0" at one decimal), smallest 3 920 kPa
  const lookup = new Map([
    ['0:0', { layerIdx: 0, type: 'Clay', subtype: 'klei, matig vast', thk: 2, topTaw: 10, botTaw: 8, g: 18, gs: 18 }],
    ['1:0', { layerIdx: 0, type: 'Clay', subtype: 'klei, matig vast', thk: 1, topTaw: 10, botTaw: 9, g: 18, gs: 18 }]
  ]);
  const hsOf = { '0:0': 3920, '1:0': 4040 };
  const paramsFor = (c, l) => ({ hs: { Edef: hsOf[`${c}:${l}`], Eoed_i: 0, Eoed_ref: 0, E50_ref: 0, Eur_ref: 0, Emc: 0, nu: 0.35, beta: 0.623, psi: 0, m: 1 }, kh: null });
  const members = [{ cptIdx: 0, layerIdx: 0 }, { cptIdx: 1, layerIdx: 0 }];
  const payloadFor = (characteristic) => {
    const props = deriveUnitProperties(members, lookup, paramsFor, { characteristic });
    const derived = {
      settings: { characteristic },
      profiles: { cpts: [0, 1].map((i) => ({ cptIdx: i, id: `S${i + 1}`, elev: 10, wt: 0, dist: i * 5, layers: [{ ...lookup.get(`${i}:0`), layerIdx: 0 }] })) },
      units: [{ id: 'u1', letter: 'A', name: 'A — klei', color: '#fff', ...props }]
    };
    return buildSoilinReportPayload(derived, {});
  };
  const unitOf = (characteristic) => deriveUnitProperties(members, lookup, paramsFor, { characteristic });
  check('weighted mean unrounded: 3,96 MPa', Math.abs(soilinEdefMPa(unitOf('wmean'), 'wmean') - 3.96) < 1e-12);
  check('lower bound: the smallest member, 3,92 MPa', soilinEdefMPa(unitOf('min'), 'min') === 3.92);
  const wmean = payloadFor('wmean').units[0];
  check('wmean: E_def written 3,96 MPa (to the N/m²), not 4,0', wmean.EdefMPa === 3.96, String(wmean.EdefMPa));
  check('wmean: 3,96 MPa < 4 MPa → m = 0,1 (first group)', wmean.m === 0.1 && wmean.mRule.includes('E_def = 3,960 MPa < 4 MPa'), wmean.mRule);
  const min = payloadFor('min').units[0];
  check('min: E_def written 3,92 MPa, m = 0,1', min.EdefMPa === 3.92 && min.m === 0.1, JSON.stringify(min));
  check('at 4,000 MPa exactly: m = 0,2', one('Clay', 'klei, vast', 4, true).m === 0.2 && one('Clay', 'klei, vast', 3.9995, true).m === 0.1);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll SOILIN m checks passed.');
process.exit(failures ? 1 : 0);
