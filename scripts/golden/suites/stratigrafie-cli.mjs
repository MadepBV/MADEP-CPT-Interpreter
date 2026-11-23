// SPDX-License-Identifier: AGPL-3.0-or-later
// Tier A lock of `madep-cp stratigrafie` (headless/stratigraphy.js): the app's stratigraphy store
// with the controller's Stage 4 derivation, on the `multi-3cpt` project fixture (saved manual
// stratigraphy) and on the constructed site of scripts/fixtures/site (confirmed positions and
// groundwater). Every file the command writes is locked: stratigrafie.json, eenheden.csv,
// soilin.json, soilin.html (inlined logo and fonts masked) and EP_GeologicProfile.db4 (size,
// SHA-256 with Node's zlib, parsed back). The refusals are locked with code, text and reasons.
// Parity with the app's own exports (the `stratigraphy/with-stage4-params.*` goldens) is
// checked in scripts/verify_stratigrafie.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildStratigraphy, OUTPUT_FILES } from '../../../src/lib/cpt-app/headless/stratigraphy.js';
import { parseGeologicProfilesPayload } from '../../../src/lib/cpt-app/stratigraphy/scia-db4.js';
import { Refusal } from '../../../src/lib/cpt-app/headless/refusal.js';
import { sha256Hex, ROOT } from '../lib/store.mjs';
import { POSITIES } from '../../fixtures/site/build.mjs';

export const name = 'stratigrafie-cli';
export const tolerance = 'pure';
export const description = 'Headless stratigraphy (madep-cp stratigrafie): units, SOILIN, db4, edits, codes, extensions, carry-over, refusals';

const TOOL = { naam: 'madep-cp', versie: 'golden', commit: 'golden' };
const DATUM = '2026-01-01T00:00:00.000Z';
const dec = (bytes) => new TextDecoder().decode(bytes);
const enc = (v) => new TextEncoder().encode(JSON.stringify(v));

function* outputs(id, r) {
  yield { id: `${id}.stratigrafie`, value: r.doc };
  yield { id: `${id}.eenheden`, kind: 'csv', value: dec(r.files[OUTPUT_FILES.eenheden]) };
  yield { id: `${id}.soilin`, value: JSON.parse(dec(r.files[OUTPUT_FILES.soilin])) };
  yield { id: `${id}.soilin-html`, kind: 'txt', value: dec(r.files[OUTPUT_FILES.html]).replace(/data:[a-z/+0-9]+;base64,[A-Za-z0-9+/=]+/g, 'data:…') };
  const db4 = r.files[OUTPUT_FILES.db4];
  const dv = new DataView(db4.buffer, db4.byteOffset, db4.byteLength);
  yield { id: `${id}.db4`, value: { bytes: db4.length, sha256: sha256Hex(db4), payloadBytes: dv.getUint32(8, true), reparsed: parseGeologicProfilesPayload(new Uint8Array(r.payload)) } };
}

function attempt(input) {
  try {
    return { ok: true, result: buildStratigraphy({ tool: TOOL, datum: DATUM, ...input }) };
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    return { ok: false, refusal: { code: err.code, tekst: err.message, redenen: err.reasons } };
  }
}

/* buildStratigraphy returns the db4 container; the payload for parsing back is inflated here. */
async function withPayload(input) {
  const a = attempt(input);
  if (!a.ok) return a;
  const { inflateSync } = await import('node:zlib');
  a.result.payload = inflateSync(Buffer.from(a.result.files[OUTPUT_FILES.db4].slice(16)));
  return a;
}

export async function* cases(ctx) {
  const multi = ctx.fixtures.read('projects/multi-3cpt.madep.json');
  const site = readFileSync(join(ROOT, 'scripts/fixtures/site/vier-sonderingen.madep.json'));

  // the saved (manual) stratigraphy of the fixture, as the app derives it
  let r = await withPayload({ snapshotBytes: multi });
  yield* outputs('multi-3cpt', r.result);

  // the engineer's edits on top of it, then the karakteristiek setting
  const ingrepen = {
    instellingen: { karakteristiek: 'min' },
    stappen: [
      { actie: 'hernoemen', eenheid: 'U1', naam: 'Aanvulling' },
      { actie: 'toewijzen', cpt: 'sand-only', laag: 2, eenheid: 'nieuw' },
      { actie: 'samenvoegen', van: 'U3', in: 'U2' }
    ]
  };
  r = await withPayload({ snapshotBytes: multi, ingrepen, ingrepenBytes: enc(ingrepen) });
  yield* outputs('multi-3cpt.ingrepen', r.result);

  // a subset no longer fits the saved manual interpretation: refused, then --opnieuw
  yield { id: 'multi-3cpt.subset-geweigerd', value: attempt({ snapshotBytes: multi, cptIds: ['layered', 'sand-only'] }) };
  r = await withPayload({ snapshotBytes: multi, cptIds: ['layered', 'sand-only'], opnieuw: true });
  yield { id: 'multi-3cpt.subset-opnieuw.stratigrafie', value: r.result.doc };
  // minMatch changes the correlation: same rule
  yield { id: 'multi-3cpt.minmatch-geweigerd', value: attempt({ snapshotBytes: multi, ingrepen: { instellingen: { minMatch: 0.6 } } }) };

  // constructed site: positions, surface levels and groundwater confirmed by the engineer
  const posities = Object.fromEntries(Object.entries(POSITIES).map(([id, p], i) => [id, { ...p, grondwater: 1.2 + 0.1 * i }]));
  r = await withPayload({ snapshotBytes: site, posities, positiesBytes: enc(posities) });
  yield* outputs('site', r.result);
  // the engineer's code for a unit, the lowest unit continued below the CPTs to stated depths,
  // the stated deformation zone, and E_def as the lower bound (karakteristiek min)
  const verlengd = {
    instellingen: { karakteristiek: 'min' },
    stappen: [{ actie: 'code', eenheid: 'U4', code: 'K2' }],
    verlengingen: [
      { tot_m: 20, reden: 'zand tot 20 m volgens een diepere sondering' },
      { cpt: 'S3', tot_mTAW: -15, reden: 'zand tot -15 m TAW' }
    ],
    vervormingszone: [{ tot_m: 22, reden: 'eigen berekening' }, { cpt: 'S3', tot_m: 25, reden: 'eigen berekening' }]
  };
  r = await withPayload({ snapshotBytes: site, posities, positiesBytes: enc(posities), ingrepen: verlengd, ingrepenBytes: enc(verlengd) });
  yield* outputs('site.verlengd', r.result);
  // only x/y confirmed: the snapshot's surface level stays, groundwater still missing → refused
  const xyOnly = Object.fromEntries(Object.entries(POSITIES).map(([id, p]) => [id, { x: p.x, y: p.y }]));
  const refusals = {
    'zonder-posities': attempt({ snapshotBytes: site }),
    'zonder-grondwater': attempt({ snapshotBytes: site, posities: xyOnly }),
    'een-sondering': attempt({ snapshotBytes: site, cptIds: ['S1'], posities: { S1: posities.S1 } }),
    'onvolledige-posities': attempt({ snapshotBytes: site, posities: { S1: posities.S1 } }),
    'onbekende-sondering': attempt({ snapshotBytes: site, cptIds: ['S1', 'S9'], posities }),
    'ongeldige-ingrepen': attempt({ snapshotBytes: site, posities, ingrepen: { stappen: [{ actie: 'splitsen' }], extra: 1 } }),
    'onbekende-eenheid': attempt({ snapshotBytes: site, posities, ingrepen: { stappen: [{ actie: 'samenvoegen', van: 'U9', in: 'U1' }] } }),
    'laag-buiten-bereik': attempt({ snapshotBytes: site, posities, ingrepen: { stappen: [{ actie: 'toewijzen', cpt: 'S3', laag: 4, eenheid: 'U1' }] } }),
    'minmatch-buiten-bereik': attempt({ snapshotBytes: site, posities, ingrepen: { instellingen: { minMatch: 0.95 } } }),
    'ongeldige-datum': attempt({ snapshotBytes: site, posities, datum: '22/11/2026' }),
    'geen-snapshot': attempt({ snapshotBytes: new TextEncoder().encode('{"kind":"iets"}') }),
    'verlenging-niet-dieper': attempt({ snapshotBytes: site, posities, ingrepen: { verlengingen: [{ tot_m: 12, reden: 'x' }] } }),
    'verlenging-hogere-eenheid': attempt({ snapshotBytes: site, posities, ingrepen: { verlengingen: [{ tot_m: 20, eenheid: 'U2', reden: 'x' }] } }),
    'verlenging-zonder-reden': attempt({ snapshotBytes: site, posities, ingrepen: { verlengingen: [{ tot_m: 20 }, { cpt: 'S1', tot_m: 20, tot_mTAW: 0, reden: 'x' }] } }),
    'verlenging-onbekende-sondering': attempt({ snapshotBytes: site, posities, ingrepen: { verlengingen: [{ cpt: 'S9', tot_m: 20, reden: 'x' }] } }),
    'code-dubbel': attempt({ snapshotBytes: site, posities, ingrepen: { stappen: [{ actie: 'code', eenheid: 'U4', code: 'B' }] } }),
    'code-ongeldig': attempt({ snapshotBytes: site, posities, ingrepen: { stappen: [{ actie: 'code', eenheid: 'U4', code: 'C2: klei' }] } })
  };
  const noElev = JSON.parse(dec(site));
  noElev.project.cpts[1].elev = null;
  noElev.project.cpts[2].layers = [];
  refusals['zonder-maaiveld-en-lagen'] = attempt({ snapshotBytes: enc(noElev), posities: Object.fromEntries(Object.entries(posities).map(([id, p]) => [id, { ...p, maaiveld: null }])) });
  yield { id: 'site.weigeringen', value: Object.fromEntries(Object.entries(refusals).map(([k, v]) => [k, v.ok ? 'NIET GEWEIGERD' : v.refusal])) };
}
