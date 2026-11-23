// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/stratigraphy.js — `madep-cp stratigrafie`: the app's multi-CPT stratigraphy and its
// SCIA deliverables without the browser.
//
// The engine is the app's own store (stratigraphy/store.js createStratigraphyStore) on the
// restored project, with the Stage 4 parameters of the controller's layerParamsFor
// (model-params cptModelCtx + hsParams + khParams, the derivation the app evaluates per member
// CPT). The exports are the app's: buildUnitsCsv (units + presence matrix),
// buildSoilinReportPayload (SOILIN), buildGeologicProfilesPayload + wrapDb4Container
// (EP_GeologicProfile.db4, zlib via node:zlib) — nothing is recomputed here.
//
// What is added, and only this:
//   - the review gate: every chosen CPT needs a surface level, a layer model, a position and a
//     groundwater level that is not madep-cp's default; otherwise refused (GEGEVEN_ONTBREEKT)
//     instead of silently left out as the app does. --posities can supply x, y, surface level
//     and groundwater (confirmed by the engineer);
//   - the choice of interpretation: the snapshot's saved correlation when it still fits, carried
//     over to confirmed positions when only the chainage changed; a stale interpretation with the
//     engineer's edits is never dropped silently (STRATIGRAFIE_VEROUDERD unless --opnieuw);
//   - the edits file: the store's own operations (assignMember, mergeUnits, renameUnit,
//     setUnitSoilinM) and settings, replayed in order; or the units themselves (`eenheden`, the
//     engineer's correlation: no automatic correlation, the given order kept);
//   - CPTs supplied by a caller (`method` and `paramMethod` = 'aangeleverd': layers, soil types and
//     parameters of the caller's confirmed interpretation): their soil types are checked against
//     madep-cp's classes and a missing layer qc is the mean of the readings, as Stage 3 computes it;
//   - the engineer's unit codes (`code`): the SCIA layer name of a unit instead of madep-cp's letter;
//   - extensions (`verlengingen`): the lowest unit of a profile continued below the CPT to a depth
//     the engineer states, with a mandatory reason, in the SOILIN rows and the report;
//   - the deformation zone (`vervormingszone`): the depth the engineer states for the zone where
//     σz > m·σor; a profile that ends above it is reported (VERVORMINGSZONE_DIEPER);
//   - stratigrafie.json: units, members, SOILIN rows with the reason of each 0.01 m row,
//     methods with their land, assumptions and warnings, hashes of every file.

import { deflateSync } from 'node:zlib';
import { validateProjectSnapshot } from '../project-io/snapshot.js';
import { buildProfiles } from '../stratigraphy/profiles.js';
import { createStratigraphyStore, DEFAULT_SETTINGS, UNIT_CODE_RE } from '../stratigraphy/store.js';
import { buildUnitsCsv } from '../stratigraphy/exports.js';
import { buildSoilinReportPayload, isSoilinPayload } from '../stratigraphy/soilin-report.js';
import { buildGeologicProfilesPayload, wrapDb4Container } from '../stratigraphy/scia-db4.js';
import { cptModelCtx } from '../model-params/context.js';
import { hsParams } from '../model-params/hs-params.js';
import { khParams } from '../model-params/kh-params.js';
import { restoreProject, unitOutId } from '../site/section.js';
import { methodsOfSelection } from './methods.js';
import { renderSoilinHtml } from './soilin-html.js';
import { CSN_M_VALUES } from '../stratigraphy/soilin-m.js';
import { DEF } from '../model-params/soil-defaults.js';
import { CAT } from '../eurocode-tabel3.js';
import { SUPPLIED } from './methods.js';
import { Refusal, nl } from './refusal.js';
import { canonicalJson, r3, sha256Hex } from './json.js';

/** Thickness SOILIN gets for a unit absent in a borehole (stratigraphy/soilin-report.js). */
export const SOILIN_PLACEHOLDER_M = 0.01;

/** The files `madep-cp stratigrafie` writes in --uit (the PDF only with --pdf). */
export const OUTPUT_FILES = {
  eenheden: 'eenheden.csv',
  soilin: 'soilin.json',
  html: 'soilin.html',
  db4: 'EP_GeologicProfile.db4',
  stratigrafie: 'stratigrafie.json',
  pdf: 'soilin.pdf'
};

const STATE_VERSION = 1; // stratigraphy/store.js STATE_VERSION
const STEP_KEYS = {
  toewijzen: ['actie', 'cpt', 'laag', 'eenheid'],
  samenvoegen: ['actie', 'van', 'in'],
  hernoemen: ['actie', 'eenheid', 'naam'],
  m_soilin: ['actie', 'eenheid', 'm', 'reden'],
  code: ['actie', 'eenheid', 'code']
};

/* SCIA Engineer 25 help, Soilin: Subsoil in the 3D model (p. 1): "Geologic profile must be defined up
   to such a depth where the bearing pressure is still active"; Defining a new geologic profile (p. 1):
   s = Σ (σz,i − m_i·σor,i)/E_oed,i·h_i (ČSN 73 1001), the zone where σz exceeds m·σor. */
const SCIA_PROFILE_DEPTH_SOURCE = 'SCIA Engineer 25-help, Soilin: Subsoil in the 3D model, p. 1; Defining a new geologic profile, p. 1';
const DEPTH_KEYS = ['cpt', 'tot_m', 'tot_mTAW', 'eenheid', 'reden'];

/** A warning of stratigrafie.json: a fixed code (for the caller's routing) and the text. */
const melding = (code, tekst) => ({ code, tekst });
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/* The controller's layerParamsFor (legacy-controller.js installStratigraphyApp). */
function layerParamsFor(cpt, layer) {
  const ctx = cptModelCtx(cpt);
  return { hs: hsParams(layer, ctx), kh: khParams(layer, ctx) };
}

function checkPosities(posities, ids, chosen) {
  if (!isObj(posities)) throw new Refusal('--posities moet een JSON-object {"<id>": {"x": …, "y": …, "maaiveld": …, "grondwater": …}} zijn');
  const unknown = Object.keys(posities).filter((id) => !ids.includes(id));
  if (unknown.length) throw new Refusal('--posities noemt sonderingen die niet in de snapshot staan', unknown.map((id) => `onbekend: ${id}`));
  const lacking = chosen.filter((i) => !posities[ids[i]]).map((i) => ids[i]);
  if (lacking.length) {
    throw new Refusal('--posities moet elke gekozen sondering bevatten (geen mengsel van bevestigde en snapshot-liggingen)', lacking.map((id) => `geen positie voor ${id}`));
  }
  const bad = [];
  chosen.forEach((i) => {
    const id = ids[i];
    const p = posities[id];
    if (!isObj(p)) {
      bad.push(`${id}: geen object`);
      return;
    }
    const extra = Object.keys(p).filter((k) => !['x', 'y', 'maaiveld', 'grondwater'].includes(k));
    if (extra.length) bad.push(`${id}: onbekende sleutel(s) ${extra.join(', ')}`);
    if (!finite(p.x) || !finite(p.y)) bad.push(`${id}: x en y moeten eindige getallen zijn`);
    if (p.maaiveld != null && !finite(p.maaiveld)) bad.push(`${id}: maaiveld moet een eindig getal of null zijn`);
    if (p.grondwater != null && !(finite(p.grondwater) && p.grondwater >= 0)) bad.push(`${id}: grondwater moet een getal ≥ 0 (m onder maaiveld) of null zijn`);
  });
  if (bad.length) throw new Refusal('ongeldige --posities', bad);
}

function checkIngrepen(ingrepen) {
  if (!isObj(ingrepen)) throw new Refusal('--ingrepen moet een JSON-object {"instellingen": {…}, "eenheden": […], "stappen": […]} zijn');
  const bad = [];
  const extra = Object.keys(ingrepen).filter((k) => !['instellingen', 'eenheden', 'stappen', 'verlengingen', 'vervormingszone'].includes(k));
  if (extra.length) bad.push(`onbekende sleutel(s): ${extra.join(', ')}`);
  const inst = ingrepen.instellingen;
  if (inst != null) {
    if (!isObj(inst)) bad.push('instellingen moet een object zijn');
    else {
      const ex = Object.keys(inst).filter((k) => !['minMatch', 'karakteristiek'].includes(k));
      if (ex.length) bad.push(`instellingen: onbekende sleutel(s) ${ex.join(', ')}`);
      if (inst.minMatch != null && !(finite(inst.minMatch) && inst.minMatch >= 0.2 && inst.minMatch <= 0.8)) {
        bad.push('instellingen.minMatch moet een getal tussen 0,2 en 0,8 zijn (het bereik van de app)');
      }
      if (inst.karakteristiek != null && !['wmean', 'min'].includes(inst.karakteristiek)) bad.push('instellingen.karakteristiek moet "wmean" of "min" zijn');
    }
  }
  if (ingrepen.eenheden != null) {
    if (!Array.isArray(ingrepen.eenheden) || !ingrepen.eenheden.length) bad.push('eenheden moet een niet-lege lijst zijn (van boven naar onder)');
    else
      ingrepen.eenheden.forEach((e, n) => {
        const where = `eenheden[${n}]`;
        if (!isObj(e)) {
          bad.push(`${where}: geen object`);
          return;
        }
        const ex = Object.keys(e).filter((k) => !['naam', 'code', 'leden'].includes(k));
        if (ex.length) bad.push(`${where}: onbekende sleutel(s) ${ex.join(', ')}`);
        if (e.naam != null && typeof e.naam !== 'string') bad.push(`${where}: naam is tekst`);
        if (e.code != null && !(typeof e.code === 'string' && UNIT_CODE_RE.test(e.code))) bad.push(`${where}: code is 1 tot 8 letters, cijfers, _ of - (de laagnaam in SCIA)`);
        if (!Array.isArray(e.leden) || !e.leden.length) bad.push(`${where}: leden moet een niet-lege lijst zijn`);
        else
          e.leden.forEach((l, k) => {
            if (!isObj(l) || Object.keys(l).some((x) => !['cpt', 'laag'].includes(x)) || typeof l.cpt !== 'string' || !(Number.isInteger(l.laag) && l.laag >= 1)) {
              bad.push(`${where}.leden[${k}]: {"cpt": "<id>", "laag": <nummer ≥ 1>}`);
            }
          });
      });
    if (ingrepen.instellingen?.minMatch != null) bad.push('instellingen.minMatch heeft geen betekenis naast eenheden (geen automatische correlatie)');
  }
  const steps = ingrepen.stappen ?? [];
  if (!Array.isArray(steps)) bad.push('stappen moet een lijst zijn');
  else
    steps.forEach((s, n) => {
      const keys = isObj(s) ? STEP_KEYS[s.actie] : null;
      if (!keys) {
        bad.push(`stap ${n + 1}: actie moet toewijzen, samenvoegen, hernoemen, m_soilin of code zijn`);
        return;
      }
      const ex = Object.keys(s).filter((k) => !keys.includes(k));
      const missing = keys.filter((k) => !(k in s));
      if (ex.length) bad.push(`stap ${n + 1} (${s.actie}): onbekende sleutel(s) ${ex.join(', ')}`);
      if (missing.length) bad.push(`stap ${n + 1} (${s.actie}): ontbreekt ${missing.join(', ')}`);
      if (s.actie === 'toewijzen' && 'laag' in s && !(Number.isInteger(s.laag) && s.laag >= 1)) bad.push(`stap ${n + 1}: laag is een geheel getal ≥ 1 (laagnummer in de sondering, van boven)`);
      if (s.actie === 'hernoemen' && 'naam' in s && s.naam !== null && typeof s.naam !== 'string') bad.push(`stap ${n + 1}: naam is tekst (of null: terug naar de standaardnaam)`);
      if (s.actie === 'm_soilin' && 'm' in s && s.m !== null && !CSN_M_VALUES.includes(s.m)) {
        bad.push(`stap ${n + 1}: m is een waarde uit de tabel van ČSN 73 1001 (${CSN_M_VALUES.map((v) => nl(v, 1)).join(', ')}), of null: terug naar de afgeleide waarde`);
      }
      if (s.actie === 'm_soilin' && 'reden' in s && (typeof s.reden !== 'string' || (s.m !== null && !s.reden.trim()))) {
        bad.push(`stap ${n + 1}: reden is tekst; niet leeg als m gegeven is (bv. overgeconsolideerde korst, löss)`);
      }
      if (s.actie === 'code' && 'code' in s && s.code !== null && !(typeof s.code === 'string' && UNIT_CODE_RE.test(s.code))) {
        bad.push(`stap ${n + 1}: code is 1 tot 8 letters, cijfers, _ of - (de laagnaam in SCIA), of null: terug naar de letter`);
      }
    });
  checkDepths(ingrepen.verlengingen, 'verlengingen', true, bad);
  checkDepths(ingrepen.vervormingszone, 'vervormingszone', false, bad);
  if (bad.length) throw new Refusal('ongeldig --ingrepen-bestand', bad, 'INGREPEN_ONGELDIG');
}

/* `verlengingen` and `vervormingszone`: [{cpt?, tot_m | tot_mTAW, eenheid? (verlengingen), reden}];
   without cpt the entry holds for every profile without an entry of its own. */
function checkDepths(list, key, withUnit, bad) {
  if (list == null) return;
  if (!Array.isArray(list) || !list.length) {
    bad.push(`${key} moet een niet-lege lijst zijn`);
    return;
  }
  const seen = new Set();
  list.forEach((v, n) => {
    const where = `${key}[${n}]`;
    if (!isObj(v)) {
      bad.push(`${where}: geen object`);
      return;
    }
    const ex = Object.keys(v).filter((k) => !DEPTH_KEYS.includes(k) || (k === 'eenheid' && !withUnit));
    if (ex.length) bad.push(`${where}: onbekende sleutel(s) ${ex.join(', ')}`);
    if (v.cpt != null && typeof v.cpt !== 'string') bad.push(`${where}: cpt is de naam van een sondering`);
    const target = v.cpt ?? '*';
    if (seen.has(target)) bad.push(`${where}: ${v.cpt == null ? 'meer dan één regel zonder cpt' : `${v.cpt} staat er meer dan eens in`}`);
    seen.add(target);
    if (('tot_m' in v) === ('tot_mTAW' in v)) bad.push(`${where}: precies één van tot_m (m onder maaiveld) of tot_mTAW`);
    if ('tot_m' in v && !(finite(v.tot_m) && v.tot_m > 0)) bad.push(`${where}: tot_m is een getal > 0 (m onder maaiveld)`);
    if ('tot_mTAW' in v && !finite(v.tot_mTAW)) bad.push(`${where}: tot_mTAW is een getal (m TAW)`);
    if (withUnit && v.eenheid != null && typeof v.eenheid !== 'string') bad.push(`${where}: eenheid is het id van een eenheid (U1, …)`);
    if (typeof v.reden !== 'string' || !v.reden.trim()) bad.push(`${where}: reden is verplicht (waarom ${withUnit ? 'de eenheid tot daar doorloopt' : 'de vervormingszone tot daar reikt'})`);
  });
}

/** The entry of `list` for profile `id`: its own, else the one without cpt, else null. */
const depthEntry = (list, id) => (list || []).find((v) => v.cpt === id) || (list || []).find((v) => v.cpt == null) || null;

/**
 * Can the snapshot's saved correlation be carried over to the working project, whose chainage
 * changed (confirmed positions)? Same rule as site/section.js: fresh in the app, same CPT set,
 * same surface levels, same order along the section (or reversed). Returns the reasons it can't.
 */
function carryOverReasons(original, working, savedFingerprint, profiles) {
  const reasons = [];
  const appProfiles = buildProfiles(original);
  if (savedFingerprint !== appProfiles.fingerprint) {
    reasons.push('ze is verouderd in de app zelf (lagen, maaiveld of sonderingen gewijzigd na de interpretatie)');
    return reasons;
  }
  const appOrder = appProfiles.cpts.map((c) => c.cptIdx);
  const order = profiles.cpts.map((c) => c.cptIdx);
  const missing = order.filter((i) => !appOrder.includes(i));
  const dropped = appOrder.filter((i) => !order.includes(i));
  if (missing.length) reasons.push(`gekozen, niet in de stratigrafie van de snapshot: ${missing.map((i) => working.cpts[i].id).join(', ')}`);
  if (dropped.length) reasons.push(`niet gekozen, wel in de stratigrafie van de snapshot: ${dropped.map((i) => working.cpts[i].id).join(', ')}`);
  const elevChanged = order.filter((i) => appOrder.includes(i) && working.cpts[i].elev !== original.cpts[i].elev);
  if (elevChanged.length) reasons.push(`het maaiveld van ${elevChanged.map((i) => working.cpts[i].id).join(', ')} is vervangen via --posities`);
  if (!missing.length && !dropped.length && appOrder.join(',') !== order.join(',') && [...appOrder].reverse().join(',') !== order.join(',')) {
    reasons.push('de volgorde van de sonderingen langs de meetlijn verschilt van die in de app (de correlatie gebeurt tussen buren)');
  }
  return reasons;
}

/**
 * @param {{snapshotBytes: Uint8Array, posities?: object|null, positiesBytes?: Uint8Array|null,
 *          ingrepen?: object|null, ingrepenBytes?: Uint8Array|null, cptIds?: string[]|null,
 *          opnieuw?: boolean, naam?: string|null, datum?: string,
 *          tool: {naam: string, versie: string, commit: string}}} input
 * @returns {{files: Record<string, Uint8Array>, doc: object, soilin: object}}
 *   files: file name (OUTPUT_FILES, without the PDF) → bytes; doc: stratigrafie.json content
 * @throws {Refusal}
 */
export function buildStratigraphy({
  snapshotBytes,
  posities = null,
  positiesBytes = null,
  ingrepen = null,
  ingrepenBytes = null,
  cptIds = null,
  opnieuw = false,
  naam = null,
  datum = '',
  tool
}) {
  const aannames = [];
  const waarschuwingen = [];
  const uitgesloten = [];

  // ── snapshot ──
  let snapshot;
  try {
    snapshot = JSON.parse(new TextDecoder('utf-8').decode(snapshotBytes));
  } catch (err) {
    throw new Refusal('snapshot is geen geldige JSON', [String(err?.message || err)]);
  }
  if (!validateProjectSnapshot(snapshot)) throw new Refusal('snapshot is geen geldig madep-cp-projectbestand (kind "madep-cp/project")');
  if (datum && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z?)?$/.test(datum)) {
    throw new Refusal('--datum moet een ISO-datum zijn (JJJJ-MM-DD of JJJJ-MM-DDTuu:mm:ssZ)');
  }
  if (ingrepen != null) checkIngrepen(ingrepen);
  const original = restoreProject(snapshot);
  const working = structuredClone(original);
  const ids = working.cpts.map((c) => c.id);
  const dups = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (dups.length) throw new Refusal('de snapshot bevat sonderingen met dezelfde naam', dups.map((d) => `dubbele naam: ${d}`), 'DUBBELE_NAAM');
  const projectName = naam || working.name || 'CPT Project';

  // ── selection ──
  let chosen;
  if (cptIds) {
    const unknown = cptIds.filter((id) => !ids.includes(id));
    if (unknown.length) throw new Refusal('onbekende sondering(en) in --cpts', unknown.map((id) => `niet in de snapshot: ${id}`));
    chosen = ids.map((_, i) => i).filter((i) => cptIds.includes(ids[i]));
    ids.forEach((id, i) => {
      if (!chosen.includes(i)) uitgesloten.push({ id, reden: 'niet geselecteerd (--cpts)' });
    });
  } else {
    chosen = ids.map((_, i) => i);
  }

  // ── confirmed positions, surface level and groundwater ──
  const bron = new Map(); // cptIdx → {maaiveld, grondwater, ligging}
  chosen.forEach((i) => {
    const c = working.cpts[i];
    bron.set(i, {
      ligging: Number.isFinite(c.x) && Number.isFinite(c.y) ? 'snapshot' : null,
      maaiveld: c.elev == null ? null : c.elevFromFile ? `bestand (${c.elevSource || 'bestand'})` : 'snapshot (ingevoerd in madep-cp)',
      grondwater: c.wtFromFile ? `bestand (${c.wtSource || 'bestand'})` : null
    });
  });
  if (posities != null) {
    checkPosities(posities, ids, chosen);
    chosen.forEach((i) => {
      const p = posities[ids[i]];
      const c = working.cpts[i];
      const b = bron.get(i);
      c.x = p.x;
      c.y = p.y;
      b.ligging = '--posities';
      if (p.maaiveld != null) {
        c.elev = p.maaiveld;
        b.maaiveld = '--posities';
      }
      if (p.grondwater != null) {
        c.wt = p.grondwater;
        c.wtFromFile = false;
        b.grondwater = '--posities';
      }
    });
    aannames.push('Ligging van de sonderingen uit --posities (door de ingenieur bevestigd), in één vlak stelsel.');
  } else {
    aannames.push('Ligging uit de x/y van de snapshot; madep-cp kent het stelsel van x/y niet ("local or RD"). De ligging bepaalt enkel de volgorde en de afstand langs de meetlijn.');
  }
  const missing = [];
  chosen.forEach((i) => {
    const c = working.cpts[i];
    const b = bron.get(i);
    if (c.elev == null) missing.push(`${c.id}: geen bevestigd maaiveld (m TAW); geef het op in --posities (maaiveld)`);
    if (!c.layers.length) missing.push(`${c.id}: geen laagindeling (doorloop Stage 1–3 in madep-cp, of madep-cp interpreteer)`);
    if (!b.ligging) missing.push(`${c.id}: geen ligging (x, y); geef --posities (de terugval van 50 m tussen sonderingen wordt nooit gebruikt)`);
    if (!b.grondwater) {
      missing.push(`${c.id}: grondwaterstand niet uit het bestand (standaardwaarde ${nl(c.wt, 2)} m van madep-cp); geef ze op in --posities (grondwater, m onder maaiveld)`);
    }
  });
  if (missing.length) throw new Refusal('gegevens ontbreken voor de stratigrafie', missing, 'GEGEVEN_ONTBREEKT');
  if (chosen.length < 2) {
    throw new Refusal('minstens twee sonderingen nodig voor een stratigrafie', uitgesloten.map((u) => `${u.id}: ${u.reden}`), 'TE_WEINIG_SONDERINGEN');
  }
  // Not chosen: out of the app's eligibility (no layer model) — indices stay as in the app.
  working.cpts.forEach((c, i) => {
    if (!chosen.includes(i)) c.layers = [];
  });

  // ── CPTs supplied by the caller: soil classes checked, a missing layer qc from the readings ──
  const supplied = chosen.filter((i) => working.cpts[i].method === SUPPLIED || working.cpts[i].paramMethod === SUPPLIED);
  if (supplied.length) {
    const subtypes = new Set(CAT.map((r) => r.subtype));
    const wrong = [];
    let fromReadings = 0;
    supplied.forEach((i) => {
      const c = working.cpts[i];
      c.layers.forEach((l, k) => {
        const where = `${c.id} laag ${k + 1}`;
        if (!Object.prototype.hasOwnProperty.call(DEF, l.type)) wrong.push(`${where}: grondtype ${JSON.stringify(l.type)} is geen klasse van madep-cp (${Object.keys(DEF).join(', ')})`);
        if (l.subtype && !subtypes.has(l.subtype)) wrong.push(`${where}: subtype ${JSON.stringify(l.subtype)} staat niet in Tabel 3 van madep-cp`);
        if (!finite(l.top) || !finite(l.bot) || l.bot <= l.top) wrong.push(`${where}: top en bot (m onder maaiveld) met bot > top`);
        else if (k > 0 && Math.abs(l.top - c.layers[k - 1].bot) > 1e-6) wrong.push(`${where}: sluit niet aan op de laag erboven`);
        if (l.avgQc == null && finite(l.top) && finite(l.bot)) {
          // Stage 3 (layers/segments.js segmentSummary): mean of the readings with qc > 0,02 MPa.
          const rows = c.data.filter((r) => finite(r.z) && finite(r.qc) && (k === 0 ? r.z >= l.top : r.z > l.top) && r.z <= l.bot);
          const used = rows.filter((r) => r.qc > 0.02).length ? rows.filter((r) => r.qc > 0.02) : rows;
          if (!used.length) wrong.push(`${where}: geen meting tussen ${nl(l.top, 2)} en ${nl(l.bot, 2)} m en geen qc opgegeven`);
          else {
            l.avgQc = +(used.reduce((sum, r) => sum + r.qc, 0) / used.length).toFixed(3);
            fromReadings += 1;
          }
        }
        l.ovr = isObj(l.ovr) ? l.ovr : {};
      });
    });
    if (wrong.length) throw new Refusal('aangeleverde laagindeling ongeldig', wrong, 'GEGEVEN_ONGELDIG');
    aannames.push(
      `Laagindeling, grondsoort en parameters van ${supplied.map((i) => working.cpts[i].id).join(', ')} aangeleverd door de aanroeper (bevestigde interpretatie); madep-cp leidt er enkel de stijfheid voor SOILIN uit af${fromReadings ? `. qc per laag zonder opgegeven waarde (${fromReadings}): gemiddelde van de metingen met qc > 0,02 MPa in de laag, zoals Stage 3` : ''}.`
    );
  }

  // ── interpretation: the engineer's units, saved, carried over, or recomputed ──
  const store = createStratigraphyStore({ getProject: () => working, layerParamsFor });
  const savedRaw = original.stratigraphy;
  const saved = savedRaw && savedRaw.version === STATE_VERSION && savedRaw.result ? savedRaw : null;
  const st = store.state(); // working.stratigraphy, settings completed with the defaults
  const inst = ingrepen?.instellingen || {};
  const profiles = buildProfiles(working);
  let basis;
  let mustRun = !saved && !ingrepen?.eenheden;
  const staleReasons = [];
  const given = ingrepen?.eenheden ?? null;
  if (given) {
    // The engineer's correlation: every layer of every chosen CPT in exactly one unit.
    const byId = new Map(profiles.cpts.map((c) => [c.id, c]));
    const seen = new Map();
    const bad = [];
    const units = given.map((e, n) => {
      const members = [];
      e.leden.forEach((l) => {
        const pc = byId.get(l.cpt);
        if (!pc) bad.push(`eenheden[${n}]: sondering ${l.cpt} doet niet mee`);
        else if (l.laag > pc.layers.length) bad.push(`eenheden[${n}]: ${l.cpt} heeft ${pc.layers.length} lagen, geen laag ${l.laag}`);
        else {
          const key = `${l.cpt}:${l.laag}`;
          if (seen.has(key)) bad.push(`${l.cpt} laag ${l.laag} staat in eenheden[${seen.get(key)}] en eenheden[${n}]`);
          seen.set(key, n);
          members.push({ cptIdx: pc.cptIdx, layerIdx: l.laag - 1 });
        }
      });
      members.sort((a, b) => a.cptIdx - b.cptIdx || a.layerIdx - b.layerIdx);
      return { id: `u${n + 1}`, name: e.naam ? String(e.naam).trim() || null : null, ...(e.code ? { code: e.code } : {}), members };
    });
    profiles.cpts.forEach((c) =>
      c.layers.forEach((l) => {
        if (!seen.has(`${c.id}:${l.layerIdx + 1}`)) bad.push(`${c.id} laag ${l.layerIdx + 1} staat in geen eenheid`);
      })
    );
    if (bad.length) throw new Refusal('--ingrepen eenheden: elke laag van elke gekozen sondering hoort in precies één eenheid', bad, 'INGREPEN_ONGELDIG');
    st.result = { fingerprint: profiles.fingerprint, nextUnitSeq: units.length + 1, manual: true, units };
    basis = 'ingrepen';
    if (saved) aannames.push('De stratigrafie van de snapshot is niet gebruikt: de eenheden komen uit --ingrepen.');
  } else if (saved) {
    if (saved.result.fingerprint === profiles.fingerprint) {
      basis = 'snapshot';
    } else {
      const reasons = carryOverReasons(original, working, saved.result.fingerprint, profiles);
      if (reasons.length) {
        staleReasons.push(...reasons);
        mustRun = true;
      } else {
        st.result.fingerprint = profiles.fingerprint;
        basis = 'snapshot';
        aannames.push('De interpretatie van de snapshot is overgenomen op de opgegeven ligging: zelfde sonderingen, maaivelden en volgorde langs de meetlijn; enkel de afstanden wijzigen.');
      }
    }
    if (inst.minMatch != null && inst.minMatch !== st.settings.minMatch) {
      staleReasons.push(`minMatch wijzigt van ${nl(st.settings.minMatch, 2)} naar ${nl(inst.minMatch, 2)}`);
      mustRun = true;
    }
  }
  if (inst.minMatch != null) store.setSetting('minMatch', inst.minMatch);
  if (inst.karakteristiek != null) store.setSetting('characteristic', inst.karakteristiek);
  if (mustRun) {
    if (saved?.result.manual) {
      if (!opnieuw) {
        throw new Refusal(
          'de stratigrafie van de snapshot bevat ingrepen van de ingenieur en past niet meer; geef --opnieuw om de correlatie opnieuw te rekenen (de ingrepen vervallen dan)',
          staleReasons,
          'STRATIGRAFIE_VEROUDERD'
        );
      }
      waarschuwingen.push(melding('INGREPEN_VERVALLEN', `De handmatige stratigrafie van de snapshot is vervallen (--opnieuw): ${staleReasons.join('; ')}. De ingrepen van de ingenieur zitten NIET in deze stratigrafie.`));
    } else if (saved) {
      aannames.push(`De automatische correlatie van de snapshot is opnieuw gerekend: ${staleReasons.join('; ')}.`);
    }
    store.run();
    basis = 'automatisch';
  }

  // ── the engineer's edits, in order, with the store's own operations ──
  const steps = ingrepen?.stappen ?? [];
  const unitByOut = (outId) => st.result.units.find((u) => unitOutId(u.id) === outId) || null;
  const profileCpt = new Map(profiles.cpts.map((c) => [c.id, c]));
  steps.forEach((s, n) => {
    const where = `stap ${n + 1} (${s.actie})`;
    const fail = (why) => {
      throw new Refusal(`--ingrepen ${where}: ${why}`, [], 'INGREPEN_ONGELDIG');
    };
    if (s.actie === 'toewijzen') {
      const pc = profileCpt.get(s.cpt);
      if (!pc) fail(`sondering ${s.cpt} doet niet mee`);
      if (s.laag > pc.layers.length) fail(`${s.cpt} heeft ${pc.layers.length} lagen, geen laag ${s.laag}`);
      if (s.eenheid !== 'nieuw' && !unitByOut(s.eenheid)) fail(`onbekende eenheid ${s.eenheid}`);
      store.assignMember(pc.cptIdx, s.laag - 1, s.eenheid === 'nieuw' ? 'new' : unitByOut(s.eenheid).id);
    } else if (s.actie === 'samenvoegen') {
      const from = unitByOut(s.van);
      const into = unitByOut(s.in);
      if (!from) fail(`onbekende eenheid ${s.van}`);
      if (!into) fail(`onbekende eenheid ${s.in}`);
      if (from === into) fail('een eenheid kan niet met zichzelf samengevoegd worden');
      store.mergeUnits(from.id, into.id);
    } else if (s.actie === 'm_soilin') {
      const u = unitByOut(s.eenheid);
      if (!u) fail(`onbekende eenheid ${s.eenheid}`);
      store.setUnitSoilinM(u.id, s.m, s.reden);
    } else if (s.actie === 'code') {
      const u = unitByOut(s.eenheid);
      if (!u) fail(`onbekende eenheid ${s.eenheid}`);
      store.setUnitCode(u.id, s.code);
    } else {
      const u = unitByOut(s.eenheid);
      if (!u) fail(`onbekende eenheid ${s.eenheid}`);
      store.renameUnit(u.id, s.naam ?? '');
    }
  });

  const d = store.derived();
  if (d.stale || !d.units.length) throw new Error('stratigrafie: geen verse eenheden na de correlatie');
  if (given) {
    // SOILIN takes the units in madep-cp's order (by mean elevation); it must be the given one.
    const order = d.units.map((u) => Number(u.id.slice(1)) - 1);
    if (order.some((v, k) => v !== k)) {
      throw new Refusal(
        '--ingrepen eenheden: de volgorde van boven naar onder volgens het gemiddelde peil van de eenheden verschilt van de opgegeven volgorde',
        [`opgegeven: ${given.map((e, k) => e.naam || `U${k + 1}`).join(', ')}`, `volgens het peil: ${order.map((k) => given[k].naam || `U${k + 1}`).join(', ')}`],
        'EENHEDEN_VOLGORDE'
      );
    }
  }
  const letterCount = new Map();
  d.units.forEach((u) => letterCount.set(u.letter, (letterCount.get(u.letter) || 0) + 1));
  const doubles = [...letterCount].filter(([, k]) => k > 1).map(([l]) => l);
  if (doubles.length) {
    throw new Refusal(
      'twee eenheden dragen dezelfde naam in SCIA (code of letter)',
      doubles.map((l) => `${l}: ${d.units.filter((u) => u.letter === l).map((u) => unitOutId(u.id)).join(', ')}`),
      'EENHEID_CODE'
    );
  }
  const handmatig = !!st.result.manual;
  aannames.push(
    basis === 'ingrepen'
      ? `Eenheden van de ingenieur uit --ingrepen (${given.length}, van boven naar onder), zonder automatische correlatie${steps.length ? `, gevolgd door ${steps.length} ingreep/ingrepen` : ''}.`
      : basis === 'snapshot'
      ? `Eenheden uit de stratigrafie van de snapshot${saved.result.manual ? ' (met de ingrepen van de ingenieur)' : ' (automatische correlatie)'}${steps.length ? `, gevolgd door ${steps.length} ingreep/ingrepen uit --ingrepen` : ''}.`
      : `Eenheden uit de automatische correlatie van madep-cp${steps.length ? `, gevolgd door ${steps.length} ingreep/ingrepen uit --ingrepen` : ''}.`
  );
  if (basis !== 'ingrepen') {
    aannames.push(
      `Correlatie (madep-cp): ordebewarende uitlijning tussen naburige sonderingen langs de kleinstekwadratenlijn door de sonderingen, minMatch ${nl(d.settings.minMatch, 2)}; eenheden geordend op diktegewogen gemiddeld peil.`
    );
  }
  aannames.push(
    d.settings.characteristic === 'min'
      ? "Parameters per eenheid: φ', c', cu en E_def voor SOILIN = kleinste waarde over de leden (ondergrens); γ, γsat, ν en de overige stijfheden = diktegewogen gemiddelde."
      : "Parameters per eenheid: diktegewogen gemiddelde over de leden (γ, γsat, φ', c', cu, ν en de stijfheid, ook E_def voor SOILIN). Een gemiddelde van tabelwaarden is geen voorzichtige karakteristieke waarde."
  );
  aannames.push(
    'E_def voor SOILIN: onafgerond getoetst aan de grens van 4 MPa voor m (ČSN 73 1001); geschreven tot op 1 N/m², de opslag van het db4-formaat.'
  );
  aannames.push(
    `SOILIN-boorprofielen: elke boring bevat alle eenheden in dezelfde volgorde; een eenheid die in een sondering ontbreekt, staat er met ${nl(SOILIN_PLACEHOLDER_M, 2)} m (SOILIN aanvaardt geen dikte 0). Waterdiepte per profiel = de grondwaterstand van de sondering (m onder maaiveld).`
  );
  d.warnings.forEach((w) => waarschuwingen.push(melding(/niet-aaneengesloten/.test(w.text) ? 'EENHEID_NIET_AANEENGESLOTEN' : /combineert/.test(w.text) ? 'EENHEID_GEMENGD' : 'STRATIGRAFIE', w.text)));

  // ── exports: the app's builders ──
  const csv = buildUnitsCsv(d, projectName);
  const soilin = buildSoilinReportPayload(d, { projectName, generatedAt: datum || '' });
  if (!isSoilinPayload(soilin)) throw new Error('stratigrafie: ongeldige SOILIN-payload');
  const lacking = soilin.units.filter((u) => [u.EdefMPa, u.nu, u.gammaDry, u.gammaSat, u.m].some((v) => v == null));
  if (lacking.length) {
    throw new Refusal('eenheden zonder volledige SOILIN-parameters', lacking.map((u) => `eenheid ${u.letter}`), 'GEGEVEN_ONTBREEKT');
  }

  // ── extensions below the CPT and the deformation zone (the engineer's stated depths) ──
  const outIds = d.units.map((u) => unitOutId(u.id));
  const profileIds = d.profiles.cpts.map((c) => c.id);
  const depthOf = (v, cpt) => ('tot_m' in v ? v.tot_m : cpt.elev - v.tot_mTAW);
  const round2 = (v) => +v.toFixed(2);
  const extBad = [];
  ['verlengingen', 'vervormingszone'].forEach((key) =>
    (ingrepen?.[key] || []).forEach((v, n) => {
      if (v.cpt != null && !profileIds.includes(v.cpt)) extBad.push(`${key}[${n}]: sondering ${v.cpt} doet niet mee`);
      if (v.eenheid != null && !outIds.includes(v.eenheid)) extBad.push(`${key}[${n}]: onbekende eenheid ${v.eenheid}`);
    })
  );
  if (extBad.length) throw new Refusal('ongeldige verlengingen of vervormingszone', extBad, 'VERLENGING_ONGELDIG');
  const lastMeasured = new Map(); // borehole id → index of its lowest unit before any extension
  const bottomOf = new Map(); // borehole id → bottom of the layer model [m below surface]
  soilin.boreholes.forEach((b) => {
    const cpt = working.cpts[d.profiles.cpts.find((c) => c.id === b.id).cptIdx];
    lastMeasured.set(b.id, b.rows.map((r) => !r.absent).lastIndexOf(true));
    bottomOf.set(b.id, cpt.layers[cpt.layers.length - 1].bot);
    const v = depthEntry(ingrepen?.verlengingen, b.id);
    if (!v) return;
    const last = lastMeasured.get(b.id);
    const ui = v.eenheid != null ? outIds.indexOf(v.eenheid) : last;
    const tot = depthOf(v, cpt);
    // the SCIA profile stacks its rows in unit order: the extended row ends at the stated depth
    const above = b.rows.slice(0, ui).reduce((sum, r) => sum + r.thickness, 0);
    const row = b.rows[ui];
    const sciaBottom = above + (row.absent ? 0 : row.thickness);
    if (ui < last) {
      extBad.push(`${b.id}: eenheid ${soilin.units[ui].letter} ligt in de SCIA-volgorde boven eenheid ${soilin.units[last].letter} van de onderste laag; enkel die eenheid of een lagere loopt door onder de sondering`);
    } else if (!(tot > sciaBottom + 1e-6) || !(tot > bottomOf.get(b.id) + 1e-6)) {
      extBad.push(`${b.id}: ${nl(tot, 2)} m onder maaiveld ligt niet onder de onderkant van het profiel (${nl(Math.max(sciaBottom, bottomOf.get(b.id)), 2)} m)`);
    } else {
      row.thickness = round2(tot - above);
      row.absent = false;
      row.extended = true;
      b.extension = { unit: ui, fromDepth: r3(bottomOf.get(b.id)), toDepth: r3(tot), reason: v.reden.trim() };
    }
  });
  if (extBad.length) throw new Refusal('ongeldige verlengingen', extBad, 'VERLENGING_ONGELDIG');
  soilin.boreholes.forEach((b) => {
    if (!b.extension) return;
    const e = b.extension;
    aannames.push(
      `${b.id}: eenheid ${soilin.units[e.unit].letter} doorgetrokken van ${nl(e.fromDepth, 2)} m (onderkant van de laagindeling) tot ${nl(e.toDepth, 2)} m onder maaiveld, waar het SCIA-profiel eindigt (ingenieur: ${e.reason}).`
    );
  });
  const zoneUnknown = [];
  soilin.boreholes.forEach((b) => {
    const cpt = working.cpts[d.profiles.cpts.find((c) => c.id === b.id).cptIdx];
    const depth = b.extension ? b.extension.toDepth : bottomOf.get(b.id);
    const z = depthEntry(ingrepen?.vervormingszone, b.id);
    if (!z) {
      zoneUnknown.push(`${b.id} ${nl(depth, 2)} m`);
      return;
    }
    b.deformationZone = { toDepth: r3(depthOf(z, cpt)), reason: z.reden.trim() };
    if (depth < b.deformationZone.toDepth - 1e-6) {
      waarschuwingen.push(melding(
        'VERVORMINGSZONE_DIEPER',
        `${b.id}: het profiel reikt tot ${nl(depth, 2)} m onder maaiveld, de vervormingszone (σz > m·σor) tot ${nl(b.deformationZone.toDepth, 2)} m (${b.deformationZone.reason}). SCIA vraagt het geologische profiel tot de diepte waar de funderingsdruk nog werkt (${SCIA_PROFILE_DEPTH_SOURCE}): verleng de onderste eenheid (verlengingen) of verdiep het onderzoek.`
      ));
    }
  });
  if (zoneUnknown.length) {
    waarschuwingen.push(melding(
      'VERVORMINGSZONE_ONBEKEND',
      `Diepte van de vervormingszone niet opgegeven (vervormingszone) voor ${zoneUnknown.join(', ')} (onderkant van het profiel). SCIA vraagt het geologische profiel tot de diepte waar de funderingsdruk nog werkt, tot waar σz ≤ m·σor (${SCIA_PROFILE_DEPTH_SOURCE}); toets de profieldiepte aan de belasting.`
    ));
  }

  const payload = buildGeologicProfilesPayload(soilin);
  const db4 = wrapDb4Container(payload, new Uint8Array(deflateSync(Buffer.from(payload))));
  const html = renderSoilinHtml(soilin);
  const soilinText = canonicalJson(soilin);

  // ── methods ──
  const order = d.profiles.cpts.map((c) => c.cptIdx);
  const methods = methodsOfSelection(working.cpts, order, d.units);
  methods.meldingen.forEach((m) => waarschuwingen.push(m));
  const byStiff = (pick) => {
    const m = new Map();
    order.forEach((i) => {
      const id = working.cpts[i][pick];
      if (!m.has(id)) m.set(id, []);
      m.get(id).push(working.cpts[i].id);
    });
    return [...m.keys()].sort().map((id) => ({ id, sonderingen: m.get(id) }));
  };
  const stijfheid = {
    alpha: byStiff('alphaMethod').map((x) => ({
      ...x,
      naam: x.id === 'A' ? 'vaste α volgens Sanglerat (SB260-21-6.4.10)' : x.id === 'B' ? 'α volgens SB260-21-6.4.10 Tabel 21-6-5' : 'onbekend',
      land: 'onbekend'
    })),
    E50: byStiff('stiffMethod').map((x) => ({
      ...x,
      naam: x.id === 'A' ? 'CUR 2003-7 (E50 = 1,25·Eoed voor cohesieve grond)' : x.id === 'B' ? 'E50 = Eoed' : 'onbekend',
      land: x.id === 'A' ? 'NL' : 'onbekend'
    })),
    E_def: { naam: 'E_def = β·E_oed,i, β = 1 − 2ν²/(1 − ν) = (1+ν)(1−2ν)/(1−ν) (ČSN 73 1001-conventie)', land: 'CZ' },
    m: {
      naam: 'SOILIN-coëfficiënt m van de structurele sterkte volgens de tabel van ČSN 73 1001: fijne grond 0,1 (E_def < 4 MPa) of 0,2; zand en grind zonder fijne fractie 0,2 onder en 0,3 boven het grondwater; met fijne fractie 0,3; rots en löss enkel door de ingenieur',
      land: 'CZ'
    },
    m_HS: { naam: 'spanningsexponent m van Hardening Soil (PLAXIS-export): 0,5 granulair, 1,0 cohesief (CUR 2003-7), tenzij handmatig', land: 'NL' }
  };
  waarschuwingen.push(melding(
    'SOILIN_STIJFHEID',
    'SOILIN-stijfheid: E_def = β·E_oed,i met β = 1 − 2ν²/(1 − ν) volgt de ČSN 73 1001-conventie [CZ] en E_oed,i = α·qc met α volgens SB260-21-6.4.10; geen van beide is als Belgische methode vastgesteld.'
  ));
  // the SCIA layer name is the letter; a unit with its own name is named too (e.g. "D (C2)")
  const mAuto = soilin.units
    .filter((u) => !u.mManual && u.m === 0.1)
    .map((u) => (!u.name || u.name.startsWith(`${u.letter} — `) || u.name === u.letter ? u.letter : `${u.letter} (${u.name})`));
  waarschuwingen.push(melding(
    'SOILIN_M',
    `m in de SOILIN-profielen is de coëfficiënt van de structurele sterkte van ČSN 73 1001 [CZ], per eenheid afgeleid uit de grondsoort, E_def en de grondwaterstand${mAuto.length ? `; eenheid ${mAuto.join(', ')}: fijne grond met E_def < 4 MPa, overconsolidatie niet aangetoond (m = 0,1)` : ''}. Rots en löss krijgen hun m enkel van de ingenieur (ingreep m_soilin).`
  ));

  // ── boreholes: rows with the reason of every placeholder ──
  const letters = soilin.units.map((u) => u.letter);
  const unitIds = d.units.map((u) => unitOutId(u.id));
  const boorprofielen = soilin.boreholes.map((b) => {
    const last = lastMeasured.get(b.id);
    const pc = d.profiles.cpts.find((c) => c.id === b.id);
    const cpt = working.cpts[pc.cptIdx];
    const end = cpt.data.length ? cpt.data[cpt.data.length - 1].z : cpt.layers[cpt.layers.length - 1].bot;
    const notReached = [];
    const lagen = b.rows.map((r, k) => {
      const row = { eenheid_id: unitIds[r.unit], letter: letters[r.unit], dikte_m: r3(r.thickness) };
      if (r.extended) row.verlengd = true;
      if (r.absent) {
        row.afwezig = k > last ? 'niet_bereikt' : 'ontbreekt';
        if (k > last) notReached.push(letters[r.unit]);
      }
      return row;
    });
    if (notReached.length) {
      waarschuwingen.push(melding(
        'EENHEID_NIET_BEREIKT',
        `${b.id} (einddiepte ${nl(end, 2)} m) bereikt eenheid ${notReached.join(', ')} niet: in het SCIA-profiel met ${nl(SOILIN_PLACEHOLDER_M, 2)} m; de grond onder de einddiepte is niet gemeten, niet afwezig.`
      ));
    }
    const out = { sondering_id: b.id, waterdiepte_m: r3(b.waterDepth), lagen };
    if (b.extension) {
      out.verlenging = { eenheid_id: unitIds[b.extension.unit], letter: letters[b.extension.unit], van_m: b.extension.fromDepth, tot_m: b.extension.toDepth, reden: b.extension.reason };
    }
    if (b.deformationZone) out.vervormingszone = { tot_m: b.deformationZone.toDepth, reden: b.deformationZone.reason };
    return out;
  });

  const eenheden = d.units.map((u, k) => {
    const su = soilin.units[k];
    return {
      id: unitIds[k],
      letter: u.letter,
      naam: u.name,
      type: u.type,
      subtype: u.subtype,
      volgorde: k,
      leden: [...u.members]
        .sort((a, b) => order.indexOf(a.cptIdx) - order.indexOf(b.cptIdx) || a.layerIdx - b.layerIdx)
        .map(({ cptIdx, layerIdx }) => {
          const layer = working.cpts[cptIdx].layers[layerIdx];
          return { cpt_id: working.cpts[cptIdx].id, laag: layerIdx + 1, van_m: r3(layer.top), tot_m: r3(layer.bot) };
        }),
      parameters: {
        gamma: r3(u.characteristic.g),
        gamma_sat: r3(u.characteristic.gs),
        phi: r3(u.characteristic.phi),
        c: r3(u.characteristic.c),
        cu: r3(u.characteristic.cu),
        afleiding: u.characteristic.mode === 'min' ? 'ondergrens' : 'gewogen_gemiddelde'
      },
      soilin: {
        E_def_MPa: su.EdefMPa,
        nu: su.nu,
        beta: su.beta,
        gamma_droog: su.gammaDry,
        gamma_sat: su.gammaSat,
        m: su.m,
        m_regel: su.mRule,
        m_handmatig: su.mManual,
        E_def_afleiding: d.settings.characteristic === 'min' ? 'ondergrens' : 'gewogen_gemiddelde'
      },
      m_HS: su.mHS
    };
  });

  const sonderingen = d.profiles.cpts.map((c) => {
    const cpt = working.cpts[c.cptIdx];
    const b = bron.get(c.cptIdx);
    const end = cpt.data.length ? cpt.data[cpt.data.length - 1].z : cpt.layers[cpt.layers.length - 1].bot;
    return {
      id: c.id,
      x: r3(cpt.x),
      y: r3(cpt.y),
      afstand_m: r3(c.dist),
      maaiveld_mTAW: r3(cpt.elev),
      maaiveld_bron: b.maaiveld,
      grondwater_m: r3(cpt.wt),
      grondwater_bron: b.grondwater,
      einddiepte_m: r3(end)
    };
  });

  const files = {
    [OUTPUT_FILES.eenheden]: new TextEncoder().encode(csv.text),
    [OUTPUT_FILES.soilin]: new TextEncoder().encode(soilinText),
    [OUTPUT_FILES.html]: new TextEncoder().encode(html),
    [OUTPUT_FILES.db4]: db4
  };
  const bestanden = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256Hex(bytes)]));
  const doc = {
    tool: { naam: tool.naam, versie: tool.versie, commit: tool.commit },
    snapshot_sha256: sha256Hex(snapshotBytes),
    posities_sha256: positiesBytes ? sha256Hex(positiesBytes) : null,
    ingrepen_sha256: ingrepenBytes ? sha256Hex(ingrepenBytes) : null,
    project: projectName,
    datum: datum || null,
    instellingen: { minMatch: d.settings.minMatch, karakteristiek: d.settings.characteristic },
    basis,
    handmatig,
    sonderingen,
    uitgesloten: uitgesloten.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
    eenheden,
    boorprofielen,
    methoden: { classificatie: methods.classificatie, parameters: methods.parameters, stijfheid },
    bestanden,
    aannames,
    waarschuwingen
  };
  files[OUTPUT_FILES.stratigrafie] = new TextEncoder().encode(canonicalJson(doc));
  return { files, doc, soilin };
}
