// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// model-params/hs-params.js — Hardening-Soil / Mohr-Coulomb stiffness set of one layer
// (E_oed,i / E_oed,ref / E_50 / E_ur, m, r, k, K0nc, E_50,i / E_ur,i, ν, β, E_def, ψ, R_inter,
// stresses, TAW levels, per-layer notes).
//
// The chain is the CPT → HS stiffness standard (model-params/hs-stiffness.js; worked
// examples in scripts/verify_hs_stiffness.mjs). Everything read from the CPT is in `ctx`
// (cptModelCtx, ./context.js):
//   ctx.layers       all layers of the CPT: σ'v0 from the weights of every overlying layer
//                    (without it the layer's own weights reach up to the surface)
//   ctx.wt           water table, m below surface
//   ctx.alphaMethod  'A' fixed α per CPT type (AE) | 'B' SB 260 v3.0 tabel 31-6-5
//   ctx.stiffMethod  'B' E50,ref = Eoed,ref, Eur,ref = 3·E50,ref | anything else: the standard
//                    E50,ref = r·Eoed,ref, Eur,ref = k·E50,ref with r and k of the stiffness class
//   ctx.paramMethod  'def' → strength not from Tabel 3 unless the subtype was chosen by hand
//   ctx.assumedRf    R_f (%) for layers without measured R_f (family fallback by type)
//   ctx.elev         surface level m TAW (null → '—' in topTAW/botTAW)
// Layer overrides: l.ovr.aE/m/r/k/nu/nuSoilin/rShear with l.aE_ovr/m_ovr/r_ovr/k_ovr/nu_ovr/nuSoilin_ovr/rShear_ovr
// (nu = Mohr-Coulomb ν, nuSoilin = Soilin ν); layer
// options: l.plastic, l.transitionConfirmed, l.oc {kind:'OCR'|'POP', value}, l.drainage.
// Pure: no DOM, no module state.

import { CAT } from '../eurocode-tabel3.js';
import { AE, mohrCoulombNuDefault, mohrCoulombRShearDefault } from './soil-defaults.js';
import {
  HS_EUR_E50_METHOD_B, HS_NU_UR, HS_PREF, HS_RF, MC_NU, TABLE13,
  alphaBoundariesNear, hsChain, mohrCoulombE, ocExportPair, ocrAt, sb260AlphaFamily, sb260Es, stiffnessClass, table3RowFor
} from './hs-stiffness.js';
import { layeredStressAt } from './stress.js';

/** Default PLAXIS drainage type: clean sand and gravel Drained, all other soils Undrained A. */
export function plaxisDefaultDrainageType(layer){
  const sub=(layer.subtype||'').toLowerCase();
  if(sub.includes('(lh)') || sub.includes('(kh)') || sub.includes('leemhoudend') || sub.includes('klei-/leemhoudend')){
    return 'Undrained A';
  }
  return layer.type==='Sand' || layer.type==='Gravel' ? 'Drained' : 'Undrained A';
}

/** Drainage type chosen per layer in Stage 4, else the default rule. */
export function plaxisDrainageType(layer){
  return layer.drainage || plaxisDefaultDrainageType(layer);
}

/** Es [MPa] of a layer at one qc: engineer α, method A (fixed per type) or SB 260. */
export function layerEs(l, qc, rf, ctx){
  if(l.ovr?.aE) return {Es:l.aE_ovr*qc, alpha:l.aE_ovr, family:null};
  if(ctx.alphaMethod==='A'){
    const a=AE[l.type]||10;
    return {Es:a*qc, alpha:a, family:null};
  }
  return sb260Es({type:l.type, subtype:l.subtype, rf, qc,
    plastic:!!l.plastic, transitionConfirmed:!!l.transitionConfirmed});
}

/** Which per-layer options act on this layer. plastic (MH/CH): klei and leem (the SB 260 family
    cohesive-clay or cohesive-loam); it sets stiffness class 6 and, with SB 260 α, the row MH/CH.
    transitionConfirmed: transition soil with SB 260 α (method B, no engineer α). */
export function layerOptionsInEffect(l, ctx){
  const family=sb260AlphaFamily(l.type, l.subtype, l.avgRf ?? ctx.assumedRf);
  const sb=ctx.alphaMethod!=='A' && !l.ovr?.aE;
  return{
    plastic:family==='cohesive-clay' || family==='cohesive-loam',
    transitionConfirmed:sb && family==='transition'
  };
}

/** Stiffness class of a layer (m, r, k): class 6 when the option plastic acts and is on. */
export function layerStiffnessClass(l, ctx){
  return stiffnessClass(l.type, l.subtype, !!l.plastic && layerOptionsInEffect(l, ctx).plastic);
}

function fmtMPa(v){
  return (+v).toFixed(v<10?2:1).replace(/\.?0+$/,'');
}

export function hsParams(l, ctx){
  const midZ=(l.top+l.bot)/2;
  /* ctx.stressAt: optional override hook (unused by the app), as before the stiffness standard. */
  const {sigV, u, sigVeff}=ctx.stressAt ? ctx.stressAt(ctx, midZ, l.gs, l.g) : layeredStressAt(ctx, midZ, l);
  const rf=l.avgRf ?? ctx.assumedRf;
  const es=layerEs(l, l.avgQc, rf, ctx);
  const options=layerOptionsInEffect(l, ctx);
  const cls=layerStiffnessClass(l, ctx);

  const mDefault=cls.m;
  const m=l.ovr.m ? l.m_ovr : mDefault;
  const rDefault=ctx.stiffMethod==='B' ? 1 : cls.r;
  const r=l.ovr.r ? l.r_ovr : rDefault;
  const kDefault=ctx.stiffMethod==='B' ? HS_EUR_E50_METHOD_B : cls.k;
  const k=l.ovr.k ? l.k_ovr : kDefault;
  const ocr=ocrAt(l.oc, sigVeff);

  const hs=hsChain({EsMPa:es.Es, sigVeff, c:l.c, phi:l.phi, m, r, k, ocr});

  /* Mohr-Coulomb: Tabel 13 at the layer qc (E OC when overconsolidated and the row has one);
     outside Tabel 3 only E'. ν = 0.3 (Richtlijnen beschoeiingen 2022, p. 23) unless overridden. */
  const row=table3RowFor(l.subtype, l.avgQc, CAT);
  const t13=row ? TABLE13[row.subtype] : null;
  const mc=mohrCoulombE({row, qc:l.avgQc, ocr, Eoed_i:hs.Eoed_i});
  const E_T13=row ? mc.E : null;
  const band=mc.band ? {kind:mc.source.endsWith('OC')?'OC':'NC', range:mc.band} : null;

  const clampNu = (v) => Math.max(Math.min(Number(v) || 0.30, 0.49), 0.05);
  const nu = l.ovr && l.ovr.nu ? clampNu(l.nu_ovr) : MC_NU;

  /* ── SCIA Engineer deformation modulus (Soilin) ──
     Edef = beta * Eoed,i with beta = (1+nu)(1-2nu)/(1-nu), CSN 73 1001 convention, with the
     Soilin ν proposal per soil type (soil-defaults.js) or its own override (l.nuSoilin_ovr).
     Edef is computed from the ROUNDED beta so beta x Eoed,i reproduces by hand. */
  const nuSoilin = l.ovr && l.ovr.nuSoilin ? clampNu(l.nuSoilin_ovr) : mohrCoulombNuDefault(l.type, l.subtype);
  const beta=+(((1+nuSoilin)*(1-2*nuSoilin))/(1-nuSoilin)).toFixed(3);
  const Edef=+(beta*hs.Eoed_i).toFixed(0);

  const rShear = l.ovr && l.ovr.rShear
    ? Math.max(Math.min(Number(l.rShear_ovr) || 0.25, 1), 0.01)
    : mohrCoulombRShearDefault(l.type, l.subtype);

  const notes=[];
  const strengthFromDef=ctx.paramMethod==='def' && !l.ovr.subtype;
  if(!cls.fromTable3 || strengthFromDef) notes.push('Strength not from Table 3.');
  else if(!row) notes.push('qc below Table 3: Mohr-Coulomb with E\'.');
  if(cls.id===8) notes.push('Peat: HS is not suited to highly compressible soil; Soft Soil (Creep) is the indicated model.');
  if(hs.eoedOverE50!=null && hs.eoedOverE50<0.5) notes.push('Eoed,ref/E50,ref < 0.5: outside the HS model.');
  if(es.family){
    alphaBoundariesNear({type:l.type, subtype:l.subtype, rf, qc:l.avgQc,
      plastic:!!l.plastic, transitionConfirmed:!!l.transitionConfirmed})
      .forEach(b=>notes.push(`qc near the α class boundary ${b.bound} MPa: Es ${fmtMPa(b.EsBelow)} or ${fmtMPa(b.EsAbove)} MPa.`));
  }
  if(t13?.oc && !(ocr>1)) notes.push(`Table 13 gives E OC ${t13.oc[0]}–${t13.oc[1]} MPa for this row.`);

  const psi=Math.max(0,l.phi>30?Math.round(l.phi-30):0);
  const taw=z=>ctx.elev!=null?(ctx.elev-z).toFixed(2)+'m TAW':'—';
  return{
    Eoed_i:hs.Eoed_i, Eoed_ref:hs.Eoed_ref, E50_ref:hs.E50_ref, Eur_ref:hs.Eur_ref,
    E50_i:hs.E50_i, Eur_i:hs.Eur_i, eoedOverE50:hs.eoedOverE50,
    m, mDefault, r, rDefault, k, kDefault, stiffClass:cls.id, stiffClassSource:cls.source,
    K0nc:hs.K0nc, K0:hs.K0, ocr, ocExport:ocExportPair(l.oc),
    nu, nuSoilin, nu_ur:HS_NU_UR, Rf:HS_RF, pref:HS_PREF, beta, Edef, rShear,
    aE:+es.alpha.toFixed(3), family:es.family,
    sigV:+sigV.toFixed(1), u:+u.toFixed(1), sigVeff:+sigVeff.toFixed(1),
    psi, Emc:mc.E, EmcSource:mc.source, E_T13, E_el:mc.E_el, band,
    options,
    drainage:plaxisDrainageType(l),
    notes,
    topTAW:taw(l.top), botTAW:taw(l.bot)
  };
}
