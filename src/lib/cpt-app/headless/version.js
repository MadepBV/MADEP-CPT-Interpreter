// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/version.js — `madep-cp --versie`: name, package.json version and the git commit
// the CLI runs from, so a caller (civiel) can record exactly which code produced a file.
// A working tree with any change (tracked or untracked) is marked `+niet-gecommit`: the
// output then cannot be reproduced from the commit alone. Without git (an exported tree)
// the commit is `onbekend` — never guessed.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/** Repository root (this file lives in src/lib/cpt-app/headless/). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

function git(args) {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
}

/** @returns {{naam: string, versie: string, commit: string}} */
export function toolInfo() {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  let commit = 'onbekend';
  try {
    commit = git(['rev-parse', 'HEAD']).trim();
    if (git(['status', '--porcelain']).trim() !== '') commit += '+niet-gecommit';
  } catch {
    commit = 'onbekend';
  }
  return { naam: pkg.name, versie: pkg.version, commit };
}
