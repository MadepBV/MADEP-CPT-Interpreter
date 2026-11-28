// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { ROOT, sha256Hex } from '../lib/store.mjs';

export const name = 'headless-gef';
export const tolerance = 'pure';
export const description = 'Headless GEF interpretation and multi-CPT stratigraphy';

function run(...args) {
  return JSON.parse(execFileSync(process.execPath, [join(ROOT, 'bin/madep-cp.mjs'), ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }));
}

export async function* cases(ctx) {
  const dir = mkdtempSync(join(tmpdir(), 'madep-cp-golden-gef-'));
  try {
    const fixtures = Object.keys(ctx.manifest.fixtures).filter((key) => key.startsWith('cpt/') && key.endsWith('.gef')).sort();
    for (const fixture of fixtures) {
      const snapshot = join(dir, 'single.madep.json');
      const result = run('interpreteer', ctx.fixtures.path(fixture), '--uit', snapshot);
      const sha256 = sha256Hex(readFileSync(snapshot));
      assert.equal(result.sha256, sha256);
      yield { id: basename(fixture, '.gef') + '.interpreteer', value: { sha256, sonderingen: result.sonderingen } };
    }

    const snapshot = join(dir, 'set.madep.json');
    const result = run('interpreteer', ...fixtures.map(ctx.fixtures.path), '--uit', snapshot);
    const posities = join(dir, 'posities.json');
    writeFileSync(posities, JSON.stringify(Object.fromEntries(result.sonderingen.map((id, i) => [
      id, { x: 104900 + i * 15, y: 193800, maaiveld: 10 + i / 10, grondwater: 1.5 }
    ]))));
    const out = join(dir, 'stratigrafie');
    const exported = run('stratigrafie', snapshot, '--uit', out, '--posities', posities, '--datum', '2026-11-28');
    const db4 = 'EP_GeologicProfile.db4';
    const files = ['stratigrafie.json', 'eenheden.csv', 'soilin.json', 'soilin.html', db4];
    assert.deepEqual(Object.keys(exported.bestanden).sort(), files.toSorted());
    for (const file of files) {
      assert.equal(exported.bestanden[file], sha256Hex(readFileSync(join(out, file))), file);
    }
    const report = JSON.parse(readFileSync(join(out, 'stratigrafie.json'), 'utf8'));
    assert.match(report.tool.commit, /^[0-9a-f]{40}(\+niet-gecommit)?$/);
    report.tool.commit = '<checkout>';
    const bytes = readFileSync(join(out, db4));
    assert.equal(bytes.readUInt32LE(12), bytes.length - 16);
    // zlib versions may encode identical DB4 payloads differently.
    report.bestanden[db4] = {
      header: bytes.subarray(0, 12).toString('hex'),
      payloadSha256: sha256Hex(inflateSync(bytes.subarray(16)))
    };
    yield { id: 'set.stratigrafie', value: report };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
