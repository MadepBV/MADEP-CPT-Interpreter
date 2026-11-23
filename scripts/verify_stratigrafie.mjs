#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Verification of `madep-cp stratigrafie` (src/lib/cpt-app/headless/stratigraphy.js):
//   [1] parity with the app: on the multi-3cpt fixture the headless files equal the app's own
//       exports with the controller's Stage 4 parameters (the stratigraphy goldens
//       with-stage4-params.*): units CSV byte for byte, SOILIN payload value for value, db4 SHA-256
//   [2] the edits file = the store's own operations applied by hand (same units CSV)
//   [3] the saved interpretation: kept when it fits, carried over to confirmed positions with the
//       same order (or reversed), refused when the order changes, recomputed with --opnieuw
//   [4] the db4 parsed back: every profile lists every unit in the same order, 0.01 m where a
//       unit is absent, the confirmed groundwater as water depth, thickness = layers + placeholders
//   [5] CLI: exit 0 with the five files and their hashes on stdout, exit 1 with nothing written,
//       exit 2 on wrong usage, two runs byte-identical, --pdf without a browser refused up front

import { readFileSync, mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { buildStratigraphy, OUTPUT_FILES, SOILIN_PLACEHOLDER_M } from '../src/lib/cpt-app/headless/stratigraphy.js';
import { Refusal } from '../src/lib/cpt-app/headless/refusal.js';
import { sha256Hex } from '../src/lib/cpt-app/headless/json.js';
import { restoreProject } from '../src/lib/cpt-app/site/section.js';
import { createStratigraphyStore } from '../src/lib/cpt-app/stratigraphy/store.js';
import { buildUnitsCsv } from '../src/lib/cpt-app/stratigraphy/exports.js';
import { parseGeologicProfilesPayload } from '../src/lib/cpt-app/stratigraphy/scia-db4.js';
import { cptModelCtx, hsParams, khParams } from '../src/lib/cpt-app/model-params/index.js';
import { ROOT, GOLDEN } from './golden/lib/store.mjs';
import { POSITIES } from './fixtures/site/build.mjs';

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) console.log(`  ok  ${label}`);
  else {
    failures += 1;
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const TOOL = { naam: 'madep-cp', versie: 'test', commit: 'test' };
const dec = (b) => new TextDecoder().decode(b);
const MULTI = readFileSync(join(GOLDEN, 'fixtures/projects/multi-3cpt.madep.json'));
const SITE = readFileSync(join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'));
const run = (input) => buildStratigraphy({ tool: TOOL, ...input });
const refusalOf = (input) => {
  try {
    run(input);
    return null;
  } catch (err) {
    if (err instanceof Refusal) return err;
    throw err;
  }
};
const sorted = (v) =>
  JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));

// ── [1] parity with the app's exports ─────────────────────────────────────────────────────────
console.log('\n[1] multi-3cpt: headless = the app with its Stage 4 parameters (with-stage4-params goldens)');
{
  const G = join(GOLDEN, 'node/stratigraphy');
  const r = run({ snapshotBytes: MULTI, datum: '2026-01-01T00:00:00.000Z' });
  const csvGolden = readFileSync(join(G, 'with-stage4-params.units-csv.csv'), 'utf8');
  check('units CSV byte-identical to the app export', dec(r.files[OUTPUT_FILES.eenheden]) + '\n' === csvGolden);
  const soilinGolden = JSON.parse(readFileSync(join(G, 'with-stage4-params.soilin.json'), 'utf8')).payload;
  const soilin = JSON.parse(dec(r.files[OUTPUT_FILES.soilin]));
  check('SOILIN payload equal to the app export (generatedAt masked in the golden)', sorted({ ...soilin, generatedAt: '<masked>' }) === sorted(soilinGolden));
  const db4Golden = JSON.parse(readFileSync(join(G, 'with-stage4-params.db4.json'), 'utf8'));
  check('EP_GeologicProfile.db4 SHA-256 equal to the app export', sha256Hex(r.files[OUTPUT_FILES.db4]) === db4Golden.sha256, sha256Hex(r.files[OUTPUT_FILES.db4]));
  check('basis = the saved manual stratigraphy', r.doc.basis === 'snapshot' && r.doc.handmatig === true);
  check('bestanden hashes match the files', Object.entries(r.doc.bestanden).every(([n, h]) => sha256Hex(r.files[n]) === h));
}

// ── [2] edits = the store's operations ────────────────────────────────────────────────────────
console.log('\n[2] --ingrepen replays the store operations');
{
  const stappen = [
    { actie: 'hernoemen', eenheid: 'U1', naam: 'Aanvulling' },
    { actie: 'toewijzen', cpt: 'sand-only', laag: 2, eenheid: 'nieuw' },
    { actie: 'samenvoegen', van: 'U3', in: 'U2' },
    { actie: 'toewijzen', cpt: 'clay-only', laag: 1, eenheid: 'U5' }
  ];
  const r = run({ snapshotBytes: MULTI, ingrepen: { stappen } });
  const project = restoreProject(JSON.parse(dec(MULTI)));
  const store = createStratigraphyStore({
    getProject: () => project,
    layerParamsFor: (cpt, layer) => {
      const ctx = cptModelCtx(cpt);
      return { hs: hsParams(layer, ctx), kh: khParams(layer, ctx) };
    }
  });
  store.renameUnit('u1', 'Aanvulling');
  store.assignMember(1, 1, 'new');
  store.mergeUnits('u3', 'u2');
  store.assignMember(2, 0, 'u5');
  const csv = buildUnitsCsv(store.derived(), project.name).text;
  check('same units CSV as the store operations by hand', dec(r.files[OUTPUT_FILES.eenheden]) === csv);
  check('renamed unit carries the name', r.doc.eenheden.some((e) => e.id === 'U1' && e.naam === 'Aanvulling'));
  check('the new unit got the next id (U24)', r.doc.eenheden.some((e) => e.id === 'U24' && e.leden.length === 1 && e.leden[0].cpt_id === 'sand-only' && e.leden[0].laag === 2));
  check('merged unit U3 is gone', !r.doc.eenheden.some((e) => e.id === 'U3'));
  const bad = refusalOf({ snapshotBytes: MULTI, ingrepen: { stappen: [{ actie: 'toewijzen', cpt: 'layered', laag: 99, eenheid: 'U1' }] } });
  check('a layer that does not exist is refused', bad?.code === 'INGREPEN_ONGELDIG');
}

// ── [3] the saved interpretation ──────────────────────────────────────────────────────────────
console.log('\n[3] saved interpretation: kept, carried over, refused, recomputed');
{
  const snap = JSON.parse(dec(MULTI));
  const pos = (f) => Object.fromEntries(snap.project.cpts.map((c, i) => [c.id, { x: f(c, i), y: 5, grondwater: c.wt }]));
  const base = run({ snapshotBytes: MULTI });
  const members = (doc) => doc.eenheden.map((e) => `${e.id}:${e.leden.map((l) => `${l.cpt_id}/${l.laag}`).sort().join(',')}`).sort().join(';');
  const along = run({ snapshotBytes: MULTI, posities: pos((c) => c.x * 2 + 100) });
  check('same order, other distances: carried over (same units)', along.doc.basis === 'snapshot' && members(along.doc) === members(base.doc));
  check('carry-over is stated', along.doc.aannames.some((a) => a.includes('overgenomen op de opgegeven ligging')));
  check('distances are the confirmed ones', along.doc.sonderingen.map((s) => s.afstand_m).join(',') === '0,60,120');
  const reversed = run({ snapshotBytes: MULTI, posities: pos((c) => -c.x) });
  check('reversed order: carried over', reversed.doc.basis === 'snapshot' && members(reversed.doc) === members(base.doc));
  const swapped = refusalOf({ snapshotBytes: MULTI, posities: pos((c, i) => [30, 0, 60][i]) });
  check('another order: refused (STRATIGRAFIE_VEROUDERD)', swapped?.code === 'STRATIGRAFIE_VEROUDERD' && swapped.reasons.some((x) => x.includes('volgorde')));
  const elev = refusalOf({ snapshotBytes: MULTI, posities: Object.fromEntries(Object.entries(pos((c) => c.x)).map(([id, p]) => [id, { ...p, maaiveld: 12 }])) });
  check('another surface level: refused', elev?.code === 'STRATIGRAFIE_VEROUDERD' && elev.reasons.some((x) => x.includes('maaiveld')));
  const again = run({ snapshotBytes: MULTI, posities: pos((c, i) => [30, 0, 60][i]), opnieuw: true });
  check('--opnieuw: recomputed, with the warning that the edits are gone', again.doc.basis === 'automatisch' && !again.doc.handmatig && again.doc.waarschuwingen.some((w) => w.code === 'INGREPEN_VERVALLEN' && w.tekst.includes('NIET in deze stratigrafie')));
}

// ── [4] the db4 parsed back ───────────────────────────────────────────────────────────────────
console.log('\n[4] EP_GeologicProfile.db4 parsed back (constructed site)');
{
  const posities = Object.fromEntries(Object.entries(POSITIES).map(([id, p], i) => [id, { ...p, grondwater: 1.2 + 0.1 * i }]));
  const r = run({ snapshotBytes: SITE, posities });
  const file = r.files[OUTPUT_FILES.db4];
  check('ZEP container', dec(file.slice(0, 4)) === 'ZEP\0' && dec(file.slice(4, 8)) === 'MX8e');
  const payload = new Uint8Array(inflateSync(Buffer.from(file.slice(16))));
  check('declared payload length', new DataView(file.buffer, file.byteOffset).getUint32(8, true) === payload.length);
  const { profiles } = parseGeologicProfilesPayload(payload);
  const letters = r.doc.eenheden.map((e) => e.letter).join('');
  check('one profile per CPT, in section order', profiles.map((p) => p.name).join(',') === 'S1,S2,S3,S4');
  check('every profile lists every unit in the same order', profiles.every((p) => p.layers.map((l) => l.name).join('') === letters));
  check('water depth = the confirmed groundwater', profiles.map((p) => p.waterDepth).join(',') === '1.2,1.3,1.4,1.5');
  const rows = r.doc.boorprofielen;
  check(
    `absent units at ${SOILIN_PLACEHOLDER_M} m, present ones at their thickness`,
    profiles.every((p, k) => p.layers.every((l, i) => (rows[k].lagen[i].afwezig ? l.thickness === SOILIN_PLACEHOLDER_M : l.thickness === rows[k].lagen[i].dikte_m && l.thickness > SOILIN_PLACEHOLDER_M)))
  );
  const s2 = r.doc.boorprofielen.find((b) => b.sondering_id === 'S2');
  check('the peat lens is present only in S2', r.doc.boorprofielen.filter((b) => b.lagen.some((l) => l.letter === 'C' && !l.afwezig)).map((b) => b.sondering_id).join() === 'S2' && s2.lagen[2].dikte_m === 1);
  check('present thickness = end depth for every CPT (15 m)', rows.every((b) => Math.abs(b.lagen.filter((l) => !l.afwezig).reduce((s, l) => s + l.dikte_m, 0) - 15) < 1e-9));
  const nu = r.doc.eenheden.map((e) => e.soilin.nu);
  check('SOILIN parameters complete for every unit', r.doc.eenheden.every((e) => ['E_def_MPa', 'nu', 'beta', 'gamma_droog', 'gamma_sat', 'm'].every((k) => Number.isFinite(e.soilin[k])) && typeof e.soilin.m_regel === 'string') && nu.every((v) => v > 0 && v < 0.5));
  check('SOILIN m is a value of the ČSN 73 1001 table, not the HS exponent', r.doc.eenheden.every((e) => [0.1, 0.2, 0.3, 0.4, 0.5].includes(e.soilin.m) && [0.5, 1].includes(e.m_HS)));
  check('Edef in N/m² in the file = E_def_MPa × 10⁶', profiles[0].layers.every((l, i) => Math.abs(l.EdefMPa - r.doc.eenheden[i].soilin.E_def_MPa) < 1e-9));
  // short CPT: units below its end depth are "niet bereikt", not absent
  const snap = JSON.parse(dec(SITE));
  const s4 = snap.project.cpts[3];
  s4.layers = s4.layers.slice(0, 2);
  s4.data = s4.data.filter((d) => d.z <= 7.8);
  const short = run({ snapshotBytes: new TextEncoder().encode(JSON.stringify(snap)), posities });
  const b4 = short.doc.boorprofielen.find((b) => b.sondering_id === 'S4');
  check('short CPT: the deepest unit is "niet_bereikt"', b4.lagen[b4.lagen.length - 1].afwezig === 'niet_bereikt');
  check('short CPT: a warning names it', short.doc.waarschuwingen.some((w) => w.code === 'EENHEID_NIET_BEREIKT' && w.tekst.startsWith('S4 (einddiepte 7,00 m) bereikt eenheid E niet')));
}

// ── [4b] SOILIN m: ČSN 73 1001 coefficient, the engineer's value per unit ─────────────────────
console.log('\n[4b] SOILIN m (ČSN 73 1001) and the m_soilin edit');
{
  const posities = Object.fromEntries(Object.entries(POSITIES).map(([id, p], i) => [id, { ...p, grondwater: 1.2 + 0.1 * i }]));
  const base = run({ snapshotBytes: SITE, posities });
  const first = base.doc.eenheden[0];
  const edited = run({
    snapshotBytes: SITE,
    posities,
    ingrepen: { stappen: [{ actie: 'm_soilin', eenheid: first.id, m: 0.5, reden: 'löss (boring)' }] }
  });
  const e0 = edited.doc.eenheden.find((e) => e.id === first.id);
  check('m_soilin: the engineer’s table value replaces the derived m', e0.soilin.m === 0.5 && e0.soilin.m_handmatig && e0.soilin.m_regel === 'ingenieur: löss (boring)');
  check('m_soilin: the other units keep their derived m', edited.doc.eenheden.filter((e) => e.id !== first.id).every((e) => !e.soilin.m_handmatig && e.soilin.m === base.doc.eenheden.find((x) => x.id === e.id).soilin.m));
  check('m_soilin: the HS exponent is untouched', e0.m_HS === first.m_HS);
  const { profiles } = parseGeologicProfilesPayload(new Uint8Array(inflateSync(Buffer.from(edited.files[OUTPUT_FILES.db4].slice(16)))));
  check('m_soilin: the db4 carries the engineer’s m', profiles.every((p) => p.layers[0].m === 0.5));
  check('m_soilin: the edit makes the stratigraphy manual', edited.doc.handmatig === true);
  const back = run({ snapshotBytes: SITE, posities, ingrepen: { stappen: [{ actie: 'm_soilin', eenheid: first.id, m: 0.5, reden: 'x' }, { actie: 'm_soilin', eenheid: first.id, m: null, reden: '' }] } });
  check('m_soilin: null returns to the derived m', back.doc.eenheden[0].soilin.m === first.soilin.m && !back.doc.eenheden[0].soilin.m_handmatig);
  const notInTable = refusalOf({ snapshotBytes: SITE, posities, ingrepen: { stappen: [{ actie: 'm_soilin', eenheid: first.id, m: 0.25, reden: 'x' }] } });
  check('m_soilin: a value outside the ČSN table is refused', notInTable?.code === 'INGREPEN_ONGELDIG');
  const noReason = refusalOf({ snapshotBytes: SITE, posities, ingrepen: { stappen: [{ actie: 'm_soilin', eenheid: first.id, m: 0.2, reden: ' ' }] } });
  check('m_soilin: a value without a reason is refused', noReason?.code === 'INGREPEN_ONGELDIG');
  const unknown = refusalOf({ snapshotBytes: SITE, posities, ingrepen: { stappen: [{ actie: 'm_soilin', eenheid: 'E-ZZZ', m: 0.2, reden: 'x' }] } });
  check('m_soilin: an unknown unit is refused', unknown?.code === 'INGREPEN_ONGELDIG');
  check('methods: SOILIN m labelled CZ, HS m labelled NL', base.doc.methoden.stijfheid.m.land === 'CZ' && base.doc.methoden.stijfheid.m_HS.land === 'NL' && base.doc.methoden.stijfheid.E_def.land === 'CZ');
}

// ── [4c] CPTs supplied by a caller, with the engineer's units ─────────────────────────────────
console.log('\n[4c] supplied CPTs (method aangeleverd) and the units of --ingrepen eenheden');
{
  const data = (end) => Array.from({ length: Math.round(end / 0.2) }, (_, i) => ({ z: +(0.2 * (i + 1)).toFixed(1), qc: i < 10 ? 1 + 0.1 * (i % 3) : 6 }));
  const lay = (top, bot, type, subtype, extra = {}) => ({ top, bot, type, subtype, avgQc: null, avgRf: null, avgFs: null, g: 18, gs: 19, phi: 25, c: 2, cu: 0, ...extra });
  const cpt = (id, x, layers) => ({ id, x, y: 0, elev: 10, wt: 1.5, method: 'aangeleverd', paramMethod: 'aangeleverd', data: data(6), layers });
  const snap = (cpts) =>
    new TextEncoder().encode(JSON.stringify({ kind: 'madep-cp/project', version: 1, savedAt: '', appVersion: 'civiel', project: { name: 'aangeleverd', cpts } }));
  const A = cpt('K1', 0, [lay(0, 2, 'Clay', 'klei, matig vast'), lay(2, 6, 'Sand', 'zand, matig')]);
  const B = cpt('K2', 20, [lay(0, 1, 'Clay', 'klei, matig vast'), lay(1, 2.4, 'Clay', 'klei, vast', { avgQc: 1.5 }), lay(2.4, 6, 'Sand', 'zand, matig')]);
  const pos = { K1: { x: 0, y: 0, maaiveld: 10, grondwater: 1.5 }, K2: { x: 20, y: 0, maaiveld: 10, grondwater: 1.5 } };
  const eenheden = [
    { naam: 'Klei', leden: [{ cpt: 'K1', laag: 1 }, { cpt: 'K2', laag: 1 }, { cpt: 'K2', laag: 2 }] },
    { naam: 'Zand', leden: [{ cpt: 'K1', laag: 2 }, { cpt: 'K2', laag: 3 }] }
  ];
  const r = run({ snapshotBytes: snap([A, B]), posities: pos, ingrepen: { eenheden } });
  check('basis "ingrepen", manual, the given units in the given order', r.doc.basis === 'ingrepen' && r.doc.handmatig && r.doc.eenheden.map((e) => `${e.id}:${e.naam}`).join() === 'U1:Klei,U2:Zand');
  check('members as given', r.doc.eenheden[0].leden.map((l) => `${l.cpt_id}/${l.laag}`).join() === 'K1/1,K2/1,K2/2');
  const mean = (lo, hi) => {
    const v = data(6).filter((d) => (lo === 0 ? d.z >= lo : d.z > lo) && d.z <= hi).map((d) => d.qc);
    return +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3);
  };
  check('a layer without qc gets the mean of its readings, stated as an assumption', r.doc.aannames.some((x) => x.includes('qc per laag zonder opgegeven waarde (4)')));
  check('the supplied method is reported as the caller’s, not as an unknown method', r.doc.waarschuwingen.some((w) => w.code === 'METHODE_AANGELEVERD') && !r.doc.waarschuwingen.some((w) => w.code === 'METHODE_LAND'));
  check('no correlation assumption when the units are given', !r.doc.aannames.some((a) => a.startsWith('Correlatie (madep-cp)')));
  // the mean qc of K1 layer 1 enters E_oed,i: compare against a run with the same value given explicitly
  const A2 = cpt('K1', 0, [lay(0, 2, 'Clay', 'klei, matig vast', { avgQc: mean(0, 2) }), lay(2, 6, 'Sand', 'zand, matig', { avgQc: mean(2, 6) })]);
  const B2 = cpt('K2', 20, [lay(0, 1, 'Clay', 'klei, matig vast', { avgQc: mean(0, 1) }), lay(1, 2.4, 'Clay', 'klei, vast', { avgQc: 1.5 }), lay(2.4, 6, 'Sand', 'zand, matig', { avgQc: mean(2.4, 6) })]);
  const r2 = run({ snapshotBytes: snap([A2, B2]), posities: pos, ingrepen: { eenheden } });
  check('computed qc = the explicit mean (same E_def)', r2.doc.eenheden.every((e, k) => e.soilin.E_def_MPa === r.doc.eenheden[k].soilin.E_def_MPa));
  const refuse = (cpts, ing, code, label) => {
    const x = refusalOf({ snapshotBytes: snap(cpts), posities: pos, ingrepen: ing });
    check(label, x?.code === code, x ? `${x.code}: ${x.message} ${x.reasons}` : 'no refusal');
  };
  refuse([A, B], { eenheden: [eenheden[0], { naam: 'Zand', leden: [{ cpt: 'K1', laag: 2 }] }] }, 'INGREPEN_ONGELDIG', 'a layer in no unit is refused');
  refuse([A, B], { eenheden: [eenheden[0], { naam: 'Zand', leden: [{ cpt: 'K1', laag: 2 }, { cpt: 'K2', laag: 3 }, { cpt: 'K2', laag: 2 }] }] }, 'INGREPEN_ONGELDIG', 'a layer in two units is refused');
  refuse([A, B], { eenheden: [eenheden[1], eenheden[0]] }, 'EENHEDEN_VOLGORDE', 'units given bottom-up are refused');
  refuse([A, B], { instellingen: { minMatch: 0.5 }, eenheden }, 'INGREPEN_ONGELDIG', 'minMatch next to units is refused');
  refuse([cpt('K1', 0, [lay(0, 2, 'klei', ''), lay(2, 6, 'Sand', 'zand, matig')]), B], { eenheden }, 'GEGEVEN_ONGELDIG', 'a soil type that is no madep-cp class is refused');
  refuse([cpt('K1', 0, [lay(0, 2, 'Clay', 'klei,vast'), lay(2, 6, 'Sand', 'zand, matig')]), B], { eenheden }, 'GEGEVEN_ONGELDIG', 'a subtype outside Tabel 3 is refused');
  refuse([cpt('K1', 0, [lay(0, 2, 'Clay', ''), lay(2.5, 6, 'Sand', '')]), B], { eenheden }, 'GEGEVEN_ONGELDIG', 'a gap between layers is refused');
  const auto = run({ snapshotBytes: snap([A, B]), posities: pos });
  check('without units: madep-cp correlates the supplied layers', auto.doc.basis === 'automatisch' && auto.doc.eenheden.length >= 2);
}

// ── [4d] E_def by karakteristiek, codes, extensions, deformation zone ───────────────────────
console.log('\n[4d] E_def by karakteristiek, unit codes, extensions below the CPT, deformation zone');
{
  const posities = Object.fromEntries(Object.entries(POSITIES).map(([id, p], i) => [id, { ...p, grondwater: 1.2 + 0.1 * i }]));
  // karakteristiek min: E_def of each unit = the smallest E_def of its members (Stage 4 of each member)
  const snapRaw = JSON.parse(dec(SITE));
  const restored = restoreProject(snapRaw);
  const minRun = run({ snapshotBytes: SITE, posities, ingrepen: { instellingen: { karakteristiek: 'min' } } });
  const meanRun = run({ snapshotBytes: SITE, posities });
  const memberEdef = (e) =>
    e.leden.map((l) => {
      const c = restored.cpts.find((x) => x.id === l.cpt_id);
      c.wt = posities[c.id].grondwater;
      c.x = posities[c.id].x;
      c.y = posities[c.id].y;
      if (posities[c.id].maaiveld != null) c.elev = posities[c.id].maaiveld;
      return hsParams(c.layers[l.laag - 1], cptModelCtx(c)).Edef / 1000;
    });
  check('min: E_def = smallest member E_def for every unit', minRun.doc.eenheden.every((e) => e.soilin.E_def_MPa === Math.min(...memberEdef(e)) && e.soilin.E_def_afleiding === 'ondergrens'),
    JSON.stringify(minRun.doc.eenheden.map((e) => [e.soilin.E_def_MPa, memberEdef(e)])));
  check('min ≤ mean for every unit', minRun.doc.eenheden.every((e, k) => e.soilin.E_def_MPa <= meanRun.doc.eenheden[k].soilin.E_def_MPa + 1e-12));
  // codes, extensions, deformation zone
  const ingrepen = {
    stappen: [{ actie: 'code', eenheid: 'U4', code: 'K2' }],
    verlengingen: [
      { tot_m: 20, reden: 'zand tot 20 m volgens een diepere sondering' },
      { cpt: 'S3', tot_mTAW: -15, reden: 'zand tot -15 m TAW' }
    ],
    vervormingszone: [{ tot_m: 22, reden: 'eigen berekening' }, { cpt: 'S3', tot_m: 25, reden: 'eigen berekening' }]
  };
  const r = run({ snapshotBytes: SITE, posities, ingrepen });
  const { profiles } = parseGeologicProfilesPayload(new Uint8Array(inflateSync(Buffer.from(r.files[OUTPUT_FILES.db4].slice(16)))));
  check('code K2 is the SCIA layer name of U4 in every profile', profiles.every((p) => p.layers.map((l) => l.name).join(',') === 'A,B,C,K2,E'));
  check('code in stratigrafie.json and in the report', r.doc.eenheden[3].letter === 'K2' && dec(r.files[OUTPUT_FILES.html]).includes('<strong>K2</strong>'));
  const depth = (p) => p.layers.reduce((sum, l) => sum + l.thickness, 0);
  const maaiveld = Object.fromEntries(r.doc.sonderingen.map((x) => [x.id, x.maaiveld_mTAW]));
  check('every SCIA profile ends at its stated depth', profiles.every((p) => Math.abs(depth(p) - (p.name === 'S3' ? maaiveld.S3 + 15 : 20)) < 1e-9), profiles.map(depth).join(', '));
  check('the extended row is the lowest unit, flagged, with its reason', r.doc.boorprofielen.every((b) => b.lagen[4].verlengd === true && b.verlenging.letter === 'E' && b.verlenging.van_m === 15 && b.verlenging.reden.length > 0));
  check('the report carries the extension footnote', (dec(r.files[OUTPUT_FILES.html]).match(/doorgetrokken onder de sondering/g) || []).length === 4);
  check('S1, S2, S4 end above the 22 m zone: VERVORMINGSZONE_DIEPER; S3 (26 m ≥ 25 m) does not',
    r.doc.waarschuwingen.filter((w) => w.code === 'VERVORMINGSZONE_DIEPER').map((w) => w.tekst.slice(0, 2)).join() === 'S1,S2,S4');
  check('without a stated zone: VERVORMINGSZONE_ONBEKEND', meanRun.doc.waarschuwingen.some((w) => w.code === 'VERVORMINGSZONE_ONBEKEND') && !r.doc.waarschuwingen.some((w) => w.code === 'VERVORMINGSZONE_ONBEKEND'));
  const refused = (ing) => refusalOf({ snapshotBytes: SITE, posities, ingrepen: ing })?.code;
  check('extension not below the profile: VERLENGING_ONGELDIG', refused({ verlengingen: [{ tot_m: 12, reden: 'x' }] }) === 'VERLENGING_ONGELDIG');
  check('extension into a unit above the lowest one: VERLENGING_ONGELDIG', refused({ verlengingen: [{ tot_m: 20, eenheid: 'U2', reden: 'x' }] }) === 'VERLENGING_ONGELDIG');
  check('extension without a reason: INGREPEN_ONGELDIG', refused({ verlengingen: [{ tot_m: 20, reden: ' ' }] }) === 'INGREPEN_ONGELDIG');
  check('two units with the same SCIA name: EENHEID_CODE', refused({ stappen: [{ actie: 'code', eenheid: 'U4', code: 'B' }] }) === 'EENHEID_CODE');
  check('a code SCIA might not take: INGREPEN_ONGELDIG', refused({ stappen: [{ actie: 'code', eenheid: 'U4', code: 'C2: klei' }] }) === 'INGREPEN_ONGELDIG');
}

// ── [5] CLI ───────────────────────────────────────────────────────────────────────────────────
console.log('\n[5] CLI: files, exit codes, determinism');
{
  const BIN = join(ROOT, 'bin/madep-cp.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'madep-cp-strat-'));
  try {
    const posFile = join(tmp, 'posities.json');
    writeFileSync(posFile, JSON.stringify(Object.fromEntries(Object.entries(POSITIES).map(([id, p]) => [id, { ...p, grondwater: 1.4 }]))));
    const cli = (args, env = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    const a = cli(['stratigrafie', join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'), '--posities', posFile, '--uit', join(tmp, 'a'), '--datum', '2026-11-22']);
    const b = cli(['stratigrafie', join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'), '--posities', posFile, '--uit', join(tmp, 'b'), '--datum', '2026-11-22']);
    const out = JSON.parse(a.stdout);
    const expected = [OUTPUT_FILES.eenheden, OUTPUT_FILES.soilin, OUTPUT_FILES.html, OUTPUT_FILES.db4, OUTPUT_FILES.stratigrafie].sort();
    check('exit 0, the five files', a.status === 0 && out.ok && readdirSync(join(tmp, 'a')).sort().join() === expected.join(), a.stderr);
    check('stdout hashes = the files', Object.entries(out.bestanden).every(([n, h]) => sha256Hex(readFileSync(join(tmp, 'a', n))) === h));
    check('two runs byte-identical', expected.every((n) => Buffer.compare(readFileSync(join(tmp, 'a', n)), readFileSync(join(tmp, 'b', n))) === 0));
    const doc = JSON.parse(readFileSync(join(tmp, 'a', OUTPUT_FILES.stratigrafie), 'utf8'));
    check('stratigrafie.json carries tool, input hashes and file hashes', doc.tool.naam === 'madep-cp' && doc.snapshot_sha256 === sha256Hex(SITE) && doc.posities_sha256 === sha256Hex(readFileSync(posFile)) && doc.bestanden[OUTPUT_FILES.db4] === out.bestanden[OUTPUT_FILES.db4]);
    const text = readFileSync(join(tmp, 'a', OUTPUT_FILES.stratigrafie), 'utf8');
    check('file form: sorted keys, LF, trailing newline', text.endsWith('}\n') && !text.includes('\r') && text.indexOf('"aannames"') < text.indexOf('"basis"'));
    const html = readFileSync(join(tmp, 'a', OUTPUT_FILES.html), 'utf8');
    check('HTML report is self-contained (no external URL)', !/(src|href)="(https?:|\/)/.test(html) && html.includes('SOILIN invoerparameters') && html.includes('22-11-2026'));
    const refused = cli(['stratigrafie', join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'), '--uit', join(tmp, 'c')]);
    check('refusal → exit 1, GEGEVEN_ONTBREEKT, nothing written', refused.status === 1 && JSON.parse(refused.stdout).fout.code === 'GEGEVEN_ONTBREEKT' && !existsSync(join(tmp, 'c')));
    const usage = cli(['stratigrafie', join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json')]);
    check('no --uit → exit 2', usage.status === 2);
    const flag = cli(['stratigrafie', join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'), '--uit', join(tmp, 'd'), '--lijn', '0,0;1,1']);
    check('a flag of another command → exit 2', flag.status === 2);
    const noBrowser = cli(['stratigrafie', join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'), '--posities', posFile, '--uit', join(tmp, 'e'), '--pdf'], { MADEP_CP_CHROMIUM: join(tmp, 'geen-browser') });
    check('--pdf without a browser → exit 1 BROWSER_ONTBREEKT, nothing written', noBrowser.status === 1 && JSON.parse(noBrowser.stdout).fout.code === 'BROWSER_ONTBREEKT' && !existsSync(join(tmp, 'e')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll stratigrafie checks passed.');
process.exit(failures ? 1 : 0);
