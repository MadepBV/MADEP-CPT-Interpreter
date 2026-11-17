// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// site/section.js — `madep-cp doorsnede`: the existing stratigraphy engine along a given line.
//
// Input: a .madep.json snapshot, a polyline, a maximum offset, optionally confirmed positions,
// a CPT selection and a terrain profile. Output: the binding `doorsnede.json` structure of
// civiel WP-02 §3 (sorted keys, 3 decimals, LF — written by headless/json.js canonicalJson).
//
// What is the engine's and what is added here:
//   engine (unchanged)  buildProfiles (with the optional chainage/include parameter),
//                       correlateProfiles, deriveUnitProperties, buildSectionPolygons, unitLetter,
//                       DEFAULT_SETTINGS — the same calls, in the same order, as store.js run() /
//                       derived(); the two store warnings are reproduced in `storeWarnings` below
//   added               projection on the polyline (site/polyline.js), the selection and its
//                       reasons, the terrain (site/terrain.js), the method labels (headless/methods.js)
//
// Never: an assumed coordinate system, the app's 50 m fallback spacing, a silent drop of a CPT.

import { validateProjectSnapshot, applyProjectSnapshot } from '../project-io/snapshot.js';
import { buildProfiles } from '../stratigraphy/profiles.js';
import { correlateProfiles } from '../stratigraphy/correlate.js';
import { deriveUnitProperties, unitLetter } from '../stratigraphy/units.js';
import { buildSectionPolygons } from '../stratigraphy/geometry.js';
import { DEFAULT_SETTINGS } from '../stratigraphy/store.js';
import { newCptState } from '../headless/cpt-state.js';
import { classificationMethod, parameterMethod, methodLabel, tabel3Origin } from '../headless/methods.js';
import { Refusal, nl } from '../headless/refusal.js';
import { r3, sha256Hex } from '../headless/json.js';
import { lineLength, projectOnLine, validateLine } from './polyline.js';
import { validateProfile, profileAt, effectiveTerrain, lobeFromPolygon, lobeToPolygon, followTerrain } from './terrain.js';

/** Terrain vs CPT surface level: above this difference a warning is written.
    Meldingsdrempel, geen normwaarde (civiel WP-02 §3). */
export const TERRAIN_WARNING_THRESHOLD_M = 0.25;

/** Two CPTs closer than this along the line cannot both be drawn (refused with their names). */
export const MIN_SPACING_ALONG_M = 0.01;

const STATE_VERSION = 1; // stratigraphy/store.js STATE_VERSION

function restoreProject(snapshot) {
  const project = { name: '', cpts: [], activeCptIdx: 0, phase: 'analysis', stratigraphy: null, sectionOrder: [] };
  applyProjectSnapshot(project, snapshot, { newCptState });
  return project;
}

function unitOutId(id) {
  return /^u\d+$/.test(id) ? `U${id.slice(1)}` : String(id);
}

/* store.js collectWarnings, same rules and wording (the store keeps it private). */
function storeWarnings(units, profiles, lookup) {
  const warnings = [];
  units.forEach((u) => {
    const families = new Set(
      u.members.map(({ cptIdx, layerIdx }) => {
        const l = lookup.get(`${cptIdx}:${layerIdx}`);
        return l ? (l.type === 'Sand' || l.type === 'Gravel' || l.type === 'Silty sand' ? 'granular' : 'cohesive') : null;
      })
    );
    families.delete(null);
    if (families.size > 1) {
      warnings.push(`Eenheid ${u.name}: combineert cohesieve en granulaire lagen — controleer de toewijzing.`);
    }
    const byCpt = new Map();
    u.members.forEach((m) => {
      if (!byCpt.has(m.cptIdx)) byCpt.set(m.cptIdx, []);
      byCpt.get(m.cptIdx).push(m.layerIdx);
    });
    byCpt.forEach((layerIdxs, cptIdx) => {
      layerIdxs.sort((a, b) => a - b);
      for (let i = 1; i < layerIdxs.length; i++) {
        if (layerIdxs[i] - layerIdxs[i - 1] > 1) {
          const cpt = profiles.cpts.find((c) => c.cptIdx === cptIdx);
          warnings.push(`Eenheid ${u.name}: niet-aaneengesloten lagen in ${cpt?.id || 'CPT'} — er ligt een andere eenheid tussen.`);
          break;
        }
      }
    });
  });
  return warnings;
}

function midTaw(unit, lookup) {
  let sum = 0;
  let w = 0;
  unit.members.forEach(({ cptIdx, layerIdx }) => {
    const l = lookup.get(`${cptIdx}:${layerIdx}`);
    if (!l) return;
    const weight = Math.max(l.thk, 0.01);
    sum += ((l.topTaw + l.botTaw) / 2) * weight;
    w += weight;
  });
  return w ? sum / w : -Infinity;
}

/**
 * Decide whether the snapshot's stratigraphy (with the engineer's manual edits) can be used for
 * the chosen CPTs, or why not. Same staleness rule as store.js derived() (fingerprint of the
 * app's own profile set), plus what a different line can change.
 */
function storedInterpretation(original, working, profiles) {
  const st = original.stratigraphy;
  if (!st || st.version !== STATE_VERSION || !st.result) return { use: false, manual: false };
  const manual = !!st.result.manual;
  if (!manual) return { use: false, manual: false, automatic: true };
  const appProfiles = buildProfiles(original);
  const reasons = [];
  if (st.result.fingerprint !== appProfiles.fingerprint) {
    reasons.push('ze is verouderd in de app zelf (lagen, maaiveld of sonderingen gewijzigd na de interpretatie)');
  }
  const appOrder = appProfiles.cpts.map((c) => c.cptIdx);
  const chosen = profiles.cpts.map((c) => c.cptIdx);
  const missing = chosen.filter((i) => !appOrder.includes(i));
  if (missing.length) {
    reasons.push(`${missing.map((i) => working.cpts[i].id).join(', ')} maakte(n) er geen deel van uit`);
  }
  const elevChanged = chosen.filter((i) => working.cpts[i].elev !== original.cpts[i].elev);
  if (elevChanged.length) {
    reasons.push(`het maaiveld van ${elevChanged.map((i) => working.cpts[i].id).join(', ')} is vervangen via --posities`);
  }
  if (!missing.length) {
    // Same neighbours = same correlation basis; a line drawn the other way round keeps them.
    const appSub = appOrder.filter((i) => chosen.includes(i));
    if (appSub.join(',') !== chosen.join(',') && [...appSub].reverse().join(',') !== chosen.join(',')) {
      reasons.push('de volgorde van de sonderingen langs deze lijn verschilt van die in de app (de correlatie gebeurt tussen buren)');
    }
  }
  if (reasons.length) return { use: false, manual: true, reasons };
  const keep = new Set(chosen);
  const units = st.result.units
    .map((u) => ({ id: u.id, name: u.name, members: u.members.filter((m) => keep.has(m.cptIdx)) }))
    .filter((u) => u.members.length);
  return { use: true, manual: true, units, subset: chosen.length < appOrder.length };
}

/**
 * @param {{snapshotBytes: Uint8Array, lijn: number[][], maxDwars: number,
 *          posities?: object|null, cptIds?: string[]|null, terrein?: number[][]|null,
 *          tool: {naam: string, versie: string, commit: string}}} input
 * @returns {object} the doorsnede.json structure (numbers already rounded)
 * @throws {Refusal}
 */
export function buildSection({ snapshotBytes, lijn, maxDwars, posities = null, cptIds = null, terrein = null, tool }) {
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
  validateLine(lijn);
  if (!(typeof maxDwars === 'number' && Number.isFinite(maxDwars) && maxDwars >= 0)) {
    throw new Refusal('--max-dwars moet een getal ≥ 0 zijn (in m)');
  }
  const original = restoreProject(snapshot);
  const working = structuredClone(original);
  const ids = working.cpts.map((c) => c.id);
  const dups = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (dups.length) throw new Refusal('de snapshot bevat sonderingen met dezelfde naam', dups.map((d) => `dubbele naam: ${d}`), 'DUBBELE_NAAM');

  // ── selection ──
  let candidates;
  if (cptIds) {
    const unknown = cptIds.filter((id) => !ids.includes(id));
    if (unknown.length) throw new Refusal('onbekende sondering(en) in --cpts', unknown.map((id) => `niet in de snapshot: ${id}`));
    candidates = working.cpts.map((_, i) => i).filter((i) => cptIds.includes(ids[i]));
    working.cpts.forEach((c, i) => {
      if (!candidates.includes(i)) uitgesloten.push({ id: c.id, reden: 'niet geselecteerd (--cpts)' });
    });
  } else {
    candidates = working.cpts.map((_, i) => i);
  }

  // ── positions: confirmed positions for every candidate, or the snapshot's own for every one ──
  if (posities) {
    const unknown = Object.keys(posities).filter((id) => !ids.includes(id));
    if (unknown.length) throw new Refusal('--posities noemt sonderingen die niet in de snapshot staan', unknown.map((id) => `onbekend: ${id}`));
    const lacking = candidates.filter((i) => !posities[ids[i]]).map((i) => ids[i]);
    if (lacking.length) {
      throw new Refusal('--posities moet elke gekozen sondering bevatten (geen mengsel van bevestigde en snapshot-liggingen)', lacking.map((id) => `geen positie voor ${id}`));
    }
    const bad = [];
    candidates.forEach((i) => {
      const p = posities[ids[i]];
      if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) bad.push(`${ids[i]}: x en y moeten eindige getallen zijn`);
      if (p && p.maaiveld != null && !Number.isFinite(p.maaiveld)) bad.push(`${ids[i]}: maaiveld moet een eindig getal of null zijn`);
    });
    if (bad.length) throw new Refusal('ongeldige --posities', bad);
    const keptElev = [];
    candidates.forEach((i) => {
      const p = posities[ids[i]];
      const cpt = working.cpts[i];
      cpt.x = p.x;
      cpt.y = p.y;
      if (p.maaiveld != null) cpt.elev = p.maaiveld;
      else keptElev.push(ids[i]);
    });
    aannames.push('Ligging van de sonderingen uit --posities (door de ingenieur bevestigd); lijn en posities worden in hetzelfde vlakke stelsel verondersteld.');
    if (keptElev.length) aannames.push(`Geen maaiveld in --posities voor ${keptElev.join(', ')}: het maaiveld van de snapshot is gebruikt.`);
  } else {
    const lacking = candidates.filter((i) => !(Number.isFinite(working.cpts[i].x) && Number.isFinite(working.cpts[i].y))).map((i) => ids[i]);
    if (lacking.length) {
      throw new Refusal('sonderingen zonder ligging: geef --posities (de terugval van 50 m tussen sonderingen wordt nooit gebruikt)', lacking.map((id) => `geen x/y: ${id}`), 'GEGEVEN_ONTBREEKT');
    }
    aannames.push(
      'Ligging uit de x/y van de snapshot. madep-cp kent het stelsel van x/y niet ("local or RD"); de lijn moet in hetzelfde vlakke stelsel gegeven zijn, dat wordt niet nagegaan.'
    );
  }

  // ── projection ──
  const chainage = new Map();
  const include = new Set();
  const projection = new Map();
  candidates.forEach((i) => {
    const cpt = working.cpts[i];
    const p = projectOnLine(lijn, { x: cpt.x, y: cpt.y });
    projection.set(i, p);
    if (Math.abs(p.dwars) > maxDwars) {
      uitgesloten.push({ id: cpt.id, reden: `dwarsafstand ${nl(Math.abs(p.dwars))} m groter dan --max-dwars ${nl(maxDwars)} m` });
      return;
    }
    chainage.set(i, p.afstand_langs);
    include.add(i);
  });

  const profiles = buildProfiles(working, { chainage, include });
  profiles.excluded.forEach((e) => uitgesloten.push({ id: e.id, reden: e.reden ?? e.reason }));

  const close = [];
  for (let k = 1; k < profiles.cpts.length; k++) {
    const a = profiles.cpts[k - 1];
    const b = profiles.cpts[k];
    if (Math.abs(chainage.get(b.cptIdx) - chainage.get(a.cptIdx)) < MIN_SPACING_ALONG_M) close.push(`${a.id} en ${b.id}`);
  }
  if (close.length) {
    throw new Refusal(`sonderingen op minder dan ${nl(MIN_SPACING_ALONG_M, 2)} m van elkaar langs de lijn`, close, 'TE_DICHT_LANGS_LIJN');
  }
  if (profiles.cpts.length < 2) {
    throw new Refusal('minstens twee bruikbare sonderingen nodig voor een doorsnede', uitgesloten.map((u) => `${u.id}: ${u.reden}`), 'TE_WEINIG_SONDERINGEN');
  }

  profiles.cpts.forEach((c) => {
    const p = projection.get(c.cptIdx);
    if (p.positie !== 'binnen') {
      waarschuwingen.push(
        `${c.id} ligt ${p.positie === 'voor_begin' ? 'vóór het begin' : 'voorbij het einde'} van de lijn: geprojecteerd op het eindpunt; ` +
          `de dwarsafstand ${nl(p.dwars)} m is de afstand tot dat eindpunt.`
      );
    }
  });

  // ── stratigraphy ──
  const settings = { ...DEFAULT_SETTINGS, ...(original.stratigraphy?.settings || {}) };
  const stored = storedInterpretation(original, working, profiles);
  let units;
  let manual = false;
  if (stored.use) {
    units = stored.units;
    manual = true;
    aannames.push(
      'Eenheden uit de handmatige stratigrafie van de snapshot (ingrepen van de ingenieur gerespecteerd)' +
        (stored.subset ? ', beperkt tot de gekozen sonderingen.' : '.')
    );
  } else {
    if (stored.manual) {
      waarschuwingen.push(
        `De handmatige stratigrafie van de snapshot is niet gebruikt: ${stored.reasons.join('; ')}. ` +
          'De correlatie is opnieuw gerekend; de ingrepen van de ingenieur zitten NIET in deze doorsnede.'
      );
    } else if (stored.automatic) {
      aannames.push('De automatische correlatie van de snapshot is langs deze lijn opnieuw gerekend (geen handmatige ingrepen).');
    }
    const { units: correlated } = correlateProfiles(profiles, { minMatch: settings.minMatch });
    let seq = 1;
    units = correlated.map((u) => ({ id: `u${seq++}`, name: null, members: u.members }));
  }
  aannames.push(
    `Correlatie (madep-cp): ordebewarende uitlijning tussen naburige sonderingen langs de lijn, minMatch ${nl(settings.minMatch, 2)}; ` +
      'eenheden geordend op diktegewogen gemiddeld peil.'
  );

  const lookup = new Map();
  profiles.cpts.forEach((c) => c.layers.forEach((l) => lookup.set(`${c.cptIdx}:${l.layerIdx}`, l)));
  const characteristic = settings.characteristic;
  const derivedUnits = units
    .map((u) => {
      const props = deriveUnitProperties(u.members, lookup, () => null, { characteristic });
      if (!props) return null;
      return { id: u.id, customName: u.name, ...props };
    })
    .filter(Boolean);
  derivedUnits.sort((a, b) => midTaw(b, lookup) - midTaw(a, lookup));
  derivedUnits.forEach((u, i) => {
    u.letter = unitLetter(i);
    u.name = u.customName || `${u.letter} — ${u.subtype || u.type}`;
  });
  storeWarnings(derivedUnits, profiles, lookup).forEach((w) => waarschuwingen.push(w));
  aannames.push(
    characteristic === 'min'
      ? "Parameters per eenheid: φ', c' en cu = kleinste waarde over de leden (ondergrens); γ en γsat = diktegewogen gemiddelde (madep-cp neemt voor γ altijd het gemiddelde)."
      : "Parameters per eenheid: diktegewogen gemiddelde over de leden (γ, γsat, φ', c', cu). Een gemiddelde van tabelwaarden is geen voorzichtige karakteristieke waarde."
  );

  // methods, with their land
  const order = profiles.cpts.map((c) => c.cptIdx);
  const posOf = new Map(order.map((cptIdx, k) => [cptIdx, k]));
  const methodsOf = (pick, label) => {
    const byId = new Map();
    order.forEach((i) => {
      const id = working.cpts[i][pick];
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(working.cpts[i].id);
    });
    return [...byId.keys()].sort().map((id) => ({ m: label(id), cpts: byId.get(id) }));
  };
  const cls = methodsOf('method', classificationMethod);
  const par = methodsOf('paramMethod', parameterMethod);
  [...cls.map((x) => ({ ...x, kind: 'classificatie' })), ...par.map((x) => ({ ...x, kind: 'parameters' }))].forEach(({ m, cpts, kind }) => {
    if (m.land === 'BE') {
      if (m.verificatie) {
        waarschuwingen.push(
          `${kind} ${methodLabel(m)} (${cpts.join(', ')}): ${m.bron}, ${m.editie}; de cel-per-celverificatie van de catalogus in madep-cp loopt nog.`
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
    waarschuwingen.push(`${kind} ${methodLabel(m)} (${cpts.join(', ')}): ${why}.`);
  });
  const notTable = { def: [], handmatig: [] };
  derivedUnits.forEach((u) =>
    u.members.forEach(({ cptIdx, layerIdx }) => {
      const cpt = working.cpts[cptIdx];
      const origin = tabel3Origin(cpt, cpt.layers[layerIdx]);
      if (origin === 'def' || origin === 'handmatig') notTable[origin].push(`${cpt.id} laag ${layerIdx + 1} (${cpt.layers[layerIdx].subtype || cpt.layers[layerIdx].type})`);
    })
  );
  if (notTable.def.length) {
    waarschuwingen.push(`Parameters niet uit Tabel 3 maar uit de DEF-terugval van madep-cp (herkomst onbekend): ${notTable.def.join(', ')}.`);
  }
  if (notTable.handmatig.length) {
    waarschuwingen.push(`Parameters door de ingenieur gewijzigd, geen tabelwaarde: ${notTable.handmatig.join(', ')}.`);
  }
  derivedUnits.forEach((u) => {
    const used = new Set(u.members.map((m) => working.cpts[m.cptIdx].method));
    if (used.size > 1) waarschuwingen.push(`Eenheid ${u.name}: leden uit verschillende classificatiemethoden (${[...used].sort().join(', ')}).`);
  });

  // ── geometry ──
  const polygons = buildSectionPolygons(profiles.cpts, derivedUnits, lookup);
  aannames.push(
    'Vlakken tussen de sonderingen zijn een tekening van een interpretatie, geen meting: grenzen lineair geïnterpoleerd, een eenheid die bij de buursondering ontbreekt wigt halverwege uit, geen extrapolatie voorbij de buitenste sonderingen.'
  );
  aannames.push(
    'Elke sondering is loodrecht op het dichtste punt van de lijn geplaatst; haar laagopbouw wordt op de lijn verondersteld (de dwarsafstand staat bij elke sondering).'
  );

  const xMin = profiles.cpts[0].dist;
  const xMax = profiles.cpts[profiles.cpts.length - 1].dist;
  let pieces;
  let terreinprofiel;
  if (terrein) {
    try {
      validateProfile(terrein);
    } catch (err) {
      throw new Refusal('ongeldig terreinprofiel', [String(err?.message || err)], 'TERREIN_ONGELDIG');
    }
    if (terrein[0][0] > xMin + 1e-9 || terrein[terrein.length - 1][0] < xMax - 1e-9) {
      throw new Refusal(
        `het terreinprofiel (${nl(terrein[0][0])}–${nl(terrein[terrein.length - 1][0])} m) dekt de doorsnede (${nl(xMin)}–${nl(xMax)} m) niet; er wordt niet geëxtrapoleerd`,
        [],
        'TERREIN_DEKT_NIET'
      );
    }
    profiles.cpts.forEach((c) => {
      const zt = profileAt(terrein, c.dist);
      if (Math.abs(zt - c.elev) > TERRAIN_WARNING_THRESHOLD_M) {
        waarschuwingen.push(
          `Terrein bij ${c.id} (${nl(zt)} m TAW) wijkt ${nl(Math.abs(zt - c.elev))} m af van haar maaiveld (${nl(c.elev)} m TAW); ` +
            `het maaiveld van de sondering wint op die plaats (meldingsdrempel ${nl(TERRAIN_WARNING_THRESHOLD_M, 2)} m, geen normwaarde).`
        );
      }
    });
    const T = effectiveTerrain(terrein, profiles.cpts);
    const lobes = polygons.map((poly) => ({ unitId: poly.unitId, lobe: lobeFromPolygon(poly.points), points: poly.points }));
    try {
      ({ pieces } = followTerrain(lobes, T, xMin, xMax));
    } catch (err) {
      throw new Refusal('terrein en model zijn niet te verzoenen', [String(err?.message || err)], 'TERREIN_ONDER_MODEL');
    }
    terreinprofiel = T;
    aannames.push(
      'Bovenrand van het model volgt het opgegeven terreinprofiel: tussen de sonderingen is de bovenste aanwezige eenheid tot het terrein doorgetrokken of erdoor afgesneden. Dat is een aanname, geen meting.'
    );
    aannames.push('Ter hoogte van elke sondering is het terrein vervangen door het maaiveld van die sondering (haar diepten zijn ertegen gemeten).');
  } else {
    pieces = polygons.map((poly) => ({ unitId: poly.unitId, kind: 'model', points: poly.points, lobe: null }));
    terreinprofiel = profiles.cpts.map((c) => [c.dist, c.elev]);
    aannames.push('Geen terreinprofiel opgegeven: het maaiveld tussen twee sonderingen is de rechte tussen hun maaiveldpeilen.');
  }

  // ── output ──
  const unitIndex = new Map(derivedUnits.map((u, i) => [u.id, i]));
  let dropped = 0;
  const vlakken = [];
  derivedUnits.forEach((u) => {
    const own = pieces.filter((p) => p.unitId === u.id);
    const ordered = [...own.filter((p) => p.kind === 'model'), ...own.filter((p) => p.kind === 'aanvulling')];
    ordered.forEach((p) => {
      const raw = p.points ? p.points.map((q) => [q.dist, q.taw]) : lobeToPolygon(p.lobe);
      const pts = [];
      raw.forEach(([x, z]) => {
        const q = [r3(x), r3(z)];
        const last = pts[pts.length - 1];
        if (!last || last[0] !== q[0] || last[1] !== q[1]) pts.push(q);
      });
      if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
      if (pts.length < 3) {
        dropped += 1;
        return;
      }
      vlakken.push({ eenheid_id: unitOutId(u.id), punten: pts });
    });
  });
  if (dropped) waarschuwingen.push(`${dropped} vlak(ken) kleiner dan de afronding op 1 mm weggelaten.`);

  const eenheden = derivedUnits.map((u) => ({
    id: unitOutId(u.id),
    naam: u.name,
    type: u.type,
    subtype: u.subtype,
    volgorde: unitIndex.get(u.id),
    leden: [...u.members]
      .sort((a, b) => posOf.get(a.cptIdx) - posOf.get(b.cptIdx) || a.layerIdx - b.layerIdx)
      .map(({ cptIdx, layerIdx }) => {
        const layer = working.cpts[cptIdx].layers[layerIdx];
        return { cpt_id: working.cpts[cptIdx].id, van_m: r3(layer.top), tot_m: r3(layer.bot) };
      }),
    parameters: {
      gamma: r3(u.characteristic.g),
      gamma_sat: r3(u.characteristic.gs),
      phi: r3(u.characteristic.phi),
      c: r3(u.characteristic.c),
      cu: r3(u.characteristic.cu),
      afleiding: u.characteristic.mode === 'min' ? 'ondergrens' : 'gewogen_gemiddelde'
    },
    handmatig: manual
  }));

  const sonderingen = profiles.cpts.map((c) => {
    const cpt = working.cpts[c.cptIdx];
    const p = projection.get(c.cptIdx);
    const end = cpt.data.length ? cpt.data[cpt.data.length - 1].z : cpt.layers[cpt.layers.length - 1].bot;
    return {
      id: c.id,
      afstand_langs_m: r3(p.afstand_langs),
      dwarsafstand_m: r3(p.dwars),
      maaiveld_mTAW: r3(cpt.elev),
      einddiepte_m: r3(end)
    };
  });

  uitgesloten.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

  return {
    tool: { naam: tool.naam, versie: tool.versie, commit: tool.commit },
    snapshot_sha256: sha256Hex(snapshotBytes),
    lijn: lijn.map(([x, y]) => [r3(x), r3(y)]),
    lengte_m: r3(lineLength(lijn)),
    max_dwars_m: r3(maxDwars),
    sonderingen,
    uitgesloten,
    eenheden,
    vlakken,
    terreinprofiel: terreinprofiel.map(([x, z]) => [r3(x), r3(z)]),
    methoden: {
      classificatie: cls.map((x) => x.m),
      parameters: par.map((x) => x.m)
    },
    aannames,
    waarschuwingen
  };
}
