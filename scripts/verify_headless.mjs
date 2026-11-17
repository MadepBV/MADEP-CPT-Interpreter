#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Verification of the headless `interpreteer` chain (src/lib/cpt-app/headless/, bin/madep-cp.mjs):
//   [1] every golden CPT fixture that imports without the review dialog gives the same rows /
//       sources / meta as tests/golden/node/import, the same classification as
//       node/classification and the same layers as node/layers (smart merge, app defaults) — for
//       all five classification methods, compared as the golden text, byte for byte
//   [2] the files that need the review dialog are refused, with the reason
//   [3] the snapshot is valid, survives applyProjectSnapshot, and two runs give the same bytes
//       (savedAt stays empty); a multi-file run gives the app's ids and order
//   [4] the review gate on synthetic GEF variants (units, u2, #COLUMNVOID) and #XYID / #ZID
//   [5] method labels: every method id carries its land; NL methods are labelled NL; the Tabel 3
//       route is BE with its source and `verificatie: lopend`
//   [6] the CLI: exit codes 0 / 1 / 2, nothing written on a refusal, --versie
//   [7] the controller itself (loaded under Node by the golden harness): its newCptState() equals
//       the headless one key by key, and a headless snapshot restores onto the controller's
//       newCptState — the proof the WP asks for instead of exporting from the controller

import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { interpretFiles, parseCptFile, interpretParsed } from '../src/lib/cpt-app/headless/interpret.js';
import { newCptState } from '../src/lib/cpt-app/headless/cpt-state.js';
import { readGefXyid, readGefZid } from '../src/lib/cpt-app/headless/gef-xyid.js';
import { classificationMethod, parameterMethod, tabel3Origin, CLASSIFICATION_METHODS } from '../src/lib/cpt-app/headless/methods.js';
import { validateProjectSnapshot, applyProjectSnapshot } from '../src/lib/cpt-app/project-io/snapshot.js';
import { normalize } from './golden/lib/normalize.mjs';
import { stableJson, ROOT, GOLDEN } from './golden/lib/store.mjs';

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) console.log(`  ok  ${label}`);
  else {
    failures += 1;
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const FIX = join(GOLDEN, 'fixtures');
const manifest = JSON.parse(readFileSync(join(FIX, 'manifest.json'), 'utf8'));
const goldenText = (rel) => readFileSync(join(GOLDEN, rel), 'utf8');
const sameAsGolden = (rel, value) => {
  const expected = goldenText(rel);
  const actual = stableJson(normalize(value));
  return { ok: expected === actual, detail: expected === actual ? '' : `${rel} differs` };
};

/* Every file fixture of the import suite (the state-injection fixture is not a file). */
const fileFixtures = Object.entries(manifest.fixtures)
  .filter(([k, e]) => k.startsWith('cpt/') && e.role !== 'aux' && !k.endsWith('.state.json'))
  .map(([k, e]) => ({ file: k.slice(4), role: e.role }));
const METHODS = ['robertson', 'robertson2016', 'cur3', 'nen6740', 'sb260'];
const EXPECTED_REFUSED = {
  'layered.csv': /geen eenheid/,
  'layered-comma.csv': /scheidingsteken/
};

// ── [1] / [2] goldens ──────────────────────────────────────────────────────────────────────────
console.log('\n[1] interpreteer = the goldens (import, classification, layers)');
const accepted = [];
for (const { file, role } of fileFixtures) {
  const bytes = readFileSync(join(FIX, 'cpt', file));
  const { parsed, reasons } = await parseCptFile(file, bytes);
  if (reasons.length) {
    const want = EXPECTED_REFUSED[file];
    check(`${file}: refused for the review dialog (${reasons.length} reason(s))`, !!want && reasons.some((r) => want.test(r)), reasons.join(' | '));
    continue;
  }
  check(`${file}: accepted without review`, !EXPECTED_REFUSED[file]);
  accepted.push(file);

  // import golden: state right after the import (Stage 1)
  const { snapshot } = await interpretFiles([{ name: file, bytes }]);
  const cpt = snapshot.project.cpts[0];
  const pick = {
    id: cpt.id, data: cpt.data, wt: cpt.wt, wtFromFile: cpt.wtFromFile, wtSource: cpt.wtSource,
    elev: cpt.elev, elevFromFile: cpt.elevFromFile, elevSource: cpt.elevSource, x: cpt.x, y: cpt.y,
    meta: cpt.meta, assumedRf: cpt.assumedRf, method: cpt.method, _maxStage: 0
  };
  const imp = sameAsGolden(`node/import/${file}.json`, pick);
  check(`${file}: rows, sources, meta = node/import/${file}.json`, imp.ok, imp.detail);
  check(`${file}: stage rail at the layer table (_maxStage 2)`, cpt._maxStage === 2);

  if (role !== 'profile') continue;
  const base = file.replace(/\.gef$/, '');
  for (const method of METHODS) {
    const c = interpretParsed(newCptState('CPT-1'), parsed, file, { methode: method });
    const cls = sameAsGolden(`node/classification/${base}.${method}.json`, {
      classified: c.classified,
      rfAssumedCount: c.rfAssumedCount,
      useSB260params: c.useSB260params,
      cbodyRows: c.classified.length,
      layerCount: c.layers.length
    });
    check(`${base} ${method}: classification = golden`, cls.ok, cls.detail);
    const lay = sameAsGolden(`node/layers/${base}.${method}.smart.json`, c.layers);
    check(`${base} ${method}: layers = golden (smart merge, defaults)`, lay.ok, lay.detail);
  }
  // the default run of `interpreteer` is the robertson2016 one
  const def = sameAsGolden(`node/layers/${base}.robertson2016.smart.json`, cpt.layers);
  check(`${base}: interpreteer default (robertson2016) layers = golden`, def.ok, def.detail);
}
console.log('\n[2] files that need the review dialog');
for (const f of Object.keys(EXPECTED_REFUSED)) {
  let refused = null;
  try {
    await interpretFiles([{ name: f, bytes: readFileSync(join(FIX, 'cpt', f)) }]);
  } catch (err) {
    refused = err;
  }
  check(`${f}: interpretFiles refuses (code ${refused?.code})`, refused?.name === 'Refusal' && refused.reasons.every((r) => r.startsWith(`${f}: `)));
}

// ── [3] snapshot ──────────────────────────────────────────────────────────────────────────────
console.log('\n[3] snapshot validity, round trip, determinism');
{
  const files = ['layered.gef', 'sand-only.gef', 'clay-only.gef'].map((f) => ({ name: f, bytes: readFileSync(join(FIX, 'cpt', f)) }));
  const a = await interpretFiles(files, { naam: 'Proef' });
  const b = await interpretFiles(files, { naam: 'Proef' });
  check('two runs give the same bytes', a.text === b.text);
  check('savedAt is empty', a.snapshot.savedAt === '');
  check('validateProjectSnapshot accepts it', validateProjectSnapshot(JSON.parse(a.text)));
  check('ids from the file names, in file order', a.snapshot.project.cpts.map((c) => c.id).join(',') === 'layered,sand-only,clay-only');
  check('project name, phase, stage, order', a.snapshot.project.name === 'Proef' && a.snapshot.project.phase === 'analysis' && a.snapshot.project.activeStage === 2 && a.snapshot.project.sectionOrder.join(',') === '0,1,2');
  check('no runtime keys saved', a.snapshot.project.cpts.every((c) => !('charts' in c) && !('chartsReady' in c) && !('stage6Cache' in c)));
  check('GEF #XYID is not adopted (x, y stay null like the app)', a.snapshot.project.cpts.every((c) => c.x === null && c.y === null));
  const live = { name: '', cpts: [], activeCptIdx: 0, phase: 'analysis', stratigraphy: null, sectionOrder: [] };
  const pos = applyProjectSnapshot(live, JSON.parse(a.text), { newCptState });
  const strip = (c) => {
    const { charts, chartsReady, stage6Cache, ...rest } = c;
    return rest;
  };
  check('applyProjectSnapshot restores every CPT identically', JSON.stringify(live.cpts.map(strip)) === JSON.stringify(a.snapshot.project.cpts));
  check('applyProjectSnapshot position (cpt 0, stage 2, analysis)', pos.activeCptIdx === 0 && pos.activeStage === 2 && pos.phase === 'analysis');
  const one = await interpretFiles([files[0]]);
  check('single file: first CPT state is CPT-1 renamed to the file name', one.snapshot.project.cpts[0].id === 'layered');
  let dup = null;
  try {
    await interpretFiles([files[0], { name: 'layered.gef', bytes: files[0].bytes }]);
  } catch (err) {
    dup = err;
  }
  check('two files with the same name are refused (DUBBELE_NAAM)', dup?.code === 'DUBBELE_NAAM');
}

// ── [4] review gate and #XYID ─────────────────────────────────────────────────────────────────
console.log('\n[4] review gate on GEF variants, #XYID / #ZID');
{
  const layered = readFileSync(join(FIX, 'cpt', 'layered.gef'), 'utf8');
  const variant = (fn) => ({ name: 'v.gef', bytes: Buffer.from(fn(layered), 'utf8') });
  const refusedFor = async (file) => {
    try {
      await interpretFiles([file]);
      return null;
    } catch (err) {
      return err.reasons?.join(' | ') || err.message;
    }
  };
  const u2kpa = await refusedFor(variant((t) => t.replace('#COLUMNINFO= 5, MPa, Waterspanning u2, 6', '#COLUMNINFO= 5, kPa, Waterspanning u2, 6')));
  check('u2 column in kPa → refused (madep-cp adds u2 to qc in MPa)', /u2/.test(u2kpa || ''), u2kpa);
  const qcNoUnit = await refusedFor(variant((t) => t.replace('#COLUMNINFO= 2, MPa, Conusweerstand qc, 2', '#COLUMNINFO= 2, -, Conusweerstand qc, 2')));
  check('qc unit not declared → refused (no magnitude guess)', /qc/.test(qcNoUnit || ''), qcNoUnit);
  const depthCm = await refusedFor(variant((t) => t.replace('#COLUMNINFO= 1, m, Sondeerlengte, 1', '#COLUMNINFO= 1, cm, Sondeerlengte, 1')));
  check('depth unit cm → refused', /diepte/.test(depthCm || ''), depthCm);
  // a void fs value on one data line: the parser would keep -9999 MPa as a reading
  const lines = layered.split('\n');
  const eoh = lines.findIndex((l) => l.startsWith('#EOH'));
  const cells = lines[eoh + 10].trim().split(/\s+/);
  cells[2] = '-9999.000';
  lines[eoh + 10] = cells.join(' ');
  const voided = await refusedFor({ name: 'v.gef', bytes: Buffer.from(lines.join('\n'), 'utf8') });
  check('#COLUMNVOID fs value the parser would keep → refused', /COLUMNVOID/.test(voided || ''), voided);
  check('unchanged layered.gef passes', (await refusedFor(variant((t) => t))) === null);

  const withXy = (code) => layered.replace('#ZID=', `#XYID= ${code}, 152345.12, 212345.67, 0.01, 0.01\n#ZID=`);
  const xy72 = readGefXyid(withXy('32000'));
  check('#XYID 32000 → Lambert 72', xy72?.stelsel === 'lambert72' && xy72.x === 152345.12 && xy72.y === 212345.67);
  const xyRd = readGefXyid(withXy('31000'));
  check('#XYID 31000 → onbekend (not assumed)', xyRd?.stelsel === 'onbekend' && xyRd.code === '31000');
  check('no #XYID → null', readGefXyid(layered) === null);
  check('#ZID 31000 → hoogtestelsel onbekend', readGefZid(layered)?.hoogtestelsel === 'onbekend' && readGefZid(layered).z === 10);
  check('#ZID 32001 → TAW', readGefZid(layered.replace('#ZID= 31000', '#ZID= 32001'))?.hoogtestelsel === 'TAW');
  const r = await interpretFiles([{ name: 'xy.gef', bytes: Buffer.from(withXy('32000'), 'utf8') }]);
  check('#XYID shown on stderr, never in the snapshot', r.snapshot.project.cpts[0].x === null && r.report.some((l) => /#XYID code 32000/.test(l) && /Lambert 72/.test(l) && /niet in de snapshot/.test(l)));
}

// ── [5] methods ───────────────────────────────────────────────────────────────────────────────
console.log('\n[5] method labels');
{
  check('NEN 6740 is NL', classificationMethod('nen6740').land === 'NL');
  check('CUR is NL', classificationMethod('cur3').land === 'NL');
  check('Robertson 1990 / 2016 are INT', classificationMethod('robertson').land === 'INT' && classificationMethod('robertson2016').land === 'INT');
  const t3 = parameterMethod('sb260');
  check('Tabel 3 route (sb260) is BE with source, edition and verification "lopend"', t3.land === 'BE' && t3.bron === 'buildwise-ec7-beschoeiingen-2022, Tabel 3' && t3.editie === 'ANB:2022 via Buildwise 2022' && t3.verificatie === 'lopend' && JSON.stringify(classificationMethod('sb260')) === JSON.stringify({ ...t3, id: 'sb260' }));
  check('DEF table is onbekend', parameterMethod('def').land === 'onbekend' && !parameterMethod('def').verificatie);
  check('only the Tabel 3 route is labelled BE', Object.keys(CLASSIFICATION_METHODS).filter((id) => classificationMethod(id).land === 'BE').join() === 'sb260');
  {
    const { snapshot } = await interpretFiles([{ name: 'layered.gef', bytes: readFileSync(join(FIX, 'cpt', 'layered.gef')) }]);
    const cpt = snapshot.project.cpts[0];
    check('layered.gef: every layer carries its Tabel 3 row values (origin tabel3)', cpt.layers.every((l) => tabel3Origin(cpt, l) === 'tabel3'));
    const def = { ...cpt.layers[0], phi: cpt.layers[0].phi + 1 };
    check('a layer off its Tabel 3 row is "def", with a parameter override "handmatig"', tabel3Origin(cpt, def) === 'def' && tabel3Origin(cpt, { ...def, ovr: { phi: true } }) === 'handmatig');
    check('other parameter routes: no Tabel 3 origin', tabel3Origin({ ...cpt, paramMethod: 'def' }, cpt.layers[0]) === null);
  }
  check('an unknown id is onbekend, not dropped', classificationMethod('xyz').land === 'onbekend');
  const r = await interpretFiles([{ name: 'layered.gef', bytes: readFileSync(join(FIX, 'cpt', 'layered.gef')) }], { methode: 'nen6740', param: 'def' });
  check('stderr report labels nen6740 [NL] and def [onbekend]', r.report.some((l) => l.includes('nen6740 [NL]') && l.includes('def [onbekend]')));
  check('the method id is kept unchanged in the snapshot', r.snapshot.project.cpts[0].method === 'nen6740' && r.snapshot.project.cpts[0].paramMethod === 'def');
  let bad = null;
  try {
    await interpretFiles([{ name: 'layered.gef', bytes: Buffer.from('') }], { methode: 'belgisch' });
  } catch (err) {
    bad = err;
  }
  check('unknown --methode is a usage error', bad?.name === 'UsageError');
}

// ── [6] CLI ───────────────────────────────────────────────────────────────────────────────────
console.log('\n[6] CLI');
{
  const BIN = join(ROOT, 'bin', 'madep-cp.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'madep-cp-headless-'));
  try {
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
    const v = run(['--versie']);
    const info = JSON.parse(v.stdout);
    const head = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    check('--versie: exit 0, keys naam/versie/commit', v.status === 0 && Object.keys(info).join(',') === 'naam,versie,commit');
    check('--versie: name and package.json version', info.naam === 'madep-cp' && info.versie === pkg.version);
    check('--versie: commit = HEAD (+niet-gecommit when dirty)', info.commit === head || info.commit === `${head}+niet-gecommit`, info.commit);

    const out = join(tmp, 'p.madep.json');
    const ok = run(['interpreteer', join(FIX, 'cpt', 'layered.gef'), join(FIX, 'cpt', 'clay-only.gef'), '--uit', out]);
    const expected = await interpretFiles(
      ['layered.gef', 'clay-only.gef'].map((f) => ({ name: f, bytes: readFileSync(join(FIX, 'cpt', f)) })),
      { appVersion: pkg.version }
    );
    check('interpreteer: exit 0, file = interpretFiles()', ok.status === 0 && readFileSync(out, 'utf8') === expected.text, ok.stderr);
    check('interpreteer: one stderr line per CPT with depth, surface level and groundwater source', ['layered', 'clay-only'].every((id) => ok.stderr.split('\n').some((l) => l.startsWith(`${id} (`) && /einddiepte/.test(l) && /maaiveld/.test(l) && /grondwater .*bron: MEASUREMENTVAR 14/.test(l))));
    check('interpreteer: stdout JSON ok', JSON.parse(ok.stdout).ok === true);

    const refusedOut = join(tmp, 'r.madep.json');
    const ref = run(['interpreteer', join(FIX, 'cpt', 'layered.gef'), join(FIX, 'cpt', 'layered.csv'), '--uit', refusedOut]);
    check('interpreteer: a file needing review → exit 1, nothing written', ref.status === 1 && !existsSync(refusedOut) && JSON.parse(ref.stdout).fout.code === 'NAZICHT_NODIG');
    const use = run(['interpreteer', join(FIX, 'cpt', 'layered.gef')]);
    check('interpreteer without --uit → exit 2', use.status === 2);
    const unknown = run(['opruimen']);
    check('unknown command → exit 2', unknown.status === 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ── [7] the controller itself ─────────────────────────────────────────────────────────────────
console.log('\n[7] equality with the controller (golden harness, Tier B)');
{
  const { loadController } = await import('./golden/lib/load-controller.mjs');
  const c = await loadController();
  try {
    const appState = c.api.newCptState('X');
    const ours = newCptState('X');
    check('newCptState: same keys in the same order', Object.keys(appState).join(',') === Object.keys(ours).join(','), `${Object.keys(appState)} vs ${Object.keys(ours)}`);
    check('newCptState: same values (incl. the full Stage 6 defaults)', JSON.stringify(appState) === JSON.stringify(ours));
    const { snapshot } = await interpretFiles(
      ['layered.gef', 'sand-only.gef'].map((f) => ({ name: f, bytes: readFileSync(join(FIX, 'cpt', f)) }))
    );
    const appProject = { name: '', cpts: [], activeCptIdx: 0, phase: 'analysis', stratigraphy: null, sectionOrder: [] };
    applyProjectSnapshot(appProject, JSON.parse(JSON.stringify(snapshot)), { newCptState: c.api.newCptState });
    const strip = (x) => {
      const { charts, chartsReady, stage6Cache, ...rest } = x;
      return rest;
    };
    check('snapshot restores onto the controller newCptState unchanged', JSON.stringify(appProject.cpts.map(strip)) === JSON.stringify(snapshot.project.cpts));
  } finally {
    await c.close();
  }
}

console.log(`\naccepted fixtures: ${accepted.map((f) => basename(f)).join(', ')}`);
if (failures) {
  console.error(`\n${failures} headless check(s) FAILED.`);
  process.exit(1);
}
console.log('\nAll headless checks passed.');
process.exit(0);
