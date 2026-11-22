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
//     setUnitSoilinM) and settings, replayed in order;
//   - stratigrafie.json: units, members, SOILIN rows with the reason of each 0.01 m row,
//     methods with their land, assumptions and warnings, hashes of every file.

import { deflateSync } from 'node:zlib';
import { validateProjectSnapshot } from '../project-io/snapshot.js';
import { buildProfiles } from '../stratigraphy/profiles.js';
import { createStratigraphyStore, DEFAULT_SETTINGS } from '../stratigraphy/store.js';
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
  m_soilin: ['actie', 'eenheid', 'm', 'reden']
};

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
  if (!isObj(ingrepen)) throw new Refusal('--ingrepen moet een JSON-object {"instellingen": {…}, "stappen": […]} zijn');
  const bad = [];
  const extra = Object.keys(ingrepen).filter((k) => !['instellingen', 'stappen'].includes(k));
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
  const steps = ingrepen.stappen ?? [];
  if (!Array.isArray(steps)) bad.push('stappen moet een lijst zijn');
  else
    steps.forEach((s, n) => {
      const keys = isObj(s) ? STEP_KEYS[s.actie] : null;
      if (!keys) {
        bad.push(`stap ${n + 1}: actie moet toewijzen, samenvoegen, hernoemen of m_soilin zijn`);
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
    });
  if (bad.length) throw new Refusal('ongeldig --ingrepen-bestand', bad, 'INGREPEN_ONGELDIG');
}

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

  // ── interpretation: saved, carried over, or recomputed ──
  const store = createStratigraphyStore({ getProject: () => working, layerParamsFor });
  const savedRaw = original.stratigraphy;
  const saved = savedRaw && savedRaw.version === STATE_VERSION && savedRaw.result ? savedRaw : null;
  const st = store.state(); // working.stratigraphy, settings completed with the defaults
  const inst = ingrepen?.instellingen || {};
  const profiles = buildProfiles(working);
  let basis;
  let mustRun = !saved;
  const staleReasons = [];
  if (saved) {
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
    } else {
      const u = unitByOut(s.eenheid);
      if (!u) fail(`onbekende eenheid ${s.eenheid}`);
      store.renameUnit(u.id, s.naam ?? '');
    }
  });

  const d = store.derived();
  if (d.stale || !d.units.length) throw new Error('stratigrafie: geen verse eenheden na de correlatie');
  const handmatig = !!st.result.manual;
  aannames.push(
    basis === 'snapshot'
      ? `Eenheden uit de stratigrafie van de snapshot${saved.result.manual ? ' (met de ingrepen van de ingenieur)' : ' (automatische correlatie)'}${steps.length ? `, gevolgd door ${steps.length} ingreep/ingrepen uit --ingrepen` : ''}.`
      : `Eenheden uit de automatische correlatie van madep-cp${steps.length ? `, gevolgd door ${steps.length} ingreep/ingrepen uit --ingrepen` : ''}.`
  );
  aannames.push(
    `Correlatie (madep-cp): ordebewarende uitlijning tussen naburige sonderingen langs de kleinstekwadratenlijn door de sonderingen, minMatch ${nl(d.settings.minMatch, 2)}; eenheden geordend op diktegewogen gemiddeld peil.`
  );
  aannames.push(
    d.settings.characteristic === 'min'
      ? "Parameters per eenheid: φ', c' en cu = kleinste waarde over de leden (ondergrens); γ, γsat en de stijfheid = diktegewogen gemiddelde."
      : "Parameters per eenheid: diktegewogen gemiddelde over de leden (γ, γsat, φ', c', cu en de stijfheid). Een gemiddelde van tabelwaarden is geen voorzichtige karakteristieke waarde."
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
  const mAuto = soilin.units.filter((u) => !u.mManual && u.m === 0.1).map((u) => u.letter);
  waarschuwingen.push(melding(
    'SOILIN_M',
    `m in de SOILIN-profielen is de coëfficiënt van de structurele sterkte van ČSN 73 1001 [CZ], per eenheid afgeleid uit de grondsoort, E_def en de grondwaterstand${mAuto.length ? `; eenheid ${mAuto.join(', ')}: fijne grond met E_def < 4 MPa, overconsolidatie niet aangetoond (m = 0,1)` : ''}. Rots en löss krijgen hun m enkel van de ingenieur (ingreep m_soilin).`
  ));

  // ── boreholes: rows with the reason of every placeholder ──
  const letters = soilin.units.map((u) => u.letter);
  const unitIds = d.units.map((u) => unitOutId(u.id));
  const boorprofielen = soilin.boreholes.map((b) => {
    const present = b.rows.map((r) => !r.absent);
    const last = present.lastIndexOf(true);
    const pc = d.profiles.cpts.find((c) => c.id === b.id);
    const cpt = working.cpts[pc.cptIdx];
    const end = cpt.data.length ? cpt.data[cpt.data.length - 1].z : cpt.layers[cpt.layers.length - 1].bot;
    const notReached = [];
    const lagen = b.rows.map((r, k) => {
      const row = { eenheid_id: unitIds[r.unit], letter: letters[r.unit], dikte_m: r3(r.thickness) };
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
    return { sondering_id: b.id, waterdiepte_m: r3(b.waterDepth), lagen };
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
        m_handmatig: su.mManual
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
