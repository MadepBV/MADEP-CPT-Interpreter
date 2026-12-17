// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// layers/handlers.js — the Stage 3 / Stage 4 per-layer editors. 01-monolith-map.md §6.1 row
// `layers/` (`handlers.js`), moved out of legacy-controller.js in PR 20 / refactor step 10.
//
// Each writes one layer of the active CPT and marks the matching `ovr.*` flag, so the value
// survives a re-detection. `changeSubtype` additionally re-proposes the Poisson default, and
// the four Stage 4 editors ask the host to re-render the model cards. Bodies are verbatim; the
// `el` they take is the `<input>` / `<select>` the inline `on*=` attribute fired on.

import { CAT } from '../eurocode-tabel3.js';
import { plaxisDefaultDrainageType } from '../model-params/hs-params.js';
import { clampOcValue } from '../model-params/hs-stiffness.js';

/** Stage 3 table cell (γ, γ_sat, φ', c', c_u): store the value and flag the override. */
export function editL(cpt, el){
  const i=+el.dataset.i,f=el.dataset.f;
  cpt.layers[i][f]=+el.value; cpt.layers[i].ovr[f]=true; el.classList.add('ovr');
}

/** Subtype dropdown: adopt the catalogue entry, auto-fill the un-overridden DEF params. */
export function changeSubtype(cpt, sel, {renderLayers}){
  const i=+sel.dataset.i;
  const subtype=sel.value;
  if(!subtype) return;
  const l=cpt.layers[i];
  const entry=CAT.find(r=>r.subtype===subtype);
  if(!entry) return;

  const prevType=l.type;
  l.type=entry.type;
  l.subtype=entry.subtype;
  l.ovr.type=true;
  l.ovr.subtype=true;

  // Auto-fill DEF params — only fields not yet manually overridden
  ['g','gs','phi','c','cu'].forEach(f=>{
    if(!l.ovr[f]){ l[f]=entry[f]; }
  });

  // The soil-type pick drives the Soilin nu proposal: ANY new dropdown selection —
  // including a consistency-only refinement within the same family, since the
  // nu defaults are graded per subtype — invalidates a manual Poisson
  // override and re-proposes the subtype default (the engineer can override
  // nu again afterwards in Stage 4).
  l.ovr.nuSoilin=false;
  delete l.nuSoilin_ovr;

  renderLayers();
}

/** Stage 4 α_E override. */
export function editAlpha(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  cpt.layers[i].aE_ovr=+el.value; cpt.layers[i].ovr.aE=true;
  el.classList.add('ovr');
  renderModel();
}

/** Stage 4 stress-exponent (m) override. */
export function editM(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  cpt.layers[i].m_ovr=+el.value; cpt.layers[i].ovr.m=true;
  el.classList.add('ovr');
  renderModel();
}

/** Stage 4 E50,ref/Eoed,ref (r) override. */
export function editR(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  const numeric=Number(el.value);
  if(!Number.isFinite(numeric) || numeric<=0) return;
  cpt.layers[i].r_ovr=numeric; cpt.layers[i].ovr.r=true;
  el.classList.add('ovr');
  renderModel();
}

/** Stage 4 Eur,ref/E50,ref (k) override. */
export function editK(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  const numeric=Number(el.value);
  if(!Number.isFinite(numeric) || numeric<=0) return;
  cpt.layers[i].k_ovr=numeric; cpt.layers[i].ovr.k=true;
  el.classList.add('ovr');
  renderModel();
}

/** Remove a Stage 4 override (aE, m, r, k, nu or nuSoilin): back to the default of the stiffness chain. */
export function resetLayerOvr(cpt, i, f, {renderModel}){
  const l=cpt.layers[i];
  if(!l || !['aE','m','r','k','nu','nuSoilin'].includes(f)) return;
  delete l[f+'_ovr'];
  l.ovr[f]=false;
  renderModel();
}

/** Per-layer α options plastic (MH/CH) and transitionConfirmed; off by default. */
export function setLayerFlag(cpt, i, flag, on, {renderModel}){
  const l=cpt.layers[i];
  if(!l || !['plastic','transitionConfirmed'].includes(flag)) return;
  if(on) l[flag]=true; else delete l[flag];
  renderModel();
}

/** Overconsolidation (off by default): {kind:'OCR'|'POP', value}. */
export function setLayerOc(cpt, i, on, {renderModel}){
  const l=cpt.layers[i];
  if(!l) return;
  if(on) l.oc=l.oc||{kind:'OCR', value:1};
  else delete l.oc;
  renderModel();
}

/** OCR (>= 1) or POP (>= 0 kPa) of an overconsolidated layer; a kind switch resets the value. */
export function editLayerOc(cpt, i, field, value, {renderModel}){
  const l=cpt.layers[i];
  if(!l || !l.oc) return;
  if(field==='kind' && (value==='OCR' || value==='POP')){
    l.oc.kind=value;
    l.oc.value=value==='OCR' ? 1 : 0;
  } else if(field==='value'){
    l.oc.value=clampOcValue(l.oc.kind, value);
  }
  renderModel();
}

/** PLAXIS drainage type per layer; choosing the default rule's value removes the choice. */
export function setLayerDrainage(cpt, i, value, {renderModel}){
  const l=cpt.layers[i];
  if(!l || !['Drained','Undrained A'].includes(value)) return;
  if(value===plaxisDefaultDrainageType(l)) delete l.drainage;
  else l.drainage=value;
  renderModel();
}

/** Stage 4 interface strength reduction (R_inter) override, clamped to (0.01, 1]. */
export function editRShear(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  const numeric=Number(el.value);
  if(!Number.isFinite(numeric)) return;
  cpt.layers[i].rShear_ovr=Math.max(Math.min(numeric, 1), 0.01);
  cpt.layers[i].ovr.rShear=true;
  el.classList.add('ovr');
  renderModel();
}

/** Stage 4 Mohr-Coulomb Poisson override; an empty field returns to ν = 0.3. */
export function editNu(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  const raw=String(el.value).trim();
  if(raw===''){
    /* A cleared (or browser-invalid) number input reports value="" — treat it
       as "return to ν = 0.3", never as 0 (which would clamp to an extreme
       0.05 override). */
    cpt.layers[i].ovr.nu=false;
    delete cpt.layers[i].nu_ovr;
    renderModel();
    return;
  }
  const numeric=Number(raw);
  if(!Number.isFinite(numeric)) return;
  /* nu < 0.5 strictly: beta = (1+nu)(1-2nu)/(1-nu) degenerates to 0 at 0.5.
     Rounded to 2 decimals so the stored override always equals the display. */
  cpt.layers[i].nu_ovr=Math.max(Math.min(Math.round(numeric*100)/100, 0.49), 0.05);
  cpt.layers[i].ovr.nu=true;
  el.classList.add('ovr');
  renderModel();
}

/** Stage 4 Soilin Poisson override; an empty field returns to the soil-type proposal. */
export function editNuSoilin(cpt, el, {renderModel}){
  const i=+el.dataset.i;
  const raw=String(el.value).trim();
  if(raw===''){
    /* A cleared (or browser-invalid) number input reports value="" — treat it
       as "return to the soil-type proposal", never as 0 (which would clamp to
       an extreme 0.05 override). */
    cpt.layers[i].ovr.nuSoilin=false;
    delete cpt.layers[i].nuSoilin_ovr;
    renderModel();
    return;
  }
  const numeric=Number(raw);
  if(!Number.isFinite(numeric)) return;
  /* nu < 0.5 strictly: beta = (1+nu)(1-2nu)/(1-nu) degenerates to 0 at 0.5.
     Rounded to 2 decimals so the stored override always equals the display. */
  cpt.layers[i].nuSoilin_ovr=Math.max(Math.min(Math.round(numeric*100)/100, 0.49), 0.05);
  cpt.layers[i].ovr.nuSoilin=true;
  el.classList.add('ovr');
  renderModel();
}

/* ── Parameter method selector (Stage 3 global) ──
   cpt.paramMethod: 'sb260' | 'def'. Set from the segmented control rendered above the table;
   re-runs the detection so the new suggestions land, then re-renders. */
export const PARAM_METHOD_DESCRIPTIONS = {
  sb260:'Grondsoort en consistentie uit ANB Tabel 3 — aanbevolen',
  def:'Generieke parameters op basis van CPT-type (DEF tabel)'
};

export function setParamMethod(document, cpt, v, {detectLayers, renderLayers}){
  cpt.paramMethod=v;
  document.getElementById('pmSB260').classList.toggle('active',v==='sb260');
  document.getElementById('pmDEF').classList.toggle('active',v==='def');
  document.getElementById('pmDesc').textContent=PARAM_METHOD_DESCRIPTIONS[v]||'';
  // Re-run detectLayers to apply new suggestions, then re-render
  if(cpt.classified.length){ detectLayers(); renderLayers(); }
}
