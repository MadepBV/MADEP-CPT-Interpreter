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
//   both
//     aangeleverd    supplied by the caller           onbekend here; the caller holds method and land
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

/** Method id of CPTs whose layers, soil types and parameters a caller supplies (e.g. civiel's
    confirmed interpretation): the method and its land are the caller's, not madep-cp's. */
export const SUPPLIED = 'aangeleverd';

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
  sb260: { ...TABEL3, naam: 'Tabel 3 (Buildwise 2022 / NBN EN 1997-1 ANB:2022)' },
  [SUPPLIED]: { land: 'onbekend', naam: 'aangeleverd door de aanroeper (methode en land bij de aanroeper)' }
};

export const PARAMETER_METHODS = {
  sb260: { ...TABEL3, naam: 'Tabel 3 (Buildwise 2022 / NBN EN 1997-1 ANB:2022)' },
  def: { land: 'onbekend', naam: 'DEF-tabel (herkomst niet vastgesteld)' },
  [SUPPLIED]: { land: 'onbekend', naam: 'aangeleverd door de aanroeper (methode en land bij de aanroeper)' }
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

/**
 * Methods of a CPT selection with their land, and the warnings every headless output carries
 * (moved out of site/section.js unchanged; shared by `doorsnede` and `stratigrafie`).
 *
 * @param {object[]} cpts   the project's CPT states
 * @param {number[]} order  indices of the chosen CPTs, in section order
 * @param {Array<{name: string, members: Array<{cptIdx: number, layerIdx: number}>}>} units
 * @returns {{classificatie: object[], parameters: object[], meldingen: Array<{code: string, tekst: string}>, waarschuwingen: string[]}}
 */
export function methodsOfSelection(cpts, order, units) {
  const meldingen = [];
  const push = (code, tekst) => meldingen.push({ code, tekst });
  const methodsOf = (pick, label) => {
    const byId = new Map();
    order.forEach((i) => {
      const id = cpts[i][pick];
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(cpts[i].id);
    });
    return [...byId.keys()].sort().map((id) => ({ m: label(id), cpts: byId.get(id) }));
  };
  const cls = methodsOf('method', classificationMethod);
  const par = methodsOf('paramMethod', parameterMethod);
  [...cls.map((x) => ({ ...x, kind: 'classificatie' })), ...par.map((x) => ({ ...x, kind: 'parameters' }))].forEach(({ m, cpts: ids, kind }) => {
    if (m.id === SUPPLIED) {
      push('METHODE_AANGELEVERD', `${kind} ${m.id} (${ids.join(', ')}): aangeleverd door de aanroeper; methode, land en bron staan bij de aanroeper.`);
      return;
    }
    if (m.land === 'BE') {
      if (m.verificatie) {
        push(
          'TABEL3_VERIFICATIE',
          `${kind} ${methodLabel(m)} (${ids.join(', ')}): ${m.bron}, ${m.editie}; de cel-per-celverificatie van de catalogus in madep-cp loopt nog.`
        );
      }
      return;
    }
    const why =
      m.land === 'NL'
        ? 'Nederlandse methode, niet stilzwijgend in België toe te passen'
        : m.land === 'INT'
          ? 'internationale vakliteratuur, geen Belgische methode'
          : 'herkomst niet vastgesteld, niet bruikbaar in een toetsing';
    push('METHODE_LAND', `${kind} ${methodLabel(m)} (${ids.join(', ')}): ${why}.`);
  });
  const notTable = { def: [], handmatig: [] };
  units.forEach((u) =>
    u.members.forEach(({ cptIdx, layerIdx }) => {
      const cpt = cpts[cptIdx];
      const origin = tabel3Origin(cpt, cpt.layers[layerIdx]);
      if (origin === 'def' || origin === 'handmatig') notTable[origin].push(`${cpt.id} laag ${layerIdx + 1} (${cpt.layers[layerIdx].subtype || cpt.layers[layerIdx].type})`);
    })
  );
  if (notTable.def.length) {
    push('PARAMETERS_DEF', `Parameters niet uit Tabel 3 maar uit de DEF-terugval van madep-cp (herkomst onbekend): ${notTable.def.join(', ')}.`);
  }
  if (notTable.handmatig.length) {
    push('PARAMETERS_HANDMATIG', `Parameters door de ingenieur gewijzigd, geen tabelwaarde: ${notTable.handmatig.join(', ')}.`);
  }
  units.forEach((u) => {
    const used = new Set(u.members.map((m) => cpts[m.cptIdx].method));
    if (used.size > 1) push('METHODEN_GEMENGD', `Eenheid ${u.name}: leden uit verschillende classificatiemethoden (${[...used].sort().join(', ')}).`);
  });
  return { classificatie: cls.map((x) => x.m), parameters: par.map((x) => x.m), meldingen, waarschuwingen: meldingen.map((m) => m.tekst) };
}
