// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// headless/soilin-html.js — the SCIA SOILIN report of src/routes/report/soilin/+page.svelte as
// one self-contained HTML file (`madep-cp stratigrafie`): same sections, same tables, same
// texts, same print layout; the app's CSS tokens written out, logo and fonts inlined, no
// toolbar. Input is the SOILIN payload of stratigraphy/soilin-report.js, unchanged.
//
// Deterministic: the same payload gives the same bytes (no clock, no locale; the date is the
// payload's `generatedAt` written as dd-mm-jjjj uu:mm UTC).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from './version.js';

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** +page.svelte fmt(): fixed decimals, '—' for missing. */
function fmt(value, digits = 2) {
  const num = Number(value);
  if (value == null || !Number.isFinite(num)) return '—';
  return num.toFixed(digits);
}

function fmtDateTime(value) {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!m) return esc(value);
  return `${m[3]}-${m[2]}-${m[1]}${m[4] ? ` ${m[4]}:${m[5]} UTC` : ''}`;
}

const boreholeDepth = (b) => b.rows.reduce((sum, row) => sum + (row.thickness || 0), 0);

function asset(rel) {
  return readFileSync(resolve(REPO_ROOT, rel));
}

function fontFace(family, file, weight) {
  const b64 = asset(`static/fonts/${file}`).toString('base64');
  return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format('woff2')}`;
}

/* The tokens the page reads from src/lib/styles/tokens.css, written out. */
const TOKENS = `
:root{--color-bg:#F7F4EF;--font-heading:'DM Sans',system-ui,sans-serif;--font-body:'Manrope',system-ui,sans-serif;
--font-mono:'JetBrains Mono',ui-monospace,'SF Mono',Menlo,monospace}
html,body{font-family:var(--font-body);color:#18181a}
h1,h2,h3{font-family:var(--font-heading)}`;

/* +page.svelte <style>, the :global() wrappers removed. */
const STYLE = `
body{margin:0;background:var(--color-bg)}
.report-shell{--rpt-ink:#18181a;--rpt-ink-2:#4a4a52;--rpt-ink-3:#65656d;--rpt-paper:#ffffff;--rpt-paper-2:#fbf9f5;
--rpt-hairline:rgba(24,24,26,0.12);--rpt-hairline-soft:rgba(24,24,26,0.07);--rpt-rule:#18181a;--rpt-accent:#3d6b6a;
--rpt-accent-text:#2e5150;max-width:1240px;margin:0 auto;padding:24px 16px 64px}
.report-sheet{width:100%;max-width:1140px;margin:0 auto;border-collapse:collapse;table-layout:fixed;background:var(--rpt-paper);
border:1px solid var(--rpt-hairline);box-shadow:0 1px 2px rgba(18,18,20,0.04),0 18px 48px rgba(18,18,20,0.12)}
.report-sheet>tbody>tr>td{padding:clamp(28px,4vw,56px) clamp(22px,4.5vw,60px);vertical-align:top}
.report-running-head,.report-running-foot{display:none}
.report{display:block;color:var(--rpt-ink);font-size:13px;line-height:1.5}
.report-cover{padding:0 0 26px}
.report-masthead{display:flex;justify-content:space-between;align-items:flex-start;gap:32px}
.report-masthead__brand{display:flex;flex-direction:column;gap:8px}
.report-masthead__logo{height:52px;width:auto;display:block}
.report-masthead__tagline{font-family:var(--font-mono);font-size:0.62rem;font-weight:500;letter-spacing:0.14em;text-transform:uppercase;color:var(--rpt-ink-3)}
.report-masthead__meta{display:grid;grid-template-columns:repeat(2,minmax(0,auto));gap:4px 26px;margin:0;font-family:var(--font-mono);font-size:0.68rem}
.report-masthead__meta div{display:flex;gap:8px}
.report-masthead__meta dt{color:var(--rpt-ink-3);text-transform:uppercase;letter-spacing:0.08em;font-size:0.6rem;align-self:center}
.report-masthead__meta dd{margin:0;font-weight:600}
.report-masthead__rule{height:2px;background:var(--rpt-accent);margin:16px 0 22px}
.report-cover__kicker{margin:0 0 6px;font-family:var(--font-mono);font-size:0.66rem;letter-spacing:0.16em;text-transform:uppercase;color:var(--rpt-accent-text)}
.report-cover__title{margin:0 0 10px;font-size:30px;line-height:1.15;letter-spacing:-0.01em}
.report-cover__lede{margin:0;max-width:640px;color:var(--rpt-ink-2)}
.report-section{padding:26px 0 0}
.report-section__head{border-bottom:1px solid var(--rpt-hairline);padding-bottom:8px;margin-bottom:14px}
.report-section__head h2{margin:0 0 2px;font-size:16px;letter-spacing:-0.005em}
.report-section__head p{margin:0;color:var(--rpt-ink-3);font-size:12px}
.soilin-table{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
.soilin-table th{text-align:left;font-family:var(--font-mono);font-size:0.62rem;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:var(--rpt-ink-3);border-bottom:1px solid var(--rpt-hairline);padding:6px 8px}
.soilin-table td{padding:6px 8px;border-bottom:1px solid var(--rpt-hairline-soft)}
.soilin-table th.num,.soilin-table td.num{text-align:right}
.soilin-table__unit{white-space:nowrap}
.soilin-table__subtype{color:var(--rpt-ink-2);margin-left:6px}
.soilin-table__thickness{font-weight:700}
.soilin-chip{display:inline-block;width:11px;height:11px;border-radius:3px;border:1px solid rgba(24,24,26,0.25);margin-right:7px;vertical-align:-1px}
.soilin-row--absent td{color:var(--rpt-ink-3)}
.soilin-row--absent .soilin-table__thickness{color:var(--rpt-ink)}
.soilin-row--total td{border-bottom:none;border-top:1px solid var(--rpt-hairline);font-family:var(--font-mono);font-size:0.66rem;text-transform:uppercase;letter-spacing:0.06em;color:var(--rpt-ink-2)}
.soilin-footnote{margin:10px 0 0;font-size:11px;color:var(--rpt-ink-3);max-width:680px}
.soilin-boreholes{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:18px}
.soilin-borehole{border:1px solid var(--rpt-hairline);border-radius:6px;padding:12px 14px 8px;background:var(--rpt-paper-2);break-inside:avoid}
.soilin-borehole__head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:8px}
.soilin-borehole__head h3{margin:0;font-size:14px}
.soilin-borehole__head span{font-family:var(--font-mono);font-size:0.64rem;color:var(--rpt-ink-3)}
@media (max-width:520px){.soilin-boreholes{grid-template-columns:minmax(0,1fr)}.report-masthead{flex-direction:column}}
@page{size:A4;margin:14mm 12mm}
@media print{
html,body{background:#fff;color:#111;font-size:8pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.report-shell{max-width:none;padding:0}
.report-sheet{max-width:none;border:none;box-shadow:none;background:#fff}
.report-sheet>tbody>tr>td{padding:0}
.report-running-head{display:table-header-group}
.report-running-foot{display:table-footer-group}
.report-running-head td{padding:0 0 4mm}
.report-running-foot td{padding:3mm 0 0}
.report-running-head__inner,.report-running-foot__inner{display:flex;justify-content:space-between;gap:8mm;font-family:var(--font-mono);font-size:6pt;letter-spacing:0.1em;text-transform:uppercase;color:#666}
.report-running-head__inner{border-bottom:0.5pt solid #999;padding-bottom:1.6mm}
.report-running-foot__inner{border-top:0.5pt solid #999;padding-top:1.6mm}
.report{font-size:8pt}
.report-cover__title{font-size:20pt}
.soilin-boreholes{grid-template-columns:repeat(2,minmax(0,1fr))}
.soilin-borehole{background:#fff}
.soilin-table{font-size:7.5pt}
.soilin-borehole{padding:8px 8px 6px}
.soilin-borehole .soilin-table th,.soilin-borehole .soilin-table td{padding:4px 3px}
.soilin-borehole .soilin-table__unit{white-space:normal}
.soilin-borehole .soilin-chip{margin-right:4px}
}`;

/* The unit's own name (not madep-cp's "<letter> — <soil>"): listed next to the SCIA layer name. */
const ownName = (unit) => !!unit.name && unit.name !== unit.letter && !unit.name.startsWith(`${unit.letter} — `);

function unitRows(payload) {
  return payload.units
    .map(
      (unit) => `<tr>
<td class="soilin-table__unit"><span class="soilin-chip" style="background:${esc(unit.color)}"></span><strong>${esc(unit.letter)}</strong></td>
<td>${esc(unit.subtype)}${ownName(unit) ? `<span class="soilin-table__subtype">${esc(unit.name)}</span>` : ''}</td>
<td class="num">${fmt(unit.EdefMPa, 2)}</td>
<td class="num">${fmt(unit.nu, 2)}</td>
<td class="num">${fmt(unit.gammaDry, 1)}</td>
<td class="num">${fmt(unit.gammaSat, 1)}</td>
<td class="num">${fmt(unit.m, 2)}</td>
<td>${esc(unit.mRule)}</td>
</tr>`
    )
    .join('\n');
}

function borehole(payload, b) {
  const rows = b.rows
    .map((row) => {
      const unit = payload.units[row.unit];
      return `<tr${row.absent ? ' class="soilin-row--absent"' : ''}>
<td class="soilin-table__unit"><span class="soilin-chip" style="background:${esc(unit.color)}"></span><strong>${esc(unit.letter)}</strong><span class="soilin-table__subtype">${esc(unit.subtype)}</span></td>
<td class="num soilin-table__thickness">${fmt(row.thickness, 2)}${row.extended ? ' *' : ''}</td>
<td class="num">${fmt(unit.EdefMPa, 2)}</td>
<td class="num">${fmt(unit.nu, 2)}</td>
<td class="num">${fmt(unit.gammaDry, 1)}</td>
<td class="num">${fmt(unit.gammaSat, 1)}</td>
<td class="num">${fmt(unit.m, 2)}</td>
</tr>`;
    })
    .join('\n');
  return `<div class="soilin-borehole">
<div class="soilin-borehole__head"><h3>${esc(b.id)}</h3><span>maaiveld ${fmt(b.elev, 2)} m TAW${b.dist != null ? ` · meetlijn ${fmt(b.dist, 1)} m` : ''}</span></div>
<table class="soilin-table">
<thead><tr><th class="soilin-table__unit">Laag</th><th class="num">Dikte [m]</th><th class="num">E_def [MN/m²]</th><th class="num">ν [-]</th><th class="num">γ_dry [kN/m³]</th><th class="num">γ_sat [kN/m³]</th><th class="num">m [-]</th></tr></thead>
<tbody>
${rows}
<tr class="soilin-row--total"><td>Totale dikte</td><td class="num soilin-table__thickness">${fmt(boreholeDepth(b), 2)}</td><td colspan="5"></td></tr>
</tbody>
</table>
${notes(payload, b)}</div>`;
}

function notes(payload, b) {
  const out = [];
  if (b.extension) {
    const e = b.extension;
    out.push(`* Eenheid ${esc(payload.units[e.unit].letter)} doorgetrokken onder de sondering, van ${fmt(e.fromDepth, 2)} m tot ${fmt(e.toDepth, 2)} m onder maaiveld: ${esc(e.reason)}.`);
  }
  if (b.deformationZone) {
    out.push(`Vervormingszone tot ${fmt(b.deformationZone.toDepth, 2)} m onder maaiveld: ${esc(b.deformationZone.reason)}.`);
  }
  return out.map((t) => `<p class="soilin-footnote">${t}</p>
`).join('');
}

/**
 * @param {object} payload  buildSoilinReportPayload(...) (isSoilinPayload)
 * @returns {string} a complete HTML document (UTF-8, LF)
 */
export function renderSoilinHtml(payload) {
  const logo = `data:image/svg+xml;base64,${asset('static/MADEP_logo.svg').toString('base64')}`;
  const fonts = [
    fontFace('Manrope', 'Manrope-latin.woff2', '200 800'),
    fontFace('DM Sans', 'DMSans-latin.woff2', '100 1000'),
    fontFace('JetBrains Mono', 'JetBrainsMono-0.woff2', '100 800')
  ].join('\n');
  const date = fmtDateTime(payload.generatedAt);
  const name = esc(payload.project.name);
  const characteristic = payload.characteristic === 'min' ? 'ondergrens (kleinste waarde)' : 'dikte-gewogen gemiddelde';
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SOILIN invoerparameters — MADEP</title>
<style>
${fonts}
${TOKENS}
${STYLE}
</style>
</head>
<body>
<div class="report-shell">
<table class="report-sheet">
<thead class="report-running-head"><tr><td><div class="report-running-head__inner"><span>${name}</span><span>SOILIN invoerparameters</span></div></td></tr></thead>
<tfoot class="report-running-foot"><tr><td><div class="report-running-foot__inner"><span>MADEP BV · Nederholbeekstraat 68, 9680 Maarkedal · BTW BE0779808833</span><span>${date}</span></div></td></tr></tfoot>
<tbody><tr><td>
<article class="report">
<section class="report-cover">
<header class="report-masthead">
<div class="report-masthead__brand"><img class="report-masthead__logo" src="${logo}" alt="MADEP"><div class="report-masthead__tagline">Geotechnical engineering</div></div>
<dl class="report-masthead__meta">
<div><dt>Project</dt><dd>${name}</dd></div>
<div><dt>Datum</dt><dd>${date}</dd></div>
<div><dt>Eenheden</dt><dd>${payload.units.length}</dd></div>
<div><dt>Boringen</dt><dd>${payload.boreholes.length}</dd></div>
</dl>
</header>
<div class="report-masthead__rule"></div>
<p class="report-cover__kicker">SCIA Engineer · Soilin subsoil input</p>
<h1 class="report-cover__title">SOILIN invoerparameters</h1>
<p class="report-cover__lede">Grondeenheden afgeleid uit de multi-CPT stratigrafie. Elke boring vermeldt <strong>alle</strong> eenheden in vaste stratigrafische volgorde; waar een eenheid lokaal ontbreekt (uitwiggend / lens) staat ze met een nominale dikte van 0,01&nbsp;m — SOILIN vereist dezelfde laagvolgorde in elke boring en accepteert geen dikte 0.</p>
</section>
<section class="report-section">
<div class="report-section__head">
<h2>Grondeenheden — parameterlegenda</h2>
<p>E_def per eenheid: ${characteristic} over de deelnemende CPT-lagen; ν en volumegewichten: dikte-gewogen gemiddelde. Eenheid = laagnaam in SCIA.</p>
</div>
<table class="soilin-table">
<thead><tr><th class="soilin-table__unit">Eenheid</th><th>Grondsoort</th><th class="num">E_def [MN/m²]</th><th class="num">ν [-]</th><th class="num">γ_dry [kN/m³]</th><th class="num">γ_sat [kN/m³]</th><th class="num">m [-]</th><th>Grondslag m</th></tr></thead>
<tbody>
${unitRows(payload)}
</tbody>
</table>
<p class="soilin-footnote">E_def = β·E_oed,i met β = 1 − 2ν²/(1 − ν) [CZ] (ČSN 73 1001-conventie, zie Stage 4). m = coëfficiënt van de structurele sterkte volgens de tabel van ČSN 73 1001 [CZ] (diepte van de vervormingszone): fijne grond 0,1 bij E_def &lt; 4 MPa zonder aangetoonde overconsolidatie, anders 0,2; zand en grind zonder fijne fractie 0,2 onder en 0,3 boven het grondwater; met fijne fractie 0,3; rots en löss enkel door de ingenieur. De spanningsexponent van Hardening Soil (Stage 4) dient enkel voor de PLAXIS-export.</p>
</section>
<section class="report-section">
<div class="report-section__head">
<h2>Boorprofielen — over te nemen in SCIA Engineer</h2>
<p>Eén boring per CPT. Rijen met dikte 0,01 m ook invoeren: de volgorde telt.</p>
</div>
<div class="soilin-boreholes">
${payload.boreholes.map((b) => borehole(payload, b)).join('\n')}
</div>
</section>
</article>
</td></tr></tbody>
</table>
</div>
</body>
</html>
`;
}
