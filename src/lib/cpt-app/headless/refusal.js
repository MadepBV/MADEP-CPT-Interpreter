// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/refusal.js — a refusal is an answer, not a crash: the CLI prints the reasons and
// exits with 1 (civiel adapter convention: 0 = done, 1 = refused, 2 = wrong usage).

export class Refusal extends Error {
  /**
   * @param {string} message  one-line summary
   * @param {string[]} [reasons]  one line per reason
   * @param {string} [code]  fixed key (contract operatieprotocol §4 style)
   */
  constructor(message, reasons = [], code = 'GEWEIGERD') {
    super(message);
    this.name = 'Refusal';
    this.reasons = reasons;
    this.code = code;
  }
}

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/** Dutch number for messages: decimal comma, fixed decimals. */
export function nl(v, digits = 3) {
  if (v == null || !Number.isFinite(+v)) return '—';
  return (+v).toFixed(digits).replace('.', ',');
}
