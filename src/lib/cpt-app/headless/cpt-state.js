// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/cpt-state.js — the fresh per-CPT state of the app, without the controller.
//
// The reference is `newCptState(id)` in legacy-controller.js, which cannot be imported under
// Node without loading the whole controller (DOM, Chart.js, workers). What *can* be imported is
// imported: the assumed Rf (classification-core.js) and the Stage 6 state schema
// (stage6/state.js `defaults` over the same registry the controller builds, with the retaining
// app's state module). The scalar literals below are the controller's literals; their equality
// with the controller is not assumed but proven by scripts/verify_headless.mjs, which loads the
// real controller through the golden harness and compares `newCptState()` key by key, and by
// the import / classification / layers goldens.

import { DEFAULT_ASSUMED_RF } from '../classification-core.js';
import { createStage6Registry } from '../stage6/registry.js';
import { defaults as stage6StateDefaults } from '../stage6/state.js';
import { defaults as retwallDefaults, ensure as retwallEnsure } from '../retaining/wall-state.js';

/* The registry needs the retaining app only for its state slice (defaults / ensure) and card
   meta; the meta text is not part of the state, so a minimal stand-in is enough here. */
const registry = createStage6Registry({
  retaining: { cardMeta: { id: 'retwall', title: 'Retaining walls', desc: '' }, defaults: retwallDefaults, ensure: retwallEnsure },
  bishopEnabled: () => true
});

export function stage6Defaults() {
  return stage6StateDefaults(registry);
}

/** Same shape, same values, same key order as the controller's newCptState(id). */
export function newCptState(id) {
  return {
    id: id || 'CPT',
    x: null,
    y: null,
    data: [],
    wt: 1.7,
    wtFromFile: false,
    wtSource: null,
    elev: null,
    elevFromFile: false,
    elevSource: null,
    minThk: 0.5,
    smartMerge: true,
    smartMergeSensitivity: 1.1,
    assumedRf: DEFAULT_ASSUMED_RF,
    method: 'robertson2016',
    alphaMethod: 'B',
    stiffMethod: 'B',
    khKvMethod: 'A',
    paramMethod: 'sb260',
    stage6: stage6Defaults(),
    stage6Cache: {},
    classified: [],
    layers: [],
    charts: {},
    chartsReady: false,
    meta: {},
    tuning: null,
    useSB260params: false
  };
}
