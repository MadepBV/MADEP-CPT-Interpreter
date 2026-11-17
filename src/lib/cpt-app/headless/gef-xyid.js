// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/gef-xyid.js — reads `#XYID` (position) and the code of `#ZID` (height system) from
// the raw GEF text. The GEF parser (load/parsers/gef.js) is left untouched: it ignores #XYID
// (x, y stay null) and takes the #ZID value as m TAW whatever its code, and the goldens lock
// that behaviour. This module only *reports*; it never feeds a coordinate into the project.
//
// Header form (GEF): `#XYID= <code>, <X>, <Y>[, <dX>, <dY>]` and `#ZID= <code>, <Z>[, <dZ>]`.
//
// Meaning of the codes — the only codes treated as certain are the two the Flemish DOV states
// for Belgian files:
//   "Toelichting DOV-GEF formaat", Databank Ondergrond Vlaanderen,
//   https://confluence.omgeving.vlaanderen.be/confluence/x/5PQlC (consulted 2026-11-17):
//     #XYID  "X en Y coördinaten (in LB 72)"   — "GEF-standaard (32000 voor LB 72)"
//     #ZID   "Aanvangspeil (in mTAW)"          — "GEF-standaard (32001 voor mTAW)"
// Every other code (31000 = Dutch RD / NAP in Dutch practice, 00000 = local grid, …) yields
// `onbekend`: such coordinates are shown, never adopted. The official GEF-CPT report
// specification (CUR/Deltares) was not available to verify the full code table; that is why
// only the two DOV-documented codes count as certain.

export const GEF_XYID_LAMBERT72 = '32000';
export const GEF_ZID_TAW = '32001';

const SOURCE = 'DOV, "Toelichting DOV-GEF formaat" (32000 = Lambert 72, 32001 = m TAW)';

function headerLines(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    if (l.toUpperCase().startsWith('#EOH')) break;
    out.push(l);
  }
  return out;
}

function headerFields(lines, keyword) {
  const re = new RegExp(`^#${keyword}\\s*=`, 'i');
  const line = lines.find((l) => re.test(l));
  if (!line) return null;
  return line
    .slice(line.indexOf('=') + 1)
    .split(',')
    .map((s) => s.trim());
}

function num(s) {
  if (s == null || s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {string} text  raw GEF file text
 * @returns {null | {code: string, x: number|null, y: number|null, dx: number|null, dy: number|null,
 *                   stelsel: 'lambert72'|'onbekend', bron: string}}
 */
export function readGefXyid(text) {
  const f = headerFields(headerLines(text), 'XYID');
  if (!f) return null;
  const code = f[0] || '';
  return {
    code,
    x: num(f[1]),
    y: num(f[2]),
    dx: num(f[3]),
    dy: num(f[4]),
    stelsel: code === GEF_XYID_LAMBERT72 ? 'lambert72' : 'onbekend',
    bron: SOURCE
  };
}

/**
 * @param {string} text  raw GEF file text
 * @returns {null | {code: string, z: number|null, dz: number|null, hoogtestelsel: 'TAW'|'onbekend', bron: string}}
 */
export function readGefZid(text) {
  const f = headerFields(headerLines(text), 'ZID');
  if (!f) return null;
  const code = f[0] || '';
  return {
    code,
    z: num(f[1]),
    dz: num(f[2]),
    hoogtestelsel: code === GEF_ZID_TAW ? 'TAW' : 'onbekend',
    bron: SOURCE
  };
}
