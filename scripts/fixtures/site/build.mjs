#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The constructed site of scripts/verify_site.mjs: four synthetic CPTs near a line along the
// x-axis, one of them 12 m beside it. Fictitious data, no project behind it.
//
//   id  x     y     maaiveld   layers (depth below surface, m)
//   S1  10     2    10.00      clay cover 0–1 · sand 1–3 · clay 3–8 · sand 8–15
//   S2  40    −3    10.50      sand 0–3 · PEAT LENS 3–4 · clay 4–8.5 · sand 8.5–15
//   S3  70    12    11.00      sand 0–3.2 · clay 3.2–8 · sand 8–15          (12 m left of the line)
//   S4  95     1     9.80      sand 0–2.8 · clay 2.8–7.8 · sand 7.8–15
//
// Built through the headless CPT state and the app's own snapshot builder, so the file is a
// real .madep.json. `node scripts/fixtures/site/build.mjs --write` rewrites the committed files;
// verify_site.mjs checks that they still equal what this module builds.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newCptState } from '../../../src/lib/cpt-app/headless/cpt-state.js';
import { buildProjectSnapshot } from '../../../src/lib/cpt-app/project-io/snapshot.js';

export const DIR = dirname(fileURLToPath(import.meta.url));

function layer(id, top, bot, type, subtype, p) {
  return { id, top, bot, type, subtype, avgQc: p.qc, avgFs: +((p.qc * p.rf) / 100).toFixed(5), avgRf: p.rf, rfIndeterminate: false, g: p.g, gs: p.gs, phi: p.phi, c: p.c, cu: p.cu, ovr: {} };
}
const SAND = (top, bot, qc = 12) => ['Sand', 'zand, matig', { qc, rf: 0.7, g: 18, gs: 20, phi: 32, c: 0, cu: 0 }, top, bot];
const CLAY = (top, bot) => ['Clay', 'klei, matig vast', { qc: 1.2, rf: 4, g: 17, gs: 17, phi: 22, c: 5, cu: 50 }, top, bot];
const SOFT = (top, bot) => ['Clay', 'klei, weinig vast', { qc: 0.5, rf: 4.5, g: 14, gs: 14, phi: 17.5, c: 0, cu: 25 }, top, bot];
const PEAT = (top, bot) => ['Peat / organic', 'veen, matig vast', { qc: 0.6, rf: 7, g: 12, gs: 12, phi: 15, c: 2, cu: 20 }, top, bot];

const SITE = [
  { id: 'S1', x: 10, y: 2, elev: 10.0, layers: [SOFT(0, 1), SAND(1, 3), CLAY(3, 8), SAND(8, 15, 15)] },
  { id: 'S2', x: 40, y: -3, elev: 10.5, layers: [SAND(0, 3), PEAT(3, 4), CLAY(4, 8.5), SAND(8.5, 15, 15)] },
  { id: 'S3', x: 70, y: 12, elev: 11.0, layers: [SAND(0, 3.2), CLAY(3.2, 8), SAND(8, 15, 15)] },
  { id: 'S4', x: 95, y: 1, elev: 9.8, layers: [SAND(0, 2.8), CLAY(2.8, 7.8), SAND(7.8, 15, 15)] }
];

export function siteProject() {
  const cpts = SITE.map((s, i) => {
    const cpt = newCptState(`CPT-${i + 1}`);
    cpt.id = s.id;
    cpt.x = s.x;
    cpt.y = s.y;
    cpt.elev = s.elev;
    cpt.elevSource = 'opgegeven';
    cpt.wt = 1.5;
    cpt.layers = s.layers.map(([type, subtype, p, top, bot], k) => layer(k, top, bot, type, subtype, p));
    // one reading per metre down to 15 m (only the end depth matters for the section)
    cpt.data = Array.from({ length: 15 }, (_, k) => {
      const z = k + 1;
      const l = cpt.layers.find((ly) => z > ly.top && z <= ly.bot);
      return { z, qc: l.avgQc, fs: l.avgFs, rf: l.avgRf, u2: null };
    });
    cpt.meta = { fname: `${s.id}.synthetisch`, importFormat: 'synthetisch' };
    return cpt;
  });
  return { name: 'Synthetische site', cpts, activeCptIdx: 0, phase: 'analysis', stratigraphy: null, sectionOrder: cpts.map((_, i) => i) };
}

export function siteSnapshotText(project = siteProject()) {
  return JSON.stringify(buildProjectSnapshot(project, { activeStage: 2, savedAt: '', appVersion: 'fixture' }), null, 1);
}

/** Confirmed positions (civiel's role): S1 moved 1 m along the line, S2 gets another surface level. */
export const POSITIES = {
  S1: { x: 11, y: 2, maaiveld: 10.0 },
  S2: { x: 40, y: -3, maaiveld: 10.6 },
  S3: { x: 70, y: 12, maaiveld: 11.0 },
  S4: { x: 95, y: 1, maaiveld: 9.8 }
};

/** Terrain along the line (0,0)→(100,0): a dip between S1 and S2, a mound between S2 and S4,
    and 0.4 m off the surface level at S4 (> 0.25 m warning threshold). */
export const TERREIN = [
  [0, 10.1],
  [10, 10.05],
  [20, 8.6],
  [30, 9.4],
  [40, 10.45],
  [55, 11.4],
  [67.5, 12.2],
  [80, 10.9],
  [95, 10.2],
  [100, 10.1]
];

export const FILES = {
  snapshot: join(DIR, 'vier-sonderingen.madep.json'),
  posities: join(DIR, 'posities.json'),
  terrein: join(DIR, 'terrein.json')
};

export const contents = () => ({
  snapshot: siteSnapshotText(),
  posities: JSON.stringify(POSITIES, null, 1) + '\n',
  terrein: JSON.stringify(TERREIN) + '\n'
});

if (process.argv.includes('--write')) {
  const c = contents();
  for (const k of Object.keys(FILES)) writeFileSync(FILES[k], c[k]);
  console.log('geschreven:', Object.values(FILES).join(', '));
}
