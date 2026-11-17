#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// madep-cp headless CLI — the app's own modules without the browser.
//
//   madep-cp --versie
//   madep-cp interpreteer <bestand…> --uit <project.madep.json> [--methode <id>] [--param <id>] [--naam <naam>]
//   madep-cp doorsnede <project.madep.json> --lijn "x1,y1;x2,y2[;…]" --max-dwars <m>
//            [--posities <posities.json>] [--cpts id,id,…] [--terrein <profiel.json>] --uit <doorsnede.json>
//
// stdout: one JSON object ({"ok": true, …} or {"ok": false, "fout": {code, tekst, redenen}});
// stderr: the human report. Exit code 0 = done, 1 = refused (nothing written), 2 = wrong usage.
// Documentation: docs/features/headless-cli.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { toolInfo } from '../src/lib/cpt-app/headless/version.js';
import { Refusal, UsageError } from '../src/lib/cpt-app/headless/refusal.js';
import { canonicalJson, sha256Hex } from '../src/lib/cpt-app/headless/json.js';
import { parseLine } from '../src/lib/cpt-app/site/polyline.js';

// The app's Stage 6 state schema (needed for a fresh CPT state) reaches a TypeScript module
// (src/lib/styles/theme.ts); Node runs it only with type stripping (default from 22.18 / 23.6).
// The engine modules are therefore loaded after this check, with a clear message instead of a
// loader error.
async function engine() {
  if (!process.features?.typescript) {
    throw new UsageError(
      `Node ${process.versions.node} voert geen TypeScript uit (type stripping); gebruik Node ≥ 22.18 of start met --experimental-strip-types`
    );
  }
  const [{ interpretFiles }, { buildSection }] = await Promise.all([
    import('../src/lib/cpt-app/headless/interpret.js'),
    import('../src/lib/cpt-app/site/section.js')
  ]);
  return { interpretFiles, buildSection };
}

const HELP = `madep-cp — headless ingang van madep-cp

  madep-cp --versie
  madep-cp interpreteer <bestand…> --uit <project.madep.json> [--methode <id>] [--param <id>] [--naam <projectnaam>]
  madep-cp doorsnede <project.madep.json> --lijn "x1,y1;x2,y2[;…]" --max-dwars <m>
           [--posities <posities.json>] [--cpts id,id,…] [--terrein <profiel.json>] --uit <doorsnede.json>

  --methode   robertson | robertson2016 | cur3 | nen6740 | sb260   (standaard: die van de app, robertson2016)
  --param     sb260 | def                                           (standaard: sb260)

Afsluitcode: 0 uitgevoerd, 1 geweigerd (niets geschreven), 2 verkeerd gebruik.
Zie docs/features/headless-cli.md.
`;

const VALUE_FLAGS = new Set(['--uit', '--methode', '--param', '--naam', '--lijn', '--max-dwars', '--posities', '--cpts', '--terrein']);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--versie' || a === '--help' || a === '-h') {
      flags[a] = true;
    } else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(0, eq) : a;
      if (!VALUE_FLAGS.has(key)) throw new UsageError(`onbekende optie ${key}`);
      const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (value == null) throw new UsageError(`${key} verwacht een waarde`);
      if (key in flags) throw new UsageError(`${key} meer dan eens opgegeven`);
      flags[key] = value;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function allowOnly(flags, allowed) {
  const extra = Object.keys(flags).filter((k) => !allowed.includes(k));
  if (extra.length) throw new UsageError(`optie(s) niet toegelaten hier: ${extra.join(', ')}`);
}

function readJsonFile(path, what) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new UsageError(`${what} niet leesbaar: ${path} (${err.code || err.message})`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Refusal(`${what} is geen geldige JSON: ${path}`, [err.message]);
  }
}

function readBytes(path, what) {
  try {
    return readFileSync(path);
  } catch (err) {
    throw new UsageError(`${what} niet leesbaar: ${path} (${err.code || err.message})`);
  }
}

async function cmdInterpreteer(positional, flags, tool) {
  allowOnly(flags, ['--uit', '--methode', '--param', '--naam']);
  if (!positional.length) throw new UsageError('interpreteer: geen bestanden opgegeven');
  if (!flags['--uit']) throw new UsageError('interpreteer: --uit ontbreekt');
  const files = positional.map((p) => ({ name: basename(p), bytes: readBytes(p, 'bestand') }));
  const { interpretFiles } = await engine();
  const { text, report, snapshot } = await interpretFiles(files, {
    methode: flags['--methode'],
    param: flags['--param'],
    naam: flags['--naam'],
    appVersion: tool.versie
  });
  report.forEach((l) => process.stderr.write(l + '\n'));
  writeFileSync(flags['--uit'], text);
  return { ok: true, uit: flags['--uit'], sha256: sha256Hex(Buffer.from(text, 'utf8')), sonderingen: snapshot.project.cpts.map((c) => c.id) };
}

async function cmdDoorsnede(positional, flags, tool) {
  allowOnly(flags, ['--uit', '--lijn', '--max-dwars', '--posities', '--cpts', '--terrein']);
  if (positional.length !== 1) throw new UsageError('doorsnede: geef precies één projectbestand (.madep.json)');
  for (const f of ['--lijn', '--max-dwars', '--uit']) if (!flags[f]) throw new UsageError(`doorsnede: ${f} ontbreekt`);
  let lijn;
  try {
    lijn = parseLine(flags['--lijn']);
  } catch (err) {
    throw new UsageError(`--lijn: ${err.message}`);
  }
  const maxDwars = Number(flags['--max-dwars']);
  if (flags['--max-dwars'].trim() === '' || !Number.isFinite(maxDwars) || maxDwars < 0) throw new UsageError('--max-dwars moet een getal ≥ 0 zijn (m)');
  const cptIds = flags['--cpts'] != null ? flags['--cpts'].split(',').map((s) => s.trim()).filter(Boolean) : null;
  if (cptIds && !cptIds.length) throw new UsageError('--cpts is leeg');
  const posities = flags['--posities'] != null ? readJsonFile(flags['--posities'], '--posities') : null;
  if (posities != null && (typeof posities !== 'object' || Array.isArray(posities))) {
    throw new Refusal('--posities moet een JSON-object {"<id>": {"x": …, "y": …, "maaiveld": …}} zijn');
  }
  const terrein = flags['--terrein'] != null ? readJsonFile(flags['--terrein'], '--terrein') : null;
  const snapshotBytes = readBytes(positional[0], 'projectbestand');
  const { buildSection } = await engine();
  const doc = buildSection({ snapshotBytes, lijn, maxDwars, posities, cptIds, terrein, tool });
  const text = canonicalJson(doc);
  doc.waarschuwingen.forEach((w) => process.stderr.write(`waarschuwing: ${w}\n`));
  doc.uitgesloten.forEach((u) => process.stderr.write(`uitgesloten: ${u.id} — ${u.reden}\n`));
  writeFileSync(flags['--uit'], text);
  return {
    ok: true,
    uit: flags['--uit'],
    sha256: sha256Hex(Buffer.from(text, 'utf8')),
    sonderingen: doc.sonderingen.map((s) => s.id),
    eenheden: doc.eenheden.length
  };
}

async function main(argv) {
  const { positional, flags } = parseArgs(argv);
  if (flags['--help'] || flags['-h'] || (!positional.length && !flags['--versie'])) {
    process.stdout.write(HELP);
    return positional.length || flags['--help'] || flags['-h'] ? 0 : 2;
  }
  const tool = toolInfo();
  if (flags['--versie']) {
    if (positional.length || Object.keys(flags).length > 1) throw new UsageError('--versie neemt geen andere argumenten');
    process.stdout.write(JSON.stringify({ naam: tool.naam, versie: tool.versie, commit: tool.commit }) + '\n');
    return 0;
  }
  const [cmd, ...rest] = positional;
  let result;
  if (cmd === 'interpreteer') result = await cmdInterpreteer(rest, flags, tool);
  else if (cmd === 'doorsnede') result = await cmdDoorsnede(rest, flags, tool);
  else throw new UsageError(`onbekend commando "${cmd}" (interpreteer, doorsnede, --versie)`);
  process.stdout.write(JSON.stringify(result) + '\n');
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    if (err instanceof Refusal) {
      process.stderr.write(`GEWEIGERD (${err.code}): ${err.message}\n`);
      err.reasons.forEach((r) => process.stderr.write(`  - ${r}\n`));
      process.stdout.write(JSON.stringify({ ok: false, fout: { code: err.code, tekst: err.message, redenen: err.reasons } }) + '\n');
      process.exit(1);
    }
    if (err instanceof UsageError) {
      process.stderr.write(`verkeerd gebruik: ${err.message}\n\n${HELP}`);
      process.stdout.write(JSON.stringify({ ok: false, fout: { code: 'VERKEERD_GEBRUIK', tekst: err.message, redenen: [] } }) + '\n');
      process.exit(2);
    }
    process.stderr.write(`interne fout: ${err?.stack || err}\n`);
    process.exit(3);
  }
);
