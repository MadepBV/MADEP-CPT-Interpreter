// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/pdf.js — print an HTML file to PDF with a headless Chromium-based browser (the
// report's own print stylesheet, A4). The browser is MADEP_CP_CHROMIUM when set, otherwise the
// first one found in the usual places. It runs with a throw-away profile, so a browser the user
// has open is never touched. PDF bytes carry a creation date: not byte-reproducible, unlike the
// other outputs.

import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge'
];

/** Path of the browser to print with, or null. */
export function findChromium(env = process.env) {
  if (env.MADEP_CP_CHROMIUM) return existsSync(env.MADEP_CP_CHROMIUM) ? env.MADEP_CP_CHROMIUM : null;
  return CANDIDATES.find((p) => existsSync(p)) || null;
}

/** Print `htmlPath` to `pdfPath`; throws with the browser's stderr on failure. */
export function printPdf(browser, htmlPath, pdfPath, timeoutMs = 120000) {
  const profile = mkdtempSync(join(tmpdir(), 'madep-cp-pdf-'));
  try {
    const out = resolve(pdfPath);
    const r = spawnSync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        `--user-data-dir=${profile}`,
        '--no-pdf-header-footer',
        `--print-to-pdf=${out}`,
        pathToFileURL(resolve(htmlPath)).href
      ],
      { encoding: 'utf8', timeout: timeoutMs }
    );
    if (r.error || !existsSync(out) || statSync(out).size === 0) {
      throw new Error(`PDF niet aangemaakt met ${browser}: ${r.error?.message || (r.stderr || '').trim().split('\n').slice(-3).join(' | ')}`);
    }
    return out;
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}
