// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/methods.js — country of origin of every method id madep-cp can put in a file, so
// that no output of the headless CLI carries a method without its label (civiel contract
// `methode.land`: BE, NL, FR, DE, UK, INT, onbekend).
//
// The ids are madep-cp's own (`cpt.method`, `cpt.paramMethod`), unchanged — nothing is renamed.
//
//   classification (`cpt.method`)
//     robertson      Robertson (1990)                 INT  international literature
//     robertson2016  Robertson (2016)                 INT  international literature
//     cur3           CUR 3 layers                     NL   Dutch CUR route
//     nen6740        NEN 6740                         NL   Dutch standard
//     sb260          classification on the Tabel 3    BE   (see below)
//                    catalogue (label "NEN Tabel 3 / EC7" in the app)
//   layer parameters (`cpt.paramMethod`)
//     sb260          Tabel 3 catalogue                BE   (see below)
//     def            generic "DEF tabel" by CPT type  onbekend (origin not documented in madep-cp)
//
// Tabel 3 (src/lib/cpt-app/eurocode-tabel3.js, headed "NEN / Eurocode 7 Tabel 3" in the code):
// established by the civiel lead with the user (2026-11-17) as Tabel 3 of the Buildwise guideline
// on retaining structures (March 2022, civiel source id `buildwise-ec7-beschoeiingen-2022`), which
// takes it over from NBN EN 1997-1 ANB:2022; the "NEN" in the code header is a wrong label (the
// app code is not changed here). The cell-by-cell verification of the catalogue against that table
// is still running in civiel (`kb/verificatie/`), hence `verificatie: "lopend"` on every output
// that carries it. Only layers whose parameters actually come from the catalogue are Tabel 3
// values: detect.js falls back on DEF[type] when no Tabel 3 row is suggested, and the engineer can
// override a value — site/section.js reports such layers.
//
// `onbekend` is deliberate: it is not usable in a verification (contract `methode`), and it is
// never silently passed on as Belgian.

import { CAT } from '../eurocode-tabel3.js';

const TABEL3 = {
  land: 'BE',
  bron: 'buildwise-ec7-beschoeiingen-2022, Tabel 3',
  editie: 'ANB:2022 via Buildwise 2022',
  verificatie: 'lopend'
};

export const CLASSIFICATION_METHODS = {
  robertson: { land: 'INT', naam: 'Robertson (1990)' },
  robertson2016: { land: 'INT', naam: 'Robertson (2016)' },
  cur3: { land: 'NL', naam: 'CUR 3 layers' },
  nen6740: { land: 'NL', naam: 'NEN 6740' },
  sb260: { ...TABEL3, naam: 'Tabel 3 (Buildwise 2022 / NBN EN 1997-1 ANB:2022)' }
};

export const PARAMETER_METHODS = {
  sb260: { ...TABEL3, naam: 'Tabel 3 (Buildwise 2022 / NBN EN 1997-1 ANB:2022)' },
  def: { land: 'onbekend', naam: 'DEF-tabel (herkomst niet vastgesteld)' }
};

function describeMethod(table, id) {
  const m = table[id];
  const out = { id: String(id), land: m?.land ?? 'onbekend' };
  if (m?.bron) out.bron = m.bron;
  if (m?.editie) out.editie = m.editie;
  if (m?.verificatie) out.verificatie = m.verificatie;
  return out;
}

/** {id, land[, bron, editie, verificatie]} for a classification method id; unknown ids are
    `onbekend`, never dropped. */
export function classificationMethod(id) {
  return describeMethod(CLASSIFICATION_METHODS, id);
}

/** {id, land[, bron, editie, verificatie]} for a layer-parameter method id. */
export function parameterMethod(id) {
  return describeMethod(PARAMETER_METHODS, id);
}

/** Text label for stderr / waarschuwingen: `nen6740 [NL]`, `sb260 [BE, verificatie lopend]`. */
export function methodLabel(m) {
  return `${m.id} [${m.land}${m.verificatie ? `, verificatie ${m.verificatie}` : ''}]`;
}

const PARAM_KEYS = ['g', 'gs', 'phi', 'c', 'cu'];

/**
 * Where the parameters of one saved layer come from, for a CPT on the Tabel 3 route
 * (`paramMethod` sb260): 'tabel3' when g, γsat, φ', c', cu equal the catalogue row of the layer's
 * subtype (also after the engineer picked that row); 'handmatig' when they do not and the engineer
 * overrode a parameter (layer.ovr.<g|gs|phi|c|cu>); otherwise 'def' — the
 * DEF[type] fallback of layers/segments.js when no Tabel 3 row was suggested (origin onbekend).
 * For any other paramMethod: null.
 */
export function tabel3Origin(cpt, layer) {
  if (cpt.paramMethod !== 'sb260') return null;
  const row = CAT.find((r) => r.subtype === layer.subtype);
  if (row && PARAM_KEYS.every((k) => row[k] === layer[k])) return 'tabel3';
  return layer.ovr && PARAM_KEYS.some((k) => layer.ovr[k]) ? 'handmatig' : 'def';
}
