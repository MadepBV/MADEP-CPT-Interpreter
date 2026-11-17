// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/json.js — deterministic JSON for the files the headless CLI writes for other
// systems (civiel contract §6): keys sorted at every level, one-space indentation, LF,
// trailing newline. Numbers are written by JavaScript (`10`, not `10.0`), so the bytes are
// stable for the same input but are not the Python canonical form; civiel only hashes the
// file bytes of tool output (contract §6, "Enkel de Python-kern berekent inhoudshashes").

import { createHash } from 'node:crypto';

/** Round to 3 decimals the way the stratigraphy engine does (`+v.toFixed(3)`); -0 → 0. */
export function r3(v) {
  if (v == null) return v;
  const n = +(+v).toFixed(3);
  return Object.is(n, -0) ? 0 : n;
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = sortDeep(value[k]);
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(`niet-eindig getal in de uitvoer (${value}); contract §6 verbiedt NaN/Infinity`);
  }
  return value;
}

/** Sorted keys, indent 1, LF, trailing newline. Throws on NaN / ±Infinity. */
export function canonicalJson(value) {
  return JSON.stringify(sortDeep(value), null, 1) + '\n';
}

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
