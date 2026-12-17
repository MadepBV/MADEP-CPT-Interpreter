// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// model-params/panel.js — the Stage 4 parameter cards (`#ma`): one card per layer with the
// Mohr-Coulomb (Tabel 13), Soilin, Hardening Soil and hydraulic-conductivity columns, the inline
// editors (ν, r_shear, α_E, r, k, m, drainage), the per-layer options and the per-layer notes. 01-monolith-map.md §6.1 row `model-params/` (`panel.js`), moved
// out of legacy-controller.js in PR 20 / refactor step 10.
//
// `modelCardsHtml` is a pure string builder over (cpt, {hsParams, khParams, hardeningSoilParams});
// `renderModel` writes it and schedules the Stage 5 chart build the monolith scheduled here (the
// data-attribute approach avoids an early tag close). Verbatim, `S` as the `cpt` parameter.

import { SOIL_CLASS_NAMES } from '../soil-styles.js';

const SC = SOIL_CLASS_NAMES;

/** VMM §5.2 infiltration verdict → its colour token. */
const INFILTRATION_COLOURS = {
  'Infiltratie (volledig)':    'var(--ac)',
  'Infiltratie (effectief)':   'var(--ok-text)',
  'Infiltratie + buffer':      'var(--wn)',
  'Buffer (infiltratie marginaal)': 'var(--chart-orange)'
};

function srcTag(txt){
  return txt ? `<span style="font-size:9px;color:var(--tx3)">${txt}</span>` : '';
}

/** Reset button while the override of field f is active. */
function resetBtn(l, i, f){
  return l.ovr[f] ? ` <button class="ovr-reset" title="Default" onclick="resetLayerOvr(${i},'${f}')">&#8634;</button>` : '';
}

/** Override input with a reset button while the override is active (f: aE | m | r | k). */
function ovrInput(l, i, f, value, step, min, max, handler){
  const on=!!l.ovr[f];
  return `<input class="input input--sm${on?' ovr':''}" type="number" step="${step}" min="${min}" max="${max}"
      value="${value}" style="width:58px" data-i="${i}" onchange="${handler}(this)">`
    + resetBtn(l, i, f);
}

/** Per-layer options: plastic (MH/CH), transition soil confirmed (only where they act), overconsolidated. */
function layerOptionsHtml(l, i, h){
  const opts=[];
  if(h.options.plastic){
    opts.push(`<label><input type="checkbox" ${l.plastic?'checked':''} onchange="setLayerFlag(${i},'plastic',this.checked)"> plastic (MH/CH)</label>`);
  }
  if(h.options.transitionConfirmed){
    opts.push(`<label><input type="checkbox" ${l.transitionConfirmed?'checked':''} onchange="setLayerFlag(${i},'transitionConfirmed',this.checked)"> transition soil confirmed (boring, lab, map)</label>`);
  }
  let oc=`<label><input type="checkbox" ${l.oc?'checked':''} onchange="setLayerOc(${i},this.checked)"> overconsolidated</label>`;
  if(l.oc){
    oc+=` <select class="input input--sm" onchange="editLayerOc(${i},'kind',this.value)">
        <option value="OCR"${l.oc.kind==='OCR'?' selected':''}>OCR</option>
        <option value="POP"${l.oc.kind==='POP'?' selected':''}>POP (kPa)</option>
      </select>
      <input class="input input--sm" type="number" step="${l.oc.kind==='OCR'?0.1:10}" min="${l.oc.kind==='OCR'?1:0}" value="${l.oc.value}" style="width:58px"
        onchange="editLayerOc(${i},'value',this.value)">`;
  }
  opts.push(oc);
  return `<div class="card__opts">${opts.join('')}</div>`;
}

export function modelCardsHtml(cpt, {hsParams, khParams, hardeningSoilParams}){
  return cpt.layers.map((l,i)=>{
    const h=hsParams(l);
    const k=khParams(l);
    const thick=(l.bot-l.top).toFixed(2);
    const midZ=(l.top+l.bot)/2;
    const tawStr=cpt.elev!=null?` &nbsp;(${h.topTAW} → ${h.botTAW})`:'';
    const kpa=v=>v==null?'—':v.toLocaleString();

    // Infiltration class colour
    const infCol=INFILTRATION_COLOURS[k.infClass]||'var(--tx2)';

    const alphaSrc=l.ovr.aE?'':cpt.alphaMethod==='A'?'fixed per type':'SB 260 v3.0, §31-6.4.10.1, tabel 31-6-5';
    const stdSet=cpt.stiffMethod!=='B';
    const e50Src=l.ovr.r?'':!stdSet||h.rDefault===1?'= E_oed':h.stiffClassSource;
    const eurSrc=l.ovr.k?'':stdSet?h.stiffClassSource:'PLAXIS, standaard';
    const bandTxt=h.band?`${h.band.range[0]}–${h.band.range[1]} MPa`:'—';
    const k0Row=h.ocr>1?`<tr><td>K0 (EN 1997-1 9.1) &middot; OCR ${h.ocr.toFixed(2)}</td><td>${h.K0.toFixed(3)}</td></tr>`:'';
    const drainOpts=['Drained','Undrained A'].map(v=>`<option value="${v}"${h.drainage===v?' selected':''}>${v}</option>`).join('');

    return`<div class="card">
      <div class="card__head">
        <span class="pill ${SC[l.type]||'s-sand'}">${l.type}</span>
        <span style="font-size:13px;font-weight:600">Layer ${i+1} &mdash; ${l.top.toFixed(2)}&ndash;${l.bot.toFixed(2)} m${tawStr} &nbsp;(${thick} m)</span>
        ${l.subtype?`<span style="font-size:11px;color:var(--tx2);font-style:italic">${l.subtype}</span>`:''}
        <span style="font-size:11px;color:var(--tx2);margin-left:auto" title="z_mid=${midZ.toFixed(2)}m | &sigma;v0=${h.sigV} kPa | u=${h.u} kPa | &sigma;'v0=${h.sigVeff} kPa">&sigma;v0 ${h.sigV} &minus; u ${h.u} = &sigma;'v0 <strong>${h.sigVeff} kPa</strong> &middot; &alpha;E ${h.aE}</span>
      </div>
      ${hardeningSoilParams ? layerOptionsHtml(l, i, h) : ''}
      <div style="display:grid;grid-template-columns:${hardeningSoilParams?'1fr 1fr 1fr 1fr':'1fr 1fr 1fr'};gap:14px">
        <div>
          <div class="card__eyebrow">Mohr-Coulomb</div>
          <table class="tbl tbl--kv">
            <tr class="key"><td>E (kPa) ${srcTag(h.EmcSource)}</td><td>${kpa(h.Emc)}</td></tr>
            ${h.E_T13!=null?`<tr><td>E' = 26/35 &middot; E_s (kPa)</td><td style="color:var(--tx2)">${kpa(h.E_el)}</td></tr>`:''}
            <tr class="key">
              <td>&nu; <input class="input input--sm${l.ovr.nu?' ovr':''}" type="number" step="0.01" min="0.05" max="0.49"
                value="${h.nu.toFixed(2)}" style="width:52px;margin-left:4px"
                data-i="${i}" onchange="editNu(this)">${resetBtn(l, i, 'nu')}</td>
              <td>${h.nu.toFixed(2)}</td>
            </tr>
            <tr class="key">
              <td>r_shear <input class="input input--sm${l.ovr.rShear?' ovr':''}" type="number" step="0.01" min="0.01" max="1.00"
                value="${h.rShear.toFixed(2)}" style="width:52px;margin-left:4px"
                data-i="${i}" onchange="editRShear(this)"></td>
              <td>${h.rShear.toFixed(2)}</td>
            </tr>
            <tr class="key"><td>&phi;' (&deg;)</td><td>${l.phi}</td></tr>
            <tr class="key"><td>c' (kPa)</td><td>${l.c}</td></tr>
            <tr><td>&psi; (&deg;)</td><td>${h.psi}</td></tr>
            <tr><td>&gamma; / &gamma;_sat</td><td>${l.g} / ${l.gs} kN/m&sup3;</td></tr>
            ${l.type==='Soft clay'||l.type==='Clay'?`<tr><td>c_u (kPa)</td><td>${l.cu}</td></tr>`:''}
          </table>
        </div>
        <div>
          <div class="card__eyebrow">Soilin &mdash; deformation modulus</div>
          <table class="tbl tbl--kv">
            <tr class="key">
              <td>&nu; <input class="input input--sm${l.ovr.nuSoilin?' ovr':''}" type="number" step="0.01" min="0.05" max="0.49"
                value="${h.nuSoilin.toFixed(2)}" style="width:52px;margin-left:4px"
                data-i="${i}" onchange="editNuSoilin(this)">${resetBtn(l, i, 'nuSoilin')}</td>
              <td>${h.nuSoilin.toFixed(2)}</td>
            </tr>
            <tr><td>&beta; (-)</td><td>${h.beta.toFixed(3)}</td></tr>
            <tr class="key"><td>E_def (kPa)</td><td>${h.Edef.toLocaleString()}</td></tr>
          </table>
          <div style="font-size:9px;color:var(--tx3);margin-top:6px">
            E_def = &beta;&middot;E_oed,i &nbsp;&middot;&nbsp; &beta; = (1+&nu;)(1&minus;2&nu;)/(1&minus;&nu;)<br>
            &#268;SN 73 1001 / Soilin subsoil input
          </div>
        </div>
        ${hardeningSoilParams ? `
          <div>
            <div class="card__eyebrow">Hardening Soil &mdash; p_ref = ${h.pref} kPa</div>
            <table class="tbl tbl--kv">
              <tr><td>&alpha;E ${srcTag(alphaSrc)}</td><td>${ovrInput(l,i,'aE',h.aE,0.1,0.1,30,'editAlpha')}</td></tr>
              <tr><td>E_oed,i (kPa)</td><td style="color:var(--tx2)">${kpa(h.Eoed_i)}</td></tr>
              <tr class="key"><td>E_oed,ref (kPa) ${srcTag('PLAXIS Material Models Manual 2024.1, vgl. [152]')}</td><td>${kpa(h.Eoed_ref)}</td></tr>
              <tr><td>r = E_50,ref / E_oed,ref</td><td>${ovrInput(l,i,'r',h.r,0.05,0.5,3,'editR')}</td></tr>
              <tr class="key"><td>E_50,ref (kPa) ${srcTag(e50Src)}</td><td>${kpa(h.E50_ref)}</td></tr>
              <tr><td>k = E_ur,ref / E_50,ref</td><td>${ovrInput(l,i,'k',h.k,0.5,2,10,'editK')}</td></tr>
              <tr class="key"><td>E_ur,ref (kPa) ${srcTag(eurSrc)}</td><td>${kpa(h.Eur_ref)}</td></tr>
              <tr class="key"><td>m</td><td>${ovrInput(l,i,'m',h.m.toFixed(2),0.05,0.3,1.2,'editM')}</td></tr>
              <tr><td>K0_nc</td><td>${h.K0nc.toFixed(3)}</td></tr>
              ${k0Row}
              <tr><td>&nu;<sub>ur</sub></td><td>${h.nu_ur}</td></tr>
              <tr><td>R_f</td><td>${h.Rf.toFixed(2)}</td></tr>
              <tr><td>E_oed,ref / E_50,ref</td><td>${h.eoedOverE50!=null?h.eoedOverE50.toFixed(2):'—'}</td></tr>
              <tr><td>E_50,i / E_ur,i (kPa)</td><td style="color:var(--tx2)">${kpa(h.E50_i)} / ${kpa(h.Eur_i)}</td></tr>
              <tr><td>Table 13, E ${h.band?h.band.kind:'NC'}</td><td style="color:var(--tx2)">${bandTxt}</td></tr>
            </table>
          </div>
        ` : ''}
        <div>
          <div class="card__eyebrow">Hydraulic conductivity</div>
          <table class="tbl tbl--kv">
            <tr><td>k_h (m/s)</td><td style="font-family:monospace;font-size:11px">${k.kh_rep_fmt}</td></tr>
            <tr><td style="color:var(--tx3);font-size:10px">range</td><td style="font-family:monospace;font-size:10px;color:var(--tx3)">${k.kh_min_fmt} – ${k.kh_max_fmt}</td></tr>
            <tr><td>k_h/k_v</td><td>${k.khkv}</td></tr>
            <tr><td>k_v (m/s)</td><td style="font-family:monospace;font-size:11px">${k.kv_rep.toExponential(1)}</td></tr>
            <tr><td>&psi;_unsat (m)</td><td>${k.psi_unsat}</td></tr>
            <tr><td>Drainage (PLAXIS)</td><td><select class="input input--sm" onchange="setLayerDrainage(${i},this.value)">${drainOpts}</select></td></tr>
            <tr><td colspan="2" style="padding-top:6px">
              <span style="font-size:10px;font-weight:600;color:${infCol}">${k.infClass}</span>
              <div style="font-size:9px;color:var(--tx3);margin-top:2px">VMM §5.2 richtlijn</div>
            </td></tr>
          </table>
          <div style="font-size:9px;color:var(--tx3);margin-top:6px">Ref: OVAM Tabel 2-44<br>I/RA/11461/15.066/JSW</div>
        </div>
      </div>
      ${h.notes.length?`<div class="card__notes">${h.notes.map(n=>`<div>${n}</div>`).join('')}</div>`:''}
    </div>`;
  }).join('');
}

export function renderModel(document, cpt, deps){
  document.getElementById('ma').innerHTML=modelCardsHtml(cpt, deps);
  // Build charts after DOM settles (data-attribute approach avoids early tag close)
  setTimeout(deps.buildTuningCharts, 50);
}

/* Toggle functions for the Stage 4 global method controls. Each writes the CPT, moves the
   `.active` class of its segmented pair and re-renders when there is a layer model. */
export function setAlphaMethod(document, cpt, v, {renderModel}){
  cpt.alphaMethod=v;
  document.getElementById('btnAlphaA').classList.toggle('active',v==='A');
  document.getElementById('btnAlphaB').classList.toggle('active',v==='B');
  if(cpt.layers.length) renderModel();
}

/* Stiffness: the standard (E50,ref = r·Eoed,ref, 'std') or method B (E50,ref = Eoed,ref). */
export function setStiffMethod(document, cpt, v, {renderModel}){
  cpt.stiffMethod=v==='B'?'B':'std';
  syncStiffMethodButtons(document, cpt);
  if(cpt.layers.length) renderModel();
}

export function syncStiffMethodButtons(document, cpt){
  document.getElementById('btnStiffStd')?.classList.toggle('active',cpt.stiffMethod!=='B');
  document.getElementById('btnStiffB')?.classList.toggle('active',cpt.stiffMethod==='B');
}

/* k_h/k_v anisotropy method.
   A — OVAM / I/RA/11461 (default): conservative engineering practice value.
       Silty sand grouped with fine soils → k_h/k_v = 3.
   B — Bear (1979): literature-typical intermediate value for fine/silty sand.
       Silty sand → k_h/k_v = 2.
   Sand and gravel are isotropic (k_h/k_v = 1) under both methods.
   Cohesive soils (clay, sandy clay/leem, peat) get k_h/k_v = 3 under both. */
export function setKhKvMethod(document, cpt, v, {renderModel}){
  cpt.khKvMethod=v;
  document.getElementById('btnKhKvA').classList.toggle('active',v==='A');
  document.getElementById('btnKhKvB').classList.toggle('active',v==='B');
  if(cpt.layers.length) renderModel();
}
