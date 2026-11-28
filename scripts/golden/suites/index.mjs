// SPDX-License-Identifier: AGPL-3.0-or-later
// Registry of Node-tier suites in execution order. Each suite module exports
// { name, tolerance, description, cases(ctx) } where cases is an async generator of
// { id, value, kind? } (kind: 'json' default | 'txt' | 'csv' | 'svg').
export * as import_ from './import.mjs';
export * as classification from './classification.mjs';
export * as layers from './layers.mjs';
export * as model from './model.mjs';
export * as tuning from './tuning.mjs';
export * as exports_ from './exports.mjs';
export * as stage6Shared from './stage6-shared.mjs';
export * as stage6Bearing from './stage6-bearing.mjs';
export * as stage6Pile from './stage6-pile.mjs';
export * as stage6Settlement from './stage6-settlement.mjs';
export * as stage6Dewatering from './stage6-dewatering.mjs';
export * as stage6Beam from './stage6-beam.mjs';
export * as report from './report.mjs';
export * as retaining from './retaining.mjs';
export * as projectIo from './project-io.mjs';
export * as stratigraphy from './stratigraphy.mjs';
export * as stratigrafieCli from './stratigrafie-cli.mjs';
export * as headlessGef from './headless-gef.mjs';
export * as reportSvg from './report-svg.mjs';
export * as chartConfigs from './chart-configs.mjs';
export * as bishop from './bishop.mjs';
export * as seepage from './seepage.mjs';
export * as deformation from './deformation.mjs';
