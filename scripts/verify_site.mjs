#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Verification of the section along a given line (src/lib/cpt-app/site/, `madep-cp doorsnede`):
//   [1] projection on a polyline, by hand: straight line, a line with a bend (inner and outer
//       side), a point beyond the end and before the start; the sign of the offset (left = +)
//   [2] buildProfiles without the new parameter = the old output (stratigraphy goldens, byte
//       for byte) and the engine along an explicit line = the app's own section, shifted
//   [3] the constructed site (scripts/fixtures/site): four CPTs, one 12 m beside the line —
//       distances, exclusion above --max-dwars, selection, positions, the 0.01 m rule, no 50 m
//       fallback, the lens pinching out between the right neighbours
//   [4] terrain: no polygon point above the terrain, the upper boundary on the terrain over the
//       whole section (exact geometry and the rounded file), the 0.25 m warning, coverage
//   [5] manual stratigraphy of the snapshot: respected when fresh, recomputed with a warning when not
//   [6] determinism and file form (sorted keys, 3 decimals, LF), methods with their land

import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseLine, projectOnLine, lineLength } from '../src/lib/cpt-app/site/polyline.js';
import { buildSection, TERRAIN_WARNING_THRESHOLD_M } from '../src/lib/cpt-app/site/section.js';
import { profileAt, effectiveTerrain, lobeFromPolygon, followTerrain } from '../src/lib/cpt-app/site/terrain.js';
import { buildProfiles, projectOntoSectionLine, profilesFingerprint, medianSpacing } from '../src/lib/cpt-app/stratigraphy/profiles.js';
import { correlateProfiles } from '../src/lib/cpt-app/stratigraphy/correlate.js';
import { deriveUnitProperties } from '../src/lib/cpt-app/stratigraphy/units.js';
import { buildSectionPolygons } from '../src/lib/cpt-app/stratigraphy/geometry.js';
import { createStratigraphyStore, DEFAULT_SETTINGS } from '../src/lib/cpt-app/stratigraphy/store.js';
import { buildProjectSnapshot } from '../src/lib/cpt-app/project-io/snapshot.js';
import { normalize } from './golden/lib/normalize.mjs';
import { stableJson, ROOT, GOLDEN } from './golden/lib/store.mjs';
import { FILES, contents, siteProject, POSITIES, TERREIN } from './fixtures/site/build.mjs';

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) console.log(`  ok  ${label}`);
  else {
    failures += 1;
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const TOOL = { naam: 'madep-cp', versie: 'test', commit: 'test' };
const refusal = (fn) => {
  try {
    fn();
    return null;
  } catch (err) {
    return err;
  }
};

// ── [1] projection by hand ────────────────────────────────────────────────────────────────────
console.log('\n[1] projection on a polyline (hand calculations)');
{
  const straight = parseLine('0,0;100,0');
  let p = projectOnLine(straight, { x: 10, y: 2 });
  check('straight: (10, 2) → langs 10, dwars +2 (left)', near(p.afstand_langs, 10) && near(p.dwars, 2) && p.positie === 'binnen');
  p = projectOnLine(straight, { x: 40, y: -3 });
  check('straight: (40, −3) → langs 40, dwars −3 (right)', near(p.afstand_langs, 40) && near(p.dwars, -3));
  p = projectOnLine(parseLine('100,0;0,0'), { x: 10, y: 2 });
  check('reversed line: langs 90, dwars −2 (sign follows the direction)', near(p.afstand_langs, 90) && near(p.dwars, -2));
  p = projectOnLine(straight, { x: -3, y: 4 });
  check('before the start: langs 0, |dwars| = 5 (distance to the first point), voor_begin', near(p.afstand_langs, 0) && near(p.dwars, 5) && p.positie === 'voor_begin');

  // bend: (0,0) → (50,0) → (100,50), a left turn; second segment length 50√2
  const bend = parseLine('0,0;50,0;100,50');
  check('bend: length 50 + 50√2', near(lineLength(bend), 50 + 50 * Math.SQRT2));
  p = projectOnLine(bend, { x: 80, y: 10 });
  // on segment 2: t = (30·50 + 10·50)/5000 = 0.4 → foot (70, 20), langs 50 + 0.4·50√2 = 50 + 20√2,
  // offset |(10, −10)| = 10√2, right of the line
  check('bend: (80, 10) → langs 50 + 20√2, dwars −10√2', near(p.afstand_langs, 50 + 20 * Math.SQRT2) && near(p.dwars, -10 * Math.SQRT2) && p.segment === 1);
  p = projectOnLine(bend, { x: 55, y: -5 });
  check('bend, outer corner (55, −5) → the vertex: langs 50, dwars −5√2', near(p.afstand_langs, 50) && near(p.dwars, -5 * Math.SQRT2) && p.positie === 'binnen');
  p = projectOnLine(bend, { x: 45, y: 3 });
  check('bend, inner side (45, 3) → segment 1: langs 45, dwars +3', near(p.afstand_langs, 45) && near(p.dwars, 3));
  p = projectOnLine(bend, { x: 110, y: 70 });
  // beyond the end: foot = (100, 50), |(10, 20)| = √500, left of the last segment
  check('beyond the end (110, 70) → langs 50 + 50√2, dwars +√500, voorbij_einde', near(p.afstand_langs, 50 + 50 * Math.SQRT2) && near(p.dwars, Math.sqrt(500)) && p.positie === 'voorbij_einde');

  check('parseLine refuses one point', !!refusal(() => parseLine('0,0')));
  check('parseLine refuses a zero-length segment', /lengte 0/.test(refusal(() => parseLine('0,0;0,0;5,5'))?.message || ''));
  check('parseLine refuses text', !!refusal(() => parseLine('0,0;a,b')));
}

// ── [2] the engine: old output unchanged, and along a line = the app's section ───────────────
console.log('\n[2] buildProfiles without the parameter = the old output; engine along a line = app section');
{
  const snapshot = JSON.parse(readFileSync(join(GOLDEN, 'fixtures/projects/multi-3cpt.madep.json'), 'utf8'));
  const projectOf = (count) => ({
    name: snapshot.project.name,
    cpts: snapshot.project.cpts.slice(0, count ?? snapshot.project.cpts.length).map((c) => ({ id: c.id, x: c.x, y: c.y, elev: c.elev, wt: c.wt, data: c.data, layers: JSON.parse(JSON.stringify(c.layers)), meta: c.meta || {} }))
  });
  const projection = (project) => {
    const eligible = project.cpts.map((cpt, cptIdx) => ({ cpt, cptIdx })).filter(({ cpt }) => cpt.elev != null && cpt.layers.length);
    const dists = projectOntoSectionLine(eligible.map(({ cpt }) => cpt));
    const d0 = Math.min(...dists);
    return eligible.map(({ cptIdx }, i) => ({ cptIdx, dist: dists[i] - d0 })).sort((a, b) => a.dist - b.dist);
  };
  for (const [id, count] of [['3cpt', null], ['2cpt', 2]]) {
    const project = projectOf(count);
    const profiles = buildProfiles(project);
    const value = { ...profiles, fingerprint2: profilesFingerprint(project.cpts), spacing: medianSpacing(profiles.cpts), projection: projection(project) };
    const golden = readFileSync(join(GOLDEN, `node/stratigraphy/${id}.profiles.json`), 'utf8');
    check(`${id}: buildProfiles(project) = node/stratigraphy/${id}.profiles.json byte for byte`, stableJson(normalize(value)) === golden);
    check(`${id}: buildProfiles(project, undefined) = buildProfiles(project)`, JSON.stringify(buildProfiles(project, undefined)) === JSON.stringify(profiles));
  }
  // The app projects the three CPTs (x = 0, 30, 60; y = 0) on the x-axis. Along the explicit line
  // (−5, 0) → (70, 0) the same engine must give the same units and the same polygons, 5 m on.
  const bytes = readFileSync(join(GOLDEN, 'fixtures/projects/multi-3cpt.madep.json'));
  const doc = buildSection({ snapshotBytes: bytes, lijn: parseLine('-5,0;70,0'), maxDwars: 0, tool: TOOL });
  const saved = JSON.parse(readFileSync(join(GOLDEN, 'node/stratigraphy/3cpt.derived-from-saved.json'), 'utf8'));
  check('along the line: chainage 5 / 35 / 65, offset 0', doc.sonderingen.map((s) => `${s.afstand_langs_m}/${s.dwarsafstand_m}`).join(',') === '5/0,35/0,65/0');
  check('same units, same order, same names (manual stratigraphy of the snapshot)', doc.eenheden.map((u) => u.naam).join('|') === saved.units.map((u) => u.name).join('|'));
  check('the engineer\'s manual units are marked handmatig', doc.eenheden.every((u) => u.handmatig === true));
  const r3 = (v) => +(+v).toFixed(3);
  const expected = saved.polygons.map((p) => p.points.map((q) => [r3(q.dist + 5), r3(q.taw)]));
  check('same polygons, shifted 5 m along the line', JSON.stringify(doc.vlakken.map((v) => v.punten)) === JSON.stringify(expected));
  const unitIds = new Map(saved.units.map((u, i) => [u.id, doc.eenheden[i].id]));
  check('each polygon belongs to the same unit', doc.vlakken.every((v, i) => v.eenheid_id === unitIds.get(saved.polygons[i].unitId)));
  const params = saved.units.map((u) => [u.characteristic.g, u.characteristic.gs, u.characteristic.phi, u.characteristic.c, u.characteristic.cu].join('/'));
  check('unit parameters = the store\'s characteristic values', doc.eenheden.map((u) => [u.parameters.gamma, u.parameters.gamma_sat, u.parameters.phi, u.parameters.c, u.parameters.cu].join('/')).join('|') === params.join('|'));
}

// ── [3] the constructed site ──────────────────────────────────────────────────────────────────
console.log('\n[3] constructed site: four CPTs, one 12 m beside the line');
const c = contents();
check('committed fixtures = scripts/fixtures/site/build.mjs', readFileSync(FILES.snapshot, 'utf8') === c.snapshot && readFileSync(FILES.posities, 'utf8') === c.posities && readFileSync(FILES.terrein, 'utf8') === c.terrein);
const SNAP = readFileSync(FILES.snapshot);
const LINE = parseLine('0,0;100,0');
const section = (extra) => buildSection({ snapshotBytes: SNAP, lijn: LINE, maxDwars: 5, tool: TOOL, ...extra });
{
  const all = section({ maxDwars: 15 });
  check('max 15 m: four CPTs, langs 10/40/70/95, dwars +2/−3/+12/+1', all.sonderingen.map((s) => `${s.id}:${s.afstand_langs_m}/${s.dwarsafstand_m}`).join(',') === 'S1:10/2,S2:40/-3,S3:70/12,S4:95/1');
  const five = section({});
  check('max 5 m: S3 (12 m beside the line) excluded with the reason', five.sonderingen.length === 3 && five.uitgesloten.length === 1 && five.uitgesloten[0].id === 'S3' && /dwarsafstand 12,000 m groter dan --max-dwars 5,000 m/.test(five.uitgesloten[0].reden));
  const twelve = section({ maxDwars: 12 });
  check('max exactly 12 m: S3 included (the maximum is inclusive)', twelve.sonderingen.some((s) => s.id === 'S3'));
  check('line length and max in the file', five.lengte_m === 100 && five.max_dwars_m === 5 && JSON.stringify(five.lijn) === '[[0,0],[100,0]]');
  check('surface level and end depth per CPT', five.sonderingen.every((s) => s.einddiepte_m === 15) && five.sonderingen.map((s) => s.maaiveld_mTAW).join(',') === '10,10.5,9.8');

  // the peat lens of S2 pinches out halfway to its neighbours ON THIS LINE
  const lensOf = (doc) => {
    const unit = doc.eenheden.find((u) => u.leden.length === 1 && u.leden[0].cpt_id === 'S2' && u.leden[0].van_m === 3);
    const xs = doc.vlakken.filter((v) => v.eenheid_id === unit?.id).flatMap((v) => v.punten.map((p) => p[0]));
    return { unit, min: Math.min(...xs), max: Math.max(...xs), n: doc.vlakken.filter((v) => v.eenheid_id === unit?.id).length };
  };
  const lens5 = lensOf(five);
  check('lens (peat in S2 only) is its own unit with one lobe', !!lens5.unit && lens5.n === 1 && lens5.unit.type === 'Peat / organic');
  check('S3 excluded: the lens wedges out halfway S1–S2 (25) and S2–S4 (67.5)', lens5.min === 25 && lens5.max === 67.5, `${lens5.min}–${lens5.max}`);
  const lens15 = lensOf(all);
  check('S3 included: the lens wedges out halfway S1–S2 (25) and S2–S3 (55)', lens15.min === 25 && lens15.max === 55, `${lens15.min}–${lens15.max}`);
  const cover = five.eenheden.find((u) => u.leden.length === 1 && u.leden[0].cpt_id === 'S1');
  const coverXs = five.vlakken.filter((v) => v.eenheid_id === cover?.id).flatMap((v) => v.punten.map((p) => p[0]));
  check('S1 cover layer: vertical edge at S1 (no extrapolation before the first CPT), wedge to 25', Math.min(...coverXs) === 10 && Math.max(...coverXs) === 25);
  check('no polygon beyond the outer CPTs', five.vlakken.every((v) => v.punten.every(([x]) => x >= 10 && x <= 95)));

  const sel = section({ cptIds: ['S1', 'S4'] });
  check('--cpts S1,S4: S2 and S3 listed as not selected', sel.sonderingen.map((s) => s.id).join(',') === 'S1,S4' && sel.uitgesloten.map((u) => `${u.id}:${u.reden}`).join('|') === 'S2:niet geselecteerd (--cpts)|S3:niet geselecteerd (--cpts)');
  check('--cpts with an unknown id → refused', /onbekende/.test(refusal(() => section({ cptIds: ['S1', 'S9'] }))?.message || ''));

  const pos = section({ posities: POSITIES });
  check('--posities replace x, y and surface level (S1 at langs 11, S2 at 10,6 m TAW)', pos.sonderingen.find((s) => s.id === 'S1').afstand_langs_m === 11 && pos.sonderingen.find((s) => s.id === 'S2').maaiveld_mTAW === 10.6);
  check('--posities noted in aannames', pos.aannames.some((a) => /--posities/.test(a)));
  const partial = refusal(() => section({ posities: { S1: POSITIES.S1 } }));
  check('--posities missing a chosen CPT → refused (no mix of sources)', partial?.name === 'Refusal' && partial.reasons.some((r) => /S2/.test(r)));
  check('--posities with an unknown id → refused', refusal(() => section({ posities: { ...POSITIES, S9: { x: 1, y: 1 } } }))?.name === 'Refusal');

  const tooClose = refusal(() => section({ posities: { ...POSITIES, S2: { x: 11.005, y: -3, maaiveld: 10.5 } } }));
  check('two CPTs < 0,01 m apart along the line → refused with both names', tooClose?.code === 'TE_DICHT_LANGS_LIJN' && tooClose.reasons.join() === 'S1 en S2', tooClose?.reasons?.join());

  // a snapshot without positions: refused, never the app's 50 m spacing
  const noXy = siteProject();
  noXy.cpts.forEach((cpt) => {
    cpt.x = null;
    cpt.y = null;
  });
  const noXyBytes = Buffer.from(JSON.stringify(buildProjectSnapshot(noXy, { activeStage: 2 }), null, 1));
  const r = refusal(() => buildSection({ snapshotBytes: noXyBytes, lijn: LINE, maxDwars: 5, tool: TOOL }));
  check('no x/y and no --posities → refused (GEGEVEN_ONTBREEKT), no 50 m fallback', r?.code === 'GEGEVEN_ONTBREEKT' && /50 m/.test(r.message));
  const withPos = buildSection({ snapshotBytes: noXyBytes, lijn: LINE, maxDwars: 5, posities: POSITIES, tool: TOOL });
  check('the same snapshot with --posities works', withPos.sonderingen.length === 3);

  const one = refusal(() => section({ cptIds: ['S1'] }));
  check('fewer than two usable CPTs → refused', one?.code === 'TE_WEINIG_SONDERINGEN');
}

// ── [4] terrain ───────────────────────────────────────────────────────────────────────────────
console.log('\n[4] terrain profile');
{
  const doc = section({ terrein: TERREIN });
  const T = doc.terreinprofiel;
  const xMin = doc.sonderingen[0].afstand_langs_m;
  const xMax = doc.sonderingen[doc.sonderingen.length - 1].afstand_langs_m;
  // rounded file: tolerance = the rounding to 1 mm of both coordinates (slopes here < 0,2)
  const TOL = 2e-3;
  check('no polygon point above the terrain (file, ±1 mm rounding)', doc.vlakken.every((v) => v.punten.every(([x, z]) => z <= profileAt(T, x) + TOL)));
  check('the terrain at every CPT is its surface level', doc.sonderingen.every((s) => profileAt(T, s.afstand_langs_m) === s.maaiveld_mTAW));
  check('warning where the terrain differs > 0,25 m from the surface level (S4: 0,400 m)', TERRAIN_WARNING_THRESHOLD_M === 0.25 && doc.waarschuwingen.filter((w) => /^Terrein bij/.test(w)).length === 1 && doc.waarschuwingen.some((w) => /Terrein bij S4 .* 0,400 m/.test(w) && /geen normwaarde/.test(w)));
  check('the terrain assumption is written in aannames', doc.aannames.some((a) => /doorgetrokken of erdoor afgesneden/.test(a) && /aanname/.test(a)));
  check('the topmost unit is extended (an extra polygon of an existing unit)', doc.vlakken.length > section({}).vlakken.length && doc.vlakken.every((v) => doc.eenheden.some((u) => u.id === v.eenheid_id)));

  // exact geometry: the same engine calls, then followTerrain, unrounded
  const snapshot = JSON.parse(SNAP.toString('utf8'));
  const project = { cpts: snapshot.project.cpts, stratigraphy: null };
  const chainage = new Map();
  const include = new Set();
  project.cpts.forEach((cpt, i) => {
    const p = projectOnLine(LINE, cpt);
    if (Math.abs(p.dwars) <= 5) {
      chainage.set(i, p.afstand_langs);
      include.add(i);
    }
  });
  const profiles = buildProfiles(project, { chainage, include });
  const lookup = new Map();
  profiles.cpts.forEach((cp) => cp.layers.forEach((l) => lookup.set(`${cp.cptIdx}:${l.layerIdx}`, l)));
  const units = correlateProfiles(profiles, { minMatch: DEFAULT_SETTINGS.minMatch }).units.map((u, i) => ({ id: `u${i + 1}`, ...deriveUnitProperties(u.members, lookup) }));
  const polys = buildSectionPolygons(profiles.cpts, units, lookup);
  const Te = effectiveTerrain(TERREIN, profiles.cpts);
  const { pieces } = followTerrain(polys.map((p) => ({ unitId: p.unitId, lobe: lobeFromPolygon(p.points), points: p.points })), Te, xMin, xMax);
  const at = (lobe, x) => profileAt(lobe.xs.map((xx, k) => [xx, lobe.top[k]]), x);
  check('exact: no piece vertex above the terrain', pieces.every(({ lobe }) => lobe.xs.every((x, k) => lobe.top[k] <= profileAt(Te, x) + 1e-9 && lobe.bot[k] <= lobe.top[k] + 1e-9)));
  const xs = new Set();
  for (let k = 0; k <= 4000; k++) xs.add(xMin + ((xMax - xMin) * k) / 4000);
  pieces.forEach(({ lobe }) => lobe.xs.forEach((x) => xs.add(x)));
  Te.forEach(([x]) => x >= xMin && x <= xMax && xs.add(x));
  let worst = 0;
  let gaps = 0;
  [...xs].forEach((x) => {
    const tops = pieces.filter(({ lobe }) => x >= lobe.xs[0] - 1e-12 && x <= lobe.xs[lobe.xs.length - 1] + 1e-12).map(({ lobe }) => at(lobe, x));
    if (!tops.length) gaps += 1;
    else worst = Math.max(worst, Math.abs(Math.max(...tops) - profileAt(Te, x)));
  });
  check(`exact: upper boundary on the terrain at ${xs.size} chainages (max deviation ${worst.toExponential(1)} m)`, gaps === 0 && worst < 1e-9);

  const short = refusal(() => section({ terrein: [[12, 10], [100, 10]] }));
  check('terrain not covering the section → refused (no extrapolation)', short?.code === 'TERREIN_DEKT_NIET');
  const unsorted = refusal(() => section({ terrein: [[0, 10], [50, 10], [40, 10], [100, 10]] }));
  check('terrain not strictly increasing → refused', unsorted?.code === 'TERREIN_ONGELDIG');
  const flatHigh = section({ terrein: [[0, 10], [100, 10]], maxDwars: 15 });
  check('terrain without terrain argument: the straight line between the CPT heads', section({}).terreinprofiel.join(';') === '10,10;40,10.5;95,9.8');
  check('a flat terrain still passes through every CPT surface level', flatHigh.sonderingen.every((s) => profileAt(flatHigh.terreinprofiel, s.afstand_langs_m) === s.maaiveld_mTAW));
}

// ── [5] manual stratigraphy ───────────────────────────────────────────────────────────────────
console.log('\n[5] manual stratigraphy of the snapshot');
{
  const project = siteProject();
  const store = createStratigraphyStore({ getProject: () => project, layerParamsFor: null });
  const d = store.run();
  store.renameUnit(d.units[1].id, 'Pleistoceen zand (ingenieur)');
  const bytes = Buffer.from(JSON.stringify(buildProjectSnapshot(project, { activeStage: 2 }), null, 1));
  const same = buildSection({ snapshotBytes: bytes, lijn: LINE, maxDwars: 15, tool: TOOL });
  check('fresh, same CPTs and order: the manual units are used (name kept, handmatig)', same.eenheden.some((u) => u.naam === 'Pleistoceen zand (ingenieur)') && same.eenheden.every((u) => u.handmatig));
  const sub = buildSection({ snapshotBytes: bytes, lijn: LINE, maxDwars: 5, tool: TOOL });
  check('a subset in the same order: still used, restricted, noted in aannames', sub.eenheden.some((u) => u.naam === 'Pleistoceen zand (ingenieur)') && sub.aannames.some((a) => /beperkt tot de gekozen/.test(a)) && sub.eenheden.every((u) => u.leden.every((l) => l.cpt_id !== 'S3')));
  const moved = buildSection({ snapshotBytes: bytes, lijn: LINE, maxDwars: 15, posities: { ...POSITIES, S3: { x: 70, y: 12, maaiveld: 11 } }, tool: TOOL });
  check('surface level changed via --posities: recomputed, warning says the edits are NOT in it', !moved.eenheden.some((u) => u.naam === 'Pleistoceen zand (ingenieur)') && moved.eenheden.every((u) => !u.handmatig) && moved.waarschuwingen.some((w) => /handmatige stratigrafie .* niet gebruikt/.test(w) && /S2/.test(w)));
  const back = buildSection({ snapshotBytes: bytes, lijn: parseLine('100,0;0,0'), maxDwars: 15, tool: TOOL });
  check('the same line drawn the other way (same neighbours): still used', back.eenheden.some((u) => u.naam === 'Pleistoceen zand (ingenieur)'));
  // along x = 0 (south → north) the order becomes S2, S4, S1, S3: other neighbours
  const other = buildSection({ snapshotBytes: bytes, lijn: parseLine('0,-10;0,30'), maxDwars: 100, tool: TOOL });
  check('another order along the line (S2, S4, S1, S3): recomputed with the reason', other.sonderingen.map((s) => s.id).join(',') === 'S2,S4,S1,S3' && other.waarschuwingen.some((w) => /volgorde/.test(w)) && other.eenheden.every((u) => !u.handmatig));
  project.cpts[3].layers[1].bot = 7.9;
  const staleBytes = Buffer.from(JSON.stringify(buildProjectSnapshot(project, { activeStage: 2 }), null, 1));
  const stale = buildSection({ snapshotBytes: staleBytes, lijn: LINE, maxDwars: 15, tool: TOOL });
  check('stale in the app itself (layer edited after the interpretation): recomputed with a warning', stale.waarschuwingen.some((w) => /verouderd/.test(w)));
}

// ── [6] determinism, file form, methods ───────────────────────────────────────────────────────
console.log('\n[6] determinism, file form, method labels (CLI)');
{
  const BIN = join(ROOT, 'bin', 'madep-cp.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'madep-cp-site-'));
  try {
    const args = (out) => ['doorsnede', FILES.snapshot, '--lijn', '0,0;100,0', '--max-dwars', '5', '--posities', FILES.posities, '--terrein', FILES.terrein, '--uit', out];
    const a = spawnSync(process.execPath, [BIN, ...args(join(tmp, 'a.json'))], { encoding: 'utf8' });
    const b = spawnSync(process.execPath, [BIN, ...args(join(tmp, 'b.json'))], { encoding: 'utf8' });
    const ta = readFileSync(join(tmp, 'a.json'), 'utf8');
    check('CLI: exit 0', a.status === 0 && b.status === 0, a.stderr);
    check('same input → same bytes', ta === readFileSync(join(tmp, 'b.json'), 'utf8'));
    check('LF, trailing newline, no CR', ta.endsWith('}\n') && !ta.includes('\r'));
    const doc = JSON.parse(ta);
    const sortedEverywhere = (v) => (Array.isArray(v) ? v.every(sortedEverywhere) : v && typeof v === 'object' ? Object.keys(v).join() === Object.keys(v).sort().join() && Object.values(v).every(sortedEverywhere) : true);
    check('keys sorted at every level', sortedEverywhere(doc));
    const nums = [];
    const walk = (v) => (Array.isArray(v) ? v.forEach(walk) : v && typeof v === 'object' ? Object.values(v).forEach(walk) : typeof v === 'number' && nums.push(v));
    walk(doc);
    check('every number has at most 3 decimals', nums.every((n) => +n.toFixed(3) === n));
    check('binding top-level keys', Object.keys(doc).join(',') === 'aannames,eenheden,lengte_m,lijn,max_dwars_m,methoden,snapshot_sha256,sonderingen,terreinprofiel,tool,uitgesloten,vlakken,waarschuwingen');
    const { createHash } = await import('node:crypto');
    check('snapshot_sha256 = SHA-256 of the snapshot bytes', doc.snapshot_sha256 === createHash('sha256').update(SNAP).digest('hex'));
    check('tool = madep-cp --versie', doc.tool.naam === 'madep-cp' && /^[0-9a-f]{40}(\+niet-gecommit)?$/.test(doc.tool.commit));
    check('methods with their land (Tabel 3: BE, source, edition, verification lopend)', JSON.stringify(doc.methoden) === '{"classificatie":[{"id":"robertson2016","land":"INT"}],"parameters":[{"bron":"buildwise-ec7-beschoeiingen-2022, Tabel 3","editie":"ANB:2022 via Buildwise 2022","id":"sb260","land":"BE","verificatie":"lopend"}]}');
    check('Tabel 3 route: warning that the verification is still running', doc.waarschuwingen.some((w) => /^parameters sb260 \[BE, verificatie lopend\]/.test(w) && /loopt nog/.test(w)));
    check('fixture layers whose values are not their Tabel 3 row: named as DEF fallback (herkomst onbekend)', doc.waarschuwingen.some((w) => /DEF-terugval/.test(w) && /S1 laag 1/.test(w)));
    check('unit keys as bound', doc.eenheden.every((u) => Object.keys(u).join(',') === 'handmatig,id,leden,naam,parameters,subtype,type,volgorde' && ['gewogen_gemiddelde', 'ondergrens'].includes(u.parameters.afleiding)));

    // NL method in the snapshot → labelled NL, warned
    const nl = siteProject();
    nl.cpts[1].method = 'nen6740';
    const nlFile = join(tmp, 'nl.madep.json');
    writeFileSync(nlFile, JSON.stringify(buildProjectSnapshot(nl, { activeStage: 2 }), null, 1));
    const n = spawnSync(process.execPath, [BIN, 'doorsnede', nlFile, '--lijn', '0,0;100,0', '--max-dwars', '5', '--uit', join(tmp, 'n.json')], { encoding: 'utf8' });
    const ndoc = JSON.parse(readFileSync(join(tmp, 'n.json'), 'utf8'));
    check('NEN 6740 in the snapshot → {"id":"nen6740","land":"NL"} and a warning', n.status === 0 && ndoc.methoden.classificatie.some((m) => m.id === 'nen6740' && m.land === 'NL') && ndoc.waarschuwingen.some((w) => /nen6740 \[NL\] \(S2\): Nederlandse methode/.test(w)));

    const refused = spawnSync(process.execPath, [BIN, 'doorsnede', FILES.snapshot, '--lijn', '0,0;100,0', '--max-dwars', '5', '--cpts', 'S1', '--uit', join(tmp, 'x.json')], { encoding: 'utf8' });
    check('CLI refusal → exit 1 and no file', refused.status === 1 && JSON.parse(refused.stdout).ok === false && spawnSync('test', ['-e', join(tmp, 'x.json')]).status !== 0);
    const usage = spawnSync(process.execPath, [BIN, 'doorsnede', FILES.snapshot, '--lijn', '0,0', '--max-dwars', '5', '--uit', join(tmp, 'y.json')], { encoding: 'utf8' });
    check('CLI usage error (one-point line) → exit 2', usage.status === 2);
    const noMax = spawnSync(process.execPath, [BIN, 'doorsnede', FILES.snapshot, '--lijn', '0,0;100,0', '--uit', join(tmp, 'z.json')], { encoding: 'utf8' });
    check('--max-dwars is required (input, not a default) → exit 2', noMax.status === 2 && /--max-dwars/.test(noMax.stderr));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (failures) {
  console.error(`\n${failures} site check(s) FAILED.`);
  process.exit(1);
}
console.log('\nAll site checks passed.');
