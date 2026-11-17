// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/interpret.js — file → interpretation → project snapshot, without a DOM.
//
// The chain is the app's "open the file and click through to the layers", step for step, with
// the app's own modules:
//   1. one fresh CPT state per file (cpt-state.js; the first file gets CPT-1 like the app's
//      initial CPT, every next file CPT-<n+1> like importCptFiles)
//   2. the app's parser (load/parsers/gef.js, csv.js, excel.js) — untouched
//   3. the import review: headless, only a file that needs no human judgement passes
//      (review-gate.js); the rows are the parser's rows, i.e. what an unchanged confirmation
//      of the dialog applies
//   4. applyParsedCpt (load/apply-parsed-cpt.js) and the id = file name without extension
//   5. Stage 2: classifyCpt (classification/run.js) with the CPT's method — runClass assigns
//      useSB260params / classified / rfAssumedCount exactly like this
//   6. Stage 3: detectLayers(cpt, layersCtx(cpt)) (layers/detect.js) with the CPT's settings
//   7. the stage rail reached Stage 3 (`_maxStage` = 2, project/nav.js trackMaxStage)
//   8. buildProjectSnapshot (project-io/snapshot.js), serialised like the app's saveProject
//      (JSON.stringify(snapshot, null, 1)), `savedAt` left empty so two runs give the same bytes.
//
// Nothing here writes coordinates the app would not write: #XYID is reported, not adopted.

import { parseGEF } from '../load/parsers/gef.js';
import { parseCsvCpt } from '../load/parsers/csv.js';
import { parseExcelCpt, loadXlsxModule } from '../load/parsers/excel.js';
import { applyParsedCpt, NO_DATA_ROWS_MESSAGE } from '../load/apply-parsed-cpt.js';
import { isCsvCptFile, isExcelCptFile, stripCptFileExtension } from '../load/file-kind.js';
import { classifyCpt } from '../classification/run.js';
import { detectLayers } from '../layers/detect.js';
import { layersCtx } from '../layers/context.js';
import { trackMaxStage } from '../project/nav.js';
import { buildProjectSnapshot, validateProjectSnapshot } from '../project-io/snapshot.js';
import { newCptState } from './cpt-state.js';
import { reviewGate } from './review-gate.js';
import { readGefXyid, readGefZid } from './gef-xyid.js';
import {
  CLASSIFICATION_METHODS,
  PARAMETER_METHODS,
  classificationMethod,
  parameterMethod,
  methodLabel,
  tabel3Origin
} from './methods.js';
import { Refusal, UsageError, nl } from './refusal.js';

/** Stage index of the layer table (0 Load, 1 Classification, 2 Layers). */
export const LAYERS_STAGE = 2;

function decodeText(bytes) {
  // FileReader.readAsText: UTF-8, a leading BOM is dropped, invalid bytes become U+FFFD.
  return new TextDecoder('utf-8').decode(bytes);
}

function toArrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/**
 * Parse one file the way the app's importer would, and decide the review headlessly.
 * @returns {Promise<{parsed: object, text: string|null, reasons: string[]}>}
 */
export async function parseCptFile(name, bytes) {
  const file = { name, type: '' };
  let parsed;
  let text = null;
  if (isExcelCptFile(file)) {
    parsed = parseExcelCpt(await loadXlsxModule(), toArrayBuffer(bytes), name);
  } else if (isCsvCptFile(file)) {
    text = decodeText(bytes);
    parsed = parseCsvCpt(text, name);
  } else {
    text = decodeText(bytes);
    parsed = parseGEF(text, name);
  }
  return { parsed, text, reasons: reviewGate(parsed, text) };
}

/** Stages 1–3 on a fresh CPT state, in the app's order. Mutates and returns `cpt`. */
export function interpretParsed(cpt, parsed, name, { methode, param } = {}) {
  const patch = applyParsedCpt(cpt, { ...parsed, rows: parsed.rows });
  if (!patch) throw new Refusal(`${name}: ${NO_DATA_ROWS_MESSAGE}`);
  Object.assign(cpt, patch);
  cpt.id = stripCptFileExtension(name);

  if (methode) cpt.method = methode; // selM
  if (param) cpt.paramMethod = param; // setParamMethod (re-detects; here detection follows)

  trackMaxStage(cpt, 1);
  const result = classifyCpt(cpt);
  cpt.useSB260params = result.useSB260params;
  cpt.classified = result.classified;
  cpt.rfAssumedCount = result.rfAssumedCount;
  cpt.layers = detectLayers(cpt, layersCtx(cpt));
  trackMaxStage(cpt, LAYERS_STAGE);
  return cpt;
}

function describe(cpt, parsed, text) {
  const lines = [];
  const n = cpt.data.length;
  const end = n ? cpt.data[n - 1].z : null;
  const zid = parsed.format === 'GEF' ? readGefZid(text) : null;
  let maaiveld;
  if (cpt.elev == null) maaiveld = 'maaiveld ontbreekt';
  else {
    maaiveld = `maaiveld ${nl(cpt.elev, 3)} m TAW (${cpt.elevSource || 'bestand'}`;
    if (zid) maaiveld += zid.hoogtestelsel === 'TAW' ? `, GEF-hoogtecode ${zid.code} = TAW` : `, GEF-hoogtecode ${zid.code}: hoogtestelsel onbekend, door madep-cp toch als m TAW gelezen`;
    maaiveld += ')';
  }
  const grondwater = cpt.wtFromFile
    ? `grondwater ${nl(cpt.wt, 3)} m onder maaiveld (bron: ${cpt.wtSource})`
    : `grondwater ontbreekt in het bestand (madep-cp vult ${nl(cpt.wt, 2)} m in; geen gegeven)`;
  const cls = classificationMethod(cpt.method);
  const par = parameterMethod(cpt.paramMethod);
  lines.push(
    `${cpt.id} (${parsed.fileName}): ${n} metingen, einddiepte ${nl(end, 3)} m, ${maaiveld}, ${grondwater}; ` +
      `${cpt.layers.length} lagen; classificatie ${methodLabel(cls)}, parameters ${methodLabel(par)}`
  );
  if (par.verificatie) lines.push(`${cpt.id}: parameters ${par.id} = ${par.bron} (${par.editie}); verificatie van de catalogus ${par.verificatie}`);
  const def = cpt.layers.map((l, i) => (tabel3Origin(cpt, l) === 'def' ? i + 1 : 0)).filter(Boolean);
  if (def.length) lines.push(`${cpt.id}: lagen ${def.join(', ')} zonder Tabel 3-rij: parameters uit de DEF-terugval van madep-cp (herkomst onbekend)`);
  if (parsed.skipped?.length) lines.push(`${cpt.id}: ${parsed.skipped.length} rijen overgeslagen door de parser (zoals in het nazichtscherm)`);
  if (parsed.format === 'GEF') {
    const xy = readGefXyid(text);
    if (xy) {
      lines.push(
        `${cpt.id}: #XYID code ${xy.code}, x ${nl(xy.x, 3)}, y ${nl(xy.y, 3)} — stelsel ${xy.stelsel === 'lambert72' ? 'Lambert 72 (EPSG:31370)' : 'onbekend'}; ` +
          'niet in de snapshot overgenomen (madep-cp leest #XYID niet)'
      );
    }
  } else if (cpt.x != null && cpt.y != null) {
    lines.push(`${cpt.id}: x ${nl(cpt.x, 3)}, y ${nl(cpt.y, 3)} uit de bestandskop door madep-cp overgenomen — stelsel onbekend`);
  }
  return lines;
}

/**
 * @param {Array<{name: string, bytes: Uint8Array}>} files
 * @param {{methode?: string, param?: string, naam?: string, appVersion?: string}} options
 * @returns {Promise<{snapshot: object, text: string, report: string[]}>}
 * @throws {Refusal} when any file needs the review dialog or cannot be read (no partial output)
 */
export async function interpretFiles(files, { methode, param, naam, appVersion = '' } = {}) {
  if (!files.length) throw new UsageError('geen bestanden opgegeven');
  if (methode != null && !CLASSIFICATION_METHODS[methode]) {
    throw new UsageError(`onbekende --methode "${methode}" (${Object.keys(CLASSIFICATION_METHODS).join(', ')})`);
  }
  if (param != null && !PARAMETER_METHODS[param]) {
    throw new UsageError(`onbekende --param "${param}" (${Object.keys(PARAMETER_METHODS).join(', ')})`);
  }

  const refusals = [];
  const cpts = [];
  const report = [];
  for (let i = 0; i < files.length; i++) {
    const { name, bytes } = files[i];
    const { parsed, text, reasons } = await parseCptFile(name, bytes);
    if (reasons.length) {
      reasons.forEach((r) => refusals.push(`${name}: ${r}`));
      continue;
    }
    const cpt = interpretParsed(newCptState(`CPT-${i + 1}`), parsed, name, { methode, param });
    cpts.push(cpt);
    report.push(...describe(cpt, parsed, text));
  }
  if (refusals.length) {
    throw new Refusal('bestand(en) vragen het nazichtscherm van de app; niets geschreven', refusals, 'NAZICHT_NODIG');
  }

  const ids = cpts.map((c) => c.id);
  const dup = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (dup.length) {
    throw new Refusal('sonderingen met dezelfde naam; een doorsnede en civiel kunnen ze niet uit elkaar houden', dup.map((d) => `dubbele naam: ${d}`), 'DUBBELE_NAAM');
  }

  const project = {
    name: naam || 'CPT Project',
    cpts,
    activeCptIdx: 0,
    phase: 'analysis',
    stratigraphy: null,
    sectionOrder: cpts.map((_, i) => i)
  };
  const snapshot = buildProjectSnapshot(project, { activeStage: LAYERS_STAGE, savedAt: '', appVersion });
  if (!validateProjectSnapshot(snapshot)) throw new Error('interne fout: snapshot niet geldig');
  return { snapshot, text: JSON.stringify(snapshot, null, 1), report };
}
