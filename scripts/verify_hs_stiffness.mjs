#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Worked examples V1–V13 of the CPT → Hardening Soil stiffness standard, and V2p, V12p, V14p
// with the layer option plastic (class 6) (the reference calculation of the standard of
// 2026-12-17, independently checked; sources: SB 260 v3.0 §31-6.4.10.1 tabel 31-6-5, PLAXIS
// Material Models Manual 2024.1 eq. [152], BGGG TA20 (2018) p. 92, TA02 (2011) p. 83,
// TA16 (2015) p. 75, Richtlijnen beschoeiingen 2022 Tabels 3 and 13).
// Expected values are copied from that reference and never adjusted to the code. Moduli to 1 kPa, σ'v0 to 0.001 kPa.

import { CAT } from '../src/lib/cpt-app/eurocode-tabel3.js';
import {
	clampOcValue,
	elasticFromOedometer,
	hsChain,
	mohrCoulombE,
	ocExportPair,
	ocrAt,
	roundKpa,
	sb260Es,
	stiffnessClass,
	table13E,
	table3RowFor,
	verticalStressAt
} from '../src/lib/cpt-app/model-params/hs-stiffness.js';
import { stressAt } from '../src/lib/cpt-app/model-params/stress.js';
import { workingLayers } from '../src/lib/cpt-app/model-params/working-layers.js';
import { migrateLoadedCpt, v060StageSixEmc, v060StageSixNu } from '../src/lib/cpt-app/model-params/legacy-load.js';
import { syncMaterials } from '../src/lib/cpt-app/seepslope/model/sync-soil-model.js';
import { buildPlaxisUnitCommands } from '../src/lib/cpt-app/stratigraphy/exports.js';
import { buildSublayerProfile, effectiveVerticalStressAtDepth, eoedAtStress } from '../src/lib/cpt-app/stage6-engineering.js';

// case: [subtype, qc MPa, top, bot, water table, options]
// above: Tabel 3 rows of the overlying layers [subtype, top, bot]
const CASES = {
	V1: ['zand, matig', 8.0, 4, 8, 2.0, {}],
	V2: ['klei, matig vast', 1.2, 2, 6, 1.0, {}],
	V3: ['leem, matig vast', 1.5, 1, 5, 2.0, {}],
	V4: ['zand (lh), matig', 6.0, 3, 7, 1.5, { transitionConfirmed: true }],
	V4b: ['zand (lh), matig', 6.0, 3, 7, 1.5, { transitionConfirmed: false }],
	V5: ['veen, matig vast', 0.6, 2, 4, 0.5, {}],
	V6: ['klei (zh), vrij vast', 3.0, 6, 10, 2.0, { transitionConfirmed: true }],
	V6b: ['klei (zh), vrij vast', 3.0, 6, 10, 2.0, { transitionConfirmed: false }],
	V7: ['zand, dicht', 12.5, 8, 12, 3.0, {}],
	V8: ['klei, weinig vast', 0.5, 3, 7, 1.0, { above: [['zand, los', 0, 3]] }],
	V9: ['leem, vrij vast', 2.5, 1, 3, 6.0, {}],
	V10: ['grind, matig', 15.0, 5, 9, 2.0, { above: [['zand, matig', 0, 5]] }],
	V11: ['zand, zeer dicht', 60.0, 10, 14, 2.0, {}],
	V12: ['klei, vrij vast', 2.0, 4, 8, 1.0, {}],
	V13: ['leem (zh), vast', 5.0, 2, 4, 3.0, { transitionConfirmed: true }],
	V2p: ['klei, matig vast', 1.2, 2, 6, 1.0, { plastic: true }],
	V12p: ['klei, vrij vast', 2.0, 4, 8, 1.0, { plastic: true }],
	V14p: ['klei, vrij vast', 3.0, 6, 10, 2.0, { plastic: true }]
};

// reference table (σ'v0, α, a, m, Eoed,i, Eoed,ref, E50,ref, Eur,ref, E50,i, Eur,i, E T13, E');
// from uitvoer.json of the reference calculation of 2026-12-17 ("voorbeelden" and "klasse6")
const EXPECTED = {
	V1: [70.76, 4, 0, 0.5, 32000, 38041, 38041, 114123, 22627, 67882, 24000, 23771],
	V2: [38.57, 3, 10.99, 0.7, 3600, 6330, 9495, 37980, 4348, 17392, 2600, 2674],
	V3: [44.19, 3, 4.95, 0.65, 4500, 7369, 11054, 44216, 5168, 20673, 3500, 3343],
	V4: [57.665, 3, 0, 0.5, 18000, 23704, 23704, 71112, 13301, 39902, 18000, 13371],
	V4b: [57.665, 3, 0, 0.5, 18000, 23704, 23704, 71112, 13301, 39902, 18000, 13371],
	V5: [11.475, 1.5, 18.66, 0.9, 900, 3090, 6180, 30900, 1640, 8198, 1640, 669],
	V6: [85.14, 2.333, 19.801, 0.7, 7000, 7680, 11520, 46080, 8148, 32592, 9000, 5200],
	V6b: [85.14, 1.5, 19.801, 0.7, 4500, 4937, 7406, 29624, 5238, 20953, 9000, 3343],
	V7: [125.33, 3.6, 0, 0.5, 45000, 40196, 40196, 120588, 30853, 92559, 37500, 33429],
	V8: [44.76, 4, 5.495, 1.0, 2000, 4198, 8396, 41980, 2781, 13906, 1167, 1486],
	V9: [38.0, 1.5, 9.9, 0.65, 3750, 6434, 9651, 38604, 4473, 17892, 6250, 2786],
	V10: [81.95, 3.333, 0, 0.5, 50000, 55233, 55233, 165699, 32651, 97952, 50000, 37143],
	V11: [137.9, 2.0, 0, 0.5, 120000, 102188, 102188, 306564, 78361, 235084, 75000, 89143],
	V12: [58.95, 1.5, 21.98, 0.7, 3000, 3998, 5997, 23988, 3682, 14729, 5000, 2229],
	V13: [60.0, 3, 17.156, 0.65, 15000, 19679, 29519, 118076, 17367, 69466, 15000, 11143],
	V2p: [38.57, 3, 10.99, 0.8, 3600, 6862, 13724, 68620, 5621, 28106, 2600, 2674],
	V12p: [58.95, 2, 21.98, 0.8, 4000, 5554, 11108, 55540, 6361, 31806, 5000, 2971],
	V14p: [85.14, 2, 21.98, 0.8, 6000, 6657, 13314, 66570, 9310, 46551, 7500, 4457]
};

const FIELDS = ['sigVeff', 'alpha', 'a', 'm', 'Eoed_i', 'Eoed_ref', 'E50_ref', 'Eur_ref', 'E50_i', 'Eur_i', 'E_T13', 'E_el'];
const TOL = { sigVeff: 0.0005, alpha: 0.0005, a: 0.0005, m: 1e-9 };

function row(subtype){
	const r = CAT.find((x) => x.subtype === subtype);
	if(!r) throw new Error(`Tabel 3 row not found: ${subtype}`);
	return r;
}

function run(name){
	const [subtype, qc, top, bot, wt, opts] = CASES[name];
	const r = row(subtype);
	const layers = [...(opts.above || []).map(([s, t, b]) => ({ top: t, bot: b, g: row(s).g, gs: row(s).gs })),
		{ top, bot, g: r.g, gs: r.gs }];
	const { sigVeff } = verticalStressAt((top + bot) / 2, wt, layers);
	const es = sb260Es({ type: r.type, subtype, qc, plastic: !!opts.plastic, transitionConfirmed: !!opts.transitionConfirmed });
	const cls = stiffnessClass(r.type, subtype, !!opts.plastic);
	const hs = hsChain({ EsMPa: es.Es, sigVeff, c: r.c, phi: r.phi, m: cls.m, r: cls.r, k: cls.k });
	const t13 = table13E(table3RowFor(subtype, qc, CAT), qc);
	return {
		sigVeff, alpha: es.alpha, a: hs.a, m: cls.m,
		Eoed_i: hs.Eoed_i, Eoed_ref: hs.Eoed_ref, E50_ref: hs.E50_ref, Eur_ref: hs.Eur_ref,
		E50_i: hs.E50_i, Eur_i: hs.Eur_i,
		E_T13: roundKpa(t13 * 1000), E_el: elasticFromOedometer(hs.Eoed_i)
	};
}

let pass = 0;
let fail = 0;
function check(label, got, want, tol = 0){
	const ok = Math.abs(got - want) <= tol;
	if(ok) pass += 1;
	else{
		fail += 1;
		console.log(`FAIL ${label}: got ${got}, expected ${want}`);
	}
}

for(const name of Object.keys(CASES)){
	const got = run(name);
	FIELDS.forEach((f, i) => check(`${name} ${f}`, got[f], EXPECTED[name][i], TOL[f] ?? 0));
}

// Overconsolidated branch (V6, klei (zh) vrij vast, with confirmation): E50 at initial stress for
// OCR 1.5 / 2 / 3 with K0 = (1 − sin φ')·√OCR (NBN EN 1997-1 §9.5.2(3) eq. (9.1)) and
// σ'3 = min(K0, 1)·σ'v0 (σ'3 the minor principal stress, PLAXIS MM 2024.1 p. 68). These replace the
// earlier vectors 9 358 / 10 505 / 12 652 kPa, which used K0 from PLAXIS eq. [68]; values from an
// independent check. Eur at initial stress from Eur,ref = 4·E50,ref = 46 080 kPa (class 4, standard of
// 2026-12-17), same σ'3: 36 244 / 39 203 / 42 000 kPa.
const V6_OC = { 1.5: 9061, 2.0: 9801, 3.0: 10500 };
const V6_OC_EUR = { 1.5: 36244, 2.0: 39203, 3.0: 42000 };
{
	const r = row('klei (zh), vrij vast');
	const { sigVeff } = verticalStressAt(8, 2.0, [{ top: 6, bot: 10, g: r.g, gs: r.gs }]);
	const es = sb260Es({ type: r.type, subtype: r.subtype, qc: 3.0, transitionConfirmed: true });
	const cls = stiffnessClass(r.type, r.subtype);
	for(const [ocrTxt, e50i] of Object.entries(V6_OC)){
		const ocr = +ocrTxt;
		const hs = hsChain({ EsMPa: es.Es, sigVeff, c: r.c, phi: r.phi, m: cls.m, r: cls.r, k: cls.k, ocr });
		check(`V6 OCR ${ocr} E50_i`, hs.E50_i, e50i);
		check(`V6 OCR ${ocr} Eur_i`, hs.Eur_i, V6_OC_EUR[ocrTxt]);
		check(`V6 OCR ${ocr} Eoed_ref unchanged`, hs.Eoed_ref, 7680);
	}
	// POP gives OCR = (σ'v0 + POP)/σ'v0 at mid-layer: POP = σ'v0 must equal OCR 2
	const ocrPop = ocrAt({ kind: 'POP', value: sigVeff }, sigVeff);
	check('POP = sigma_v0 -> OCR 2', ocrPop, 2, 1e-12);
	// Mohr-Coulomb E: for an overconsolidated layer the E OC band of Tabel 13 applies (Richtlijnen
	// beschoeiingen 2022, bijlage 4), 12–24 MPa for this row; 18 000 kPa is derived from that band with the
	// interpolation: 12 + (3 − 2)/(4 − 2)·(24 − 12) = 18 MPa.
	const t3 = table3RowFor(r.subtype, 3.0, CAT);
	const mcOc = mohrCoulombE({ row: t3, qc: 3.0, ocr: 2.0, Eoed_i: 7000 });
	check('V6 OCR 2 MC E (Table 13 E OC)', mcOc.E, 18000);
	check('V6 OCR 2 MC source is E OC', mcOc.source === 'Table 13, E OC' ? 1 : 0, 1);
	check('V6 NC MC E (Table 13 E NC)', mohrCoulombE({ row: t3, qc: 3.0, ocr: null, Eoed_i: 7000 }).E, 9000);
	// a row without an E OC band keeps E NC (V2, klei matig vast)
	const t2 = table3RowFor('klei, matig vast', 1.2, CAT);
	check('V2 OCR 2 MC E stays E NC', mohrCoulombE({ row: t2, qc: 1.2, ocr: 2.0, Eoed_i: 3600 }).E, 2600);
}

// Water table above the surface (not covered by the reference table; mechanics): free water adds γw·|wt| to σv0,
// so σ'v0 = (γsat − γw)·z. wt = −1 m, γsat 18, z = 2 m → (18 − 9.81)·2 = 16.38 kPa.
check('ponded water: sigma_v0_eff', verticalStressAt(2, -1, [{ top: 0, bot: 4, g: 17, gs: 18 }]).sigVeff, 16.38, 1e-9);

// Ponded water carried consistently: water table 2 m above the surface, one sand layer 0–6 m (γsat 20).
// The HS chain converts Eoed,i at σ'v0 = (γsat − γw)·3 to Eoed,ref; Stage 6 must read Eoed back at the
// same σ'v0, so Eoed(mid) / Eoed,i = 1.0 (to the 1 kPa rounding of Eoed,ref). Stage 2 stressAt agrees.
{
	const wt = -2;
	const lay = { top: 0, bot: 6, g: 18, gs: 20, phi: 30, c: 0 };
	const sv = verticalStressAt(3, wt, [lay]).sigVeff;
	check('ponded water: chain sigma_v0_eff = (20 − 9.81)·3', sv, (20 - 9.81) * 3, 1e-9);
	const hs = hsChain({ EsMPa: 32, sigVeff: sv, c: 0, phi: 30, m: 0.5, r: 1, k: 3 });
	const stage6Layer = { ...lay, m: 0.5, Eoed_ref: hs.Eoed_ref };
	const s6 = effectiveVerticalStressAtDepth([stage6Layer], 3, wt).sigmaEff;
	check('ponded water: Stage 6 sigma_eff at mid-layer = chain', s6, sv, 1e-9);
	check('ponded water: Stage 6 Eoed(mid) / Eoed,i = 1.0', eoedAtStress(stage6Layer, s6) / hs.Eoed_i, 1, 2e-5);
	const seg = buildSublayerProfile([stage6Layer], { dz: 0.5, totalStressWt: wt, poreWt: wt }).find((x) => Math.abs(x.zMid - 2.75) < 1e-9);
	check('ponded water: Stage 6 sublayer profile sigma_eff = chain', seg.sigmaEff, verticalStressAt(2.75, wt, [lay]).sigVeff, 1e-9);
	check('ponded water: Stage 2 stressAt sigma_eff = chain', stressAt({ wt }, 3, 20, 18).sigVeff, sv, 1e-9);
}

// Stage 6 (Seep/Slope) materials follow Stage 4 after the import: Mohr-Coulomb E, ν and OCR, unless
// the engineer edited the value in Stage 6. V6 layer (Tabel 13 E NC 9 000, E OC 12–24 MPa).
{
	const r = row('klei (zh), vrij vast');
	const lay = { id: 0, top: 6, bot: 10, type: r.type, subtype: r.subtype, avgQc: 3.0, avgRf: 3, g: r.g, gs: r.gs, phi: r.phi, c: r.c, cu: r.cu, ovr: {}, transitionConfirmed: true };
	const cpt = { wt: 2.0, elev: null, alphaMethod: 'B', stiffMethod: 'std', khKvMethod: 'A', paramMethod: 'sb260', assumedRf: 3, layers: [lay] };
	const draft = { strengthSet: 'characteristic', materials: [] };
	syncMaterials(draft, workingLayers(cpt));
	const m0 = draft.materials[0];
	check('Stage 6 import: Emc = Tabel 13 E NC', m0.Emc, 9000);
	check('Stage 6 import: nu = 0.3', m0.nu, 0.3, 1e-12);
	check('Stage 6 import: OCR = 1', m0.hs.OCR, 1);
	lay.ovr.nu = true; lay.nu_ovr = 0.42; lay.oc = { kind: 'OCR', value: 2 };
	syncMaterials(draft, workingLayers(cpt));
	const m1 = draft.materials[0];
	check('Stage 4 nu 0.42 reaches the material', m1.nu, 0.42, 1e-12);
	check('Stage 4 OCR 2 reaches the material', m1.hs.OCR, 2, 1e-12);
	check('Stage 4 OCR 2 → material Emc = Tabel 13 E OC 18 000', m1.Emc, 18000);
	m1.Emc = 12345; m1.hs.OCR = 2.5;                                  // edited in Stage 6
	lay.nu_ovr = 0.35; lay.oc = { kind: 'OCR', value: 3 };
	syncMaterials(draft, workingLayers(cpt));
	const m2 = draft.materials[0];
	check('Stage 6 edit of Emc is kept', m2.Emc, 12345);
	check('Stage 6 edit of OCR is kept', m2.hs.OCR, 2.5, 1e-12);
	check('unedited nu still follows Stage 4', m2.nu, 0.35, 1e-12);
	// a file saved before the standard: seeds = what v0.6.0 imported; equal values refresh, edits stay
	const oldLay = { ...lay, ovr: {}, oc: undefined, nu_ovr: undefined };
	const saved = { alphaMethod: 'B', stiffMethod: 'B', assumedRf: 3, layers: [oldLay] };
	const oldEmc = v060StageSixEmc(oldLay, saved), oldNu = v060StageSixNu(oldLay);
	const loaded = { ...saved, layers: [{ ...oldLay, ovr: {} }, { ...oldLay, top: 10, bot: 12, ovr: {} }], stage6: { bishop: { materials: [
		{ Emc: oldEmc, nu: oldNu, hs: { OCR: 1 } }, { Emc: 7777, nu: oldNu, hs: { OCR: 1 } }] } } };
	migrateLoadedCpt(loaded, saved);
	// v0.6.0 rounded α to 3 decimals before Es: 2.333 · 3.0 MPa = 6 999 kPa (method B: E50,i = Eoed,i)
	check('legacy seed Emc = v0.6.0 E50,i', loaded.stage6.bishop.materials[0].stage4.Emc, 6999);
	const d2 = { strengthSet: 'characteristic', materials: loaded.stage6.bishop.materials, sourceLayerSignature: null };
	loaded.wt = 2; loaded.khKvMethod = 'A'; loaded.paramMethod = 'sb260'; loaded.elev = null;
	loaded.layers.forEach((l) => { l.transitionConfirmed = true; });
	const wl = workingLayers(loaded);
	d2.materials.forEach((m, i) => { m.sourceLayerKey = `${wl[i].type}|${wl[i].subtype}|${wl[i].top}|${wl[i].bot}`; m.sourceStrengthSet = 'characteristic'; });
	syncMaterials(d2, wl);
	check('legacy material at the v0.6.0 value refreshes to the standard', d2.materials[0].Emc, wl[0].Emc);
	check('legacy material edited in Stage 6 keeps its Emc', d2.materials[1].Emc, 7777);
	check('legacy nu refreshes to the MC nu 0.3', d2.materials[0].nu, 0.3, 1e-12);
}

// Stratigraphy unit PLAXIS export: the members' shared drainage choice and OCR/POP, else the default rule
{
	const unit = (drainage, ocExport) => ({ name: 'A', letter: 'A', type: 'Clay', subtype: 'klei, vast', characteristic: { c: 15, g: 19, gs: 19, phi: 20 },
		params: { kh: 1e-8, kv: 1e-8, psi: { wmean: 0 }, Emc: { wmean: 10000 }, nu: { wmean: 0.3 }, E50_ref: { wmean: 1 }, Eoed_ref: { wmean: 1 }, Eur_ref: { wmean: 3 }, m: 0.7, drainage, ocExport } });
	const text = (u) => buildPlaxisUnitCommands({ settings: { characteristic: 'wmean' }, units: [u] }).text;
	const t1 = text(unit({ value: 'Drained', mixed: false }, { value: ['OCR', 2], mixed: false }));
	check('unit export: shared drainage choice', (t1.match(/"DrainageType" "Drained"/g) || []).length, 2);
	check('unit export: shared OCR in the HS material', (t1.match(/"OCR" 2/g) || []).length, 1);
	const t2 = text(unit({ value: null, mixed: true }, { value: null, mixed: true }));
	check('unit export: mixed drainage → default rule (clay: Undrained A)', (t2.match(/"DrainageType" "Undrained A"/g) || []).length, 2);
	check('unit export: mixed OCR → not written, noted', (/"OCR"|"POP"/.test(t2) ? 1 : 0) + (/OCR\/POP verschilt/.test(t2) ? 10 : 0), 10);
}

// OCR / POP limits: OCR >= 1 (PLAXIS rejects OCR < 1), POP >= 0; export only OCR > 1 or POP > 0
check('clamp OCR 0.5 -> 1', clampOcValue('OCR', 0.5), 1);
check('clamp POP -10 -> 0', clampOcValue('POP', -10), 0);
check('clamp OCR 2 kept', clampOcValue('OCR', 2), 2);
check('export OCR 1 omitted', ocExportPair({ kind: 'OCR', value: 1 }) === null ? 1 : 0, 1);
check('export OCR 0.5 omitted', ocExportPair({ kind: 'OCR', value: 0.5 }) === null ? 1 : 0, 1);
check('export POP 0 omitted', ocExportPair({ kind: 'POP', value: 0 }) === null ? 1 : 0, 1);
check('export OCR 2', ocExportPair({ kind: 'OCR', value: 2 })?.[1] ?? -1, 2);
check('export POP 50', ocExportPair({ kind: 'POP', value: 50 })?.[1] ?? -1, 50);
check('OCR 0.5 is not overconsolidated', ocrAt({ kind: 'OCR', value: 0.5 }, 85.14) === null ? 1 : 0, 1);

// Rounding half up: 1,25·8 066 = 10 082,5 → 10 083 (the rounding rule of the standard)
check('round 1.25*8066', roundKpa(1.25 * 8066), 10083);
check('round 1.25*8062', roundKpa(1.25 * 8062), 10078);

console.log(`verify:hs — ${pass} passed, ${fail} failed (${Object.keys(CASES).length} cases × ${FIELDS.length} values, OC branch, OCR/POP limits, rounding)`);
if(fail) process.exit(1);
