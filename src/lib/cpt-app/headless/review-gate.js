// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/review-gate.js — what the import-review dialog decides for a human, decided as a
// refusal for the CLI.
//
// In the app every file passes the review dialog (import-review/modal.js) before its rows enter
// the project; the engineer sees the recognised columns, their units and the first values, and
// can remap a column. Headless there is nobody to look, so a file is accepted only when nothing
// in that dialog would need a human judgement. Everything else is refused with the reason —
// never guessed. A file that is refused here can still be opened in the app.
//
// Refused (each rule names what the dialog would have shown):
//   all formats  the parser's own refusal; no reading left
//   GEF          no depth (#1/#11) or qc (#2) column; depth unit not `m`; qc / fs unit not an
//                explicit MPa / kPa / Pa (madep-cp would fall back on a magnitude guess,
//                import-review/tabular.js cptValueToMPa); Rf unit not `%`; a u2 column (#6) whose
//                unit is not MPa (the parser takes u2 as written and classification adds it to qc
//                in MPa: classification-core.js, qt = qc + (1 − a)·u2); a #COLUMNVOID value that the
//                parser would keep as a reading (the parser ignores #COLUMNVOID, gef.js header note)
//   CSV / Excel  a channel recognised in more than one column, or two channels in the same column;
//                depth header without `m`; qc / fs header without an explicit MPa / kPa / Pa; Rf
//                header without `%`; CSV rows whose cell count differs from the header (the
//                separator detection is then unreliable — tests/golden/README.md "Known app
//                behaviour", layered-comma.csv)

import {
  normalizeHeaderLabel,
  isDepthHeader,
  isQcHeader,
  isFsHeader,
  isRfHeader,
  cptValueToMPa
} from '../import-review/tabular.js';

/** The unit cptValueToMPa would read from a unit string or a header label; null = it would guess. */
export function declaredPressureUnit(label) {
  const u = String(label || '').toLowerCase();
  if (u.includes('mpa')) return 'MPa';
  if (u.includes('kpa')) return 'kPa';
  if (u === 'pa' || u.endsWith(' pa') || u.startsWith('pa ') || /\bpa\b/.test(u)) return 'Pa';
  return null;
}

function gefVoids(text) {
  const voids = new Map(); // 0-based column index → void value
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const l = raw.trim();
    if (l.toUpperCase().startsWith('#EOH')) break;
    if (!/^#COLUMNVOID\s*=/i.test(l)) continue;
    const f = l.slice(l.indexOf('=') + 1).split(',').map((s) => s.trim());
    const ci = parseInt(f[0], 10) - 1;
    const v = Number(f[1]);
    if (Number.isInteger(ci) && ci >= 0 && f[1] !== '' && Number.isFinite(v)) voids.set(ci, v);
  }
  return voids;
}

function gefReasons(parsed, text) {
  const reasons = [];
  const { colMap, unitMap } = parsed.columns;
  const unit = (qid) => String(unitMap[qid] ?? '').trim();
  const has = (qid) => colMap[qid] != null;

  if (!has(11) && !has(1)) reasons.push('geen dieptekolom (GEF-grootheid 1 of 11)');
  if (!has(2)) reasons.push('geen qc-kolom (GEF-grootheid 2)');
  for (const qid of [11, 1]) {
    if (has(qid) && unit(qid).toLowerCase() !== 'm') {
      reasons.push(`eenheid van de diepte (GEF #${qid}) is "${unit(qid)}", niet "m"`);
    }
  }
  for (const [qid, name] of [
    [2, 'qc'],
    [3, 'fs']
  ]) {
    if (has(qid) && !declaredPressureUnit(unit(qid))) {
      reasons.push(`eenheid van ${name} (GEF #${qid}) "${unit(qid)}" niet herkend; madep-cp zou de eenheid uit de grootte van de waarden raden`);
    }
  }
  if (has(4) && unit(4) !== '%') reasons.push(`eenheid van Rf (GEF #4) is "${unit(4)}", niet "%"`);
  if (has(6) && declaredPressureUnit(unit(6)) !== 'MPa') {
    reasons.push(
      `eenheid van u2 (GEF #6) is "${unit(6)}"; madep-cp neemt u2 onomgerekend over en telt het in MPa bij qc op (qt = qc + (1 − a)·u2)`
    );
  }

  // #COLUMNVOID values the parser would keep as readings.
  const voids = gefVoids(text);
  const rows = parsed.rows;
  const voidOf = (qid) => (has(qid) && voids.has(colMap[qid]) ? voids.get(colMap[qid]) : null);
  const kept = [];
  for (const qid of [11, 1]) {
    const v = voidOf(qid);
    if (v != null && v >= 0 && rows.some((r) => r.z === +v.toFixed(4))) kept.push(`diepte (#${qid})`);
  }
  {
    const v = voidOf(2);
    const cv = v == null ? null : cptValueToMPa(v, unit(2).toLowerCase(), 'qc');
    if (cv != null && cv >= 0.02 && rows.some((r) => r.qc === +cv.toFixed(4))) kept.push('qc (#2)');
  }
  {
    const v = voidOf(3);
    const cv = v == null ? null : cptValueToMPa(v, unit(3).toLowerCase(), 'fs');
    if (cv != null && rows.some((r) => r.fs === +cv.toFixed(6))) kept.push('fs (#3)');
  }
  {
    const v = voidOf(4);
    if (v != null && v >= 0 && v < 50 && rows.some((r) => r.rf === +Math.min(v, 20).toFixed(3))) kept.push('Rf (#4)');
  }
  {
    const v = voidOf(6);
    if (v != null && rows.some((r) => r.u2 === v)) kept.push('u2 (#6)');
  }
  if (kept.length) {
    reasons.push(`#COLUMNVOID-waarde als meting overgenomen in ${kept.join(', ')} (de GEF-parser negeert #COLUMNVOID)`);
  }
  return reasons;
}

function gridReasons(parsed) {
  const reasons = [];
  const { grid, headerIdx, cols } = parsed.review;
  const header = grid[headerIdx] || [];
  const labels = header.map(normalizeHeaderLabel);
  const channels = [
    ['z', 'diepte', isDepthHeader],
    ['qc', 'qc', isQcHeader],
    ['fs', 'fs', isFsHeader],
    ['rf', 'Rf', isRfHeader]
  ];
  for (const [, name, pred] of channels) {
    const hits = labels.map((l, i) => (pred(l) ? i + 1 : 0)).filter(Boolean);
    if (hits.length > 1) reasons.push(`${name} herkend in meer dan één kolom (kolommen ${hits.join(', ')})`);
  }
  const mapped = channels.map(([k]) => cols[k]).filter((i) => i >= 0);
  if (new Set(mapped).size !== mapped.length) {
    reasons.push('meerdere grootheden in dezelfde kolom herkend (scheidingsteken of kop onzeker)');
  }
  const label = (i) => String(header[i] ?? '');
  if (cols.z >= 0 && !/\bm\b/.test(normalizeHeaderLabel(label(cols.z)))) {
    reasons.push(`dieptekolom "${label(cols.z)}" vermeldt geen eenheid m`);
  }
  if (cols.qc >= 0 && !declaredPressureUnit(label(cols.qc))) {
    reasons.push(`qc-kolom "${label(cols.qc)}" vermeldt geen eenheid (MPa/kPa/Pa); madep-cp zou de eenheid uit de grootte raden`);
  }
  if (cols.fs >= 0 && !declaredPressureUnit(label(cols.fs))) {
    reasons.push(`fs-kolom "${label(cols.fs)}" vermeldt geen eenheid (MPa/kPa/Pa); madep-cp zou de eenheid uit de grootte raden`);
  }
  if (cols.rf >= 0 && !label(cols.rf).includes('%')) {
    reasons.push(`Rf-kolom "${label(cols.rf)}" vermeldt geen eenheid %`);
  }
  if (parsed.format === 'CSV') {
    const widths = new Set(grid.slice(headerIdx + 1).map((r) => r.length));
    if (widths.size > 1 || (widths.size === 1 && !widths.has(header.length))) {
      reasons.push(
        `aantal kolommen per regel wisselt (kop ${header.length}, gegevens ${[...widths].sort((a, b) => a - b).join('/')}); scheidingsteken "${parsed.delimiter}" onzeker`
      );
    }
  }
  return reasons;
}

/**
 * @param {object} parsed  result of parseGEF / parseCsvCpt / parseExcelCpt
 * @param {string|null} text  raw text (GEF; null for Excel)
 * @returns {string[]} reasons to refuse; empty = the file needs no human review
 */
export function reviewGate(parsed, text) {
  if (!parsed?.ok) return [parsed?.error || 'bestand kon niet gelezen worden'];
  const reasons = parsed.format === 'GEF' ? gefReasons(parsed, text) : gridReasons(parsed);
  if (!parsed.rows.length) reasons.push('geen geldige metingen (diepte en qc)');
  return reasons;
}
