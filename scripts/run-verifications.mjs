// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const checks = ['golden:wasm-check', 'golden:check', ...Object.keys(scripts).filter((name) => name.startsWith('verify:'))];
// These commands repeat checks above, some of which share temporary source paths.
const aggregates = ['verify:core', 'verify:arc-length', 'verify:gpu', 'verify:hs-acceptance'];
const env = {
  ...process.env,
  PLAYWRIGHT: process.env.PLAYWRIGHT || fileURLToPath(new URL('../node_modules/playwright', import.meta.url))
};
await test('verification and golden commands', { concurrency: 6 }, async (suite) => {
  const runCheck = (name) => suite.test(name, async (check) => {
    try {
      const { stdout } = await run(process.execPath, [process.env.npm_execpath, 'run', name], {
        env, maxBuffer: 4 * 1024 * 1024
      });
      if (name.startsWith('golden:')) check.diagnostic(stdout.trim());
    } catch (error) {
      check.diagnostic([error.stdout, error.stderr].filter(Boolean).join('\n').trim());
      throw error;
    }
  });
  await Promise.all(checks.filter((name) => !aggregates.includes(name)).map(runCheck));
  for (const name of aggregates) await runCheck(name);
});
