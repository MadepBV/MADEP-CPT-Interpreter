// SPDX-License-Identifier: AGPL-3.0-or-later
// Slice base on layered soil (IA-04): the base strength comes from the material at the base, layer and phreatic
// crossings are protected cuts. Twenty layered circle results against the independent values of the reviewer's
// script (scripts/fixtures/bishop-layered-slice-base/README.md), on both soil sources, at 5e-4.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildBishopModelFromStageLayers,
  debugAnalyzeCircleForTest,
  debugBaseMaterialForTest
} from '../src/lib/cpt-app/stage6-bishop.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'bishop-layered-slice-base', 'circles.json'), 'utf8')
);
const TOL = fixture.tolerance;

const failures = [];
const rows = [];
let checked = 0;

for (const soilSource of ['regions', 'legacy-bands']) {
  for (const c of fixture.cases) {
    const model = buildBishopModelFromStageLayers(c.layers, c.bishopState, { includeLegacyBands: true });
    for (const circle of c.circles) {
      const run = debugAnalyzeCircleForTest({
        model,
        entry: circle.entry,
        exit: circle.exit,
        center: circle.center,
        searchConfig: c.searchConfig,
        solverConfig: c.solverConfig,
        spencerConfig: c.spencerConfig,
        soilSource
      });
      if (!run.slices) {
        failures.push(`${soilSource} ${circle.id}: no slices (${run.reason})`);
        continue;
      }
      // No slice base straddles a material boundary: the material at both base ends is the base material
      // (on a boundary, at the end itself, one of the two sides).
      run.slices.forEach((s, i) => {
        [
          [s.xL, s.yBaseL],
          [s.xR, s.yBaseR]
        ].forEach(([x, y]) => {
          const inside = (y0) => {
            const b = (model.legacyBands || []).find((band) => {
              const upper = band.topFollowsTerrain ? Infinity : band.topY;
              return y0 <= upper && y0 >= band.botY;
            });
            return b?.material?.id;
          };
          const ids = new Set([inside(y + 1e-4), inside(y - 1e-4)]);
          if (!ids.has(s.baseMaterial.id)) {
            failures.push(`${soilSource} ${circle.id}: slice ${i + 1} base material ${s.baseMaterial.id} absent at x = ${x}`);
          }
        });
      });
      const values = { bishop: run.bishop.FS, spencer: run.spencer.converged ? run.spencer.F : NaN };
      for (const [method, expected] of Object.entries(circle.reference)) {
        const got = values[method];
        checked += 1;
        const diff = got - expected;
        rows.push(`${soilSource.padEnd(12)} ${circle.id.padEnd(32)} ${method.padEnd(7)} ${got.toFixed(5)} ref ${expected.toFixed(5)} diff ${diff.toExponential(1)} (v0.6.0 ${circle.madepCpV060[method].toFixed(5)})`);
        if (!(Math.abs(diff) <= TOL)) {
          failures.push(`${soilSource} ${circle.id} ${method}: ${got} vs independent ${expected} (diff ${diff.toExponential(2)})`);
        }
      }
    }
  }
}

// A base on a boundary takes the side with the lower c' + sigma'v tan(phi') [deltares-d-stability-2024, p. 102-103]
// [NL]; off the boundary, the material at the base. Upper layer c' = 0, phi' = 35 deg; lower c' = 20 kPa,
// phi' = 10 deg: the upper side is weaker at sigma'v = 10 kPa (7.0 < 21.8 kPa), the lower at 100 kPa (70.0 > 37.6).
{
  const base = fixture.cases[0];
  const layers = [
    { ...base.layers[0], c: 0, phi: 35 },
    { ...base.layers[1], c: 20, phi: 10 }
  ];
  const model = buildBishopModelFromStageLayers(layers, base.bishopState, { includeLegacyBands: true });
  const [upper, lower] = model.materials.map((m) => m.id);
  const boundaryY = model.boundaryYs[0];
  const probes = [
    [boundaryY, 10, upper],
    [boundaryY, 100, lower],
    [boundaryY + 0.01, 100, upper],
    [boundaryY - 0.01, 10, lower]
  ];
  for (const soilSource of ['regions', 'legacy-bands']) {
    for (const [y, sigma, expected] of probes) {
      const got = debugBaseMaterialForTest(model, 5, y, sigma, soilSource)?.id;
      checked += 1;
      if (got !== expected) failures.push(`${soilSource} base at y = ${y}, sigma'v = ${sigma}: ${got}, expected ${expected}`);
    }
  }
}

if (process.argv.includes('--table')) console.log(rows.join('\n'));
if (failures.length) {
  console.error(`verify_bishop_layered_slice_base: ${failures.length} failure(s)\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`verify_bishop_layered_slice_base: ${checked} checks passed (circle results within ${TOL} of the independent values, base on a boundary)`);
