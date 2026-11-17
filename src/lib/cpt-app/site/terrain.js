// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// site/terrain.js — a terrain profile along the section line, and the upper boundary of the
// stratigraphy model made to follow it.
//
// The section polygons of the stratigraphy engine (stratigraphy/geometry.js buildSectionPolygons)
// are x-monotone "lobes": between their left and right end every chainage has one top and one
// bottom, both linear between the engine's breakpoints (CPT positions and half-distance pinch
// points). Their upper boundary between two CPTs is the straight line between the CPT heads (or a
// pinch wedge). With a terrain profile this module
//   1. cuts every lobe at the terrain (keeps z ≤ terrain): a lobe may shrink, split or vanish;
//   2. extends, wherever the cut model's top lies below the terrain, the TOPMOST unit present at
//      that chainage up to the terrain (extra polygons of that unit);
// so that no polygon point lies above the terrain and the model's upper boundary coincides with
// the terrain over the whole section. A lobe the terrain does not touch is returned unchanged
// (the engine's own points). Both steps are an interpretation, not a measurement: the caller
// writes that into `aannames`.
//
// Pure, exact piecewise-linear geometry (no sampling): every place where two of the involved
// lines cross is inserted as a breakpoint before deciding what lies above what.

const EPS = 1e-9;

/** Validate [[afstand, z], …]: ≥ 2 points, finite, strictly increasing afstand. */
export function validateProfile(profile) {
  if (!Array.isArray(profile) || profile.length < 2) throw new Error('een terreinprofiel heeft minstens twee punten [afstand_m, z_mTAW]');
  profile.forEach((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new Error(`terreinpunt ${i + 1} is geen paar [afstand_m, z_mTAW] met eindige getallen`);
    }
    if (i > 0 && !(p[0] > profile[i - 1][0])) throw new Error(`terreinpunt ${i + 1}: afstand niet strikt stijgend`);
  });
  return profile;
}

/** Linear interpolation on [[x, z], …]; null outside the range. */
export function profileAt(profile, x) {
  const n = profile.length;
  if (x < profile[0][0] - EPS || x > profile[n - 1][0] + EPS) return null;
  if (x <= profile[0][0]) return profile[0][1];
  if (x >= profile[n - 1][0]) return profile[n - 1][1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (profile[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const [x0, z0] = profile[lo];
  const [x1, z1] = profile[hi];
  return x1 === x0 ? z0 : z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
}

/**
 * The terrain the model follows: the given profile with, at every CPT chainage, the CPT's own
 * surface level (a CPT's depths are measured from it; it wins at its position).
 * @param {number[][]} profile
 * @param {Array<{dist: number, elev: number}>} cpts
 */
export function effectiveTerrain(profile, cpts) {
  const pts = profile.filter(([x]) => !cpts.some((c) => Math.abs(c.dist - x) < EPS)).map((p) => [p[0], p[1]]);
  cpts.forEach((c) => pts.push([c.dist, c.elev]));
  pts.sort((a, b) => a[0] - b[0]);
  return pts;
}

// ── lobes ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Engine polygon points [{dist, taw}] → {xs, top, bot} with xs strictly increasing.
 * Layout of buildSectionPolygons: [left pinch?] + tops (left → right) + [right pinch?] + bottoms
 * (right → left); an end without pinch is a vertical edge (top and bottom at the same chainage).
 */
export function lobeFromPolygon(points) {
  const topChain = [points[0]];
  let i = 1;
  while (i < points.length && points[i].dist > points[i - 1].dist) topChain.push(points[i++]);
  const botChain = points.slice(i).reverse();
  if (!botChain.length || botChain[0].dist !== topChain[0].dist) botChain.unshift(topChain[0]);
  if (botChain[botChain.length - 1].dist !== topChain[topChain.length - 1].dist) botChain.push(topChain[topChain.length - 1]);
  if (botChain.length !== topChain.length || botChain.some((p, k) => p.dist !== topChain[k].dist)) {
    throw new Error('interne fout: doorsnedevlak is niet x-monotoon (onverwachte vorm uit buildSectionPolygons)');
  }
  return { xs: topChain.map((p) => p.dist), top: topChain.map((p) => p.taw), bot: botChain.map((p) => p.taw) };
}

/** {xs, top, bot} → polygon [[x, z], …]: top left → right, bottom right → left, no repeats. */
export function lobeToPolygon(lobe) {
  const pts = [];
  const push = (x, z) => {
    const last = pts[pts.length - 1];
    if (!last || last[0] !== x || last[1] !== z) pts.push([x, z]);
  };
  lobe.xs.forEach((x, k) => push(x, lobe.top[k]));
  for (let k = lobe.xs.length - 1; k >= 0; k--) push(lobe.xs[k], lobe.bot[k]);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  return pts;
}

function chainAt(xs, vs, x) {
  return profileAt(xs.map((xx, k) => [xx, vs[k]]), x);
}

/* Sorted unique, merging values closer than EPS (keeps the first). */
function uniqSorted(values) {
  const s = [...values].sort((a, b) => a - b);
  const out = [];
  s.forEach((v) => {
    if (!out.length || v - out[out.length - 1] > EPS) out.push(v);
  });
  return out;
}

/* Where f − g changes sign strictly inside (x0, x1), for f, g linear on the interval. */
function crossing(x0, x1, f0, f1, g0, g1) {
  const d0 = f0 - g0;
  const d1 = f1 - g1;
  if ((d0 > EPS && d1 < -EPS) || (d0 < -EPS && d1 > EPS)) {
    const x = x0 + ((x1 - x0) * d0) / (d0 - d1);
    if (x > x0 + EPS && x < x1 - EPS) return x;
  }
  return null;
}

/* Refine a grid until f − g has no sign change strictly inside an interval (both linear between
   the grid points of `fx`/`gx`, which are contained in the grid). */
function refine(grid, f, g) {
  const out = [...grid];
  for (let k = 0; k + 1 < grid.length; k++) {
    const x = crossing(grid[k], grid[k + 1], f(grid[k]), f(grid[k + 1]), g(grid[k]), g(grid[k + 1]));
    if (x != null) out.push(x);
  }
  return uniqSorted(out);
}

/**
 * Cut one lobe at the terrain (keep z ≤ T). Returns the pieces; [the lobe itself] when the
 * terrain does not reach below its top anywhere.
 */
export function clipLobe(lobe, T) {
  const x0 = lobe.xs[0];
  const x1 = lobe.xs[lobe.xs.length - 1];
  const top = (x) => chainAt(lobe.xs, lobe.top, x);
  const bot = (x) => chainAt(lobe.xs, lobe.bot, x);
  let grid = uniqSorted([...lobe.xs, ...T.map((p) => p[0]).filter((x) => x > x0 && x < x1)]);
  const terr = (x) => profileAt(T, x);
  grid = refine(grid, top, terr);
  if (grid.every((x) => top(x) <= terr(x) + EPS)) return [lobe];

  const cutTop = (x) => Math.min(top(x), terr(x));
  grid = refine(grid, cutTop, bot);
  const pieces = [];
  let cur = null;
  for (let k = 0; k + 1 < grid.length; k++) {
    const xm = (grid[k] + grid[k + 1]) / 2;
    const inside = cutTop(xm) - bot(xm) > EPS;
    if (inside) {
      if (!cur) cur = [grid[k]];
      cur.push(grid[k + 1]);
    } else if (cur) {
      pieces.push(cur);
      cur = null;
    }
  }
  if (cur) pieces.push(cur);
  return pieces.map((xs) => ({
    xs,
    top: xs.map((x) => Math.max(cutTop(x), bot(x))),
    bot: xs.map((x) => bot(x))
  }));
}

/**
 * Make the model's upper boundary follow the terrain.
 *
 * @param {Array<{unitId: string, lobe: {xs, top, bot}, points?: Array}>} lobes  in unit order (top
 *   unit first); `points` (the engine polygon) is passed through for a lobe the terrain leaves intact
 * @param {number[][]} T  effective terrain [[x, z], …] covering [xMin, xMax]
 * @param {number} xMin  first CPT chainage
 * @param {number} xMax  last CPT chainage
 * @returns {{pieces: Array<{unitId, lobe, kind: 'model'|'aanvulling', points: Array|null}>}}
 *   kind 'aanvulling' = the extension of the topmost unit up to the terrain.
 * @throws Error when somewhere between xMin and xMax no unit is left below the terrain
 */
export function followTerrain(lobes, T, xMin, xMax) {
  const clipped = [];
  lobes.forEach(({ unitId, lobe, points }) =>
    clipLobe(lobe, T).forEach((piece) => clipped.push({ unitId, lobe: piece, kind: 'model', points: piece === lobe ? points : null }))
  );

  const terr = (x) => profileAt(T, x);
  const covers = (piece, x) => x >= piece.lobe.xs[0] - EPS && x <= piece.lobe.xs[piece.lobe.xs.length - 1] + EPS;
  const topOf = (piece, x) => chainAt(piece.lobe.xs, piece.lobe.top, x);

  // Grid on [xMin, xMax]: every breakpoint, then every crossing of two piece tops.
  let grid = uniqSorted([
    xMin,
    xMax,
    ...T.map((p) => p[0]),
    ...clipped.flatMap((p) => p.lobe.xs)
  ]).filter((x) => x >= xMin - EPS && x <= xMax + EPS);
  for (let a = 0; a < clipped.length; a++) {
    for (let b = a + 1; b < clipped.length; b++) {
      const pa = clipped[a];
      const pb = clipped[b];
      const extra = [];
      for (let k = 0; k + 1 < grid.length; k++) {
        const xm = (grid[k] + grid[k + 1]) / 2;
        if (!covers(pa, xm) || !covers(pb, xm)) continue;
        const x = crossing(grid[k], grid[k + 1], topOf(pa, grid[k]), topOf(pa, grid[k + 1]), topOf(pb, grid[k]), topOf(pb, grid[k + 1]));
        if (x != null) extra.push(x);
      }
      if (extra.length) grid = uniqSorted([...grid, ...extra]);
    }
  }

  // Owner of the envelope per interval (topmost piece; on a tie the earlier = higher unit).
  const ownerAt = (xm) => {
    let best = null;
    clipped.forEach((p) => {
      if (!covers(p, xm)) return;
      const t = topOf(p, xm);
      if (best === null || t > best.t + EPS) best = { p, t };
    });
    return best;
  };
  const envelope = (x, owner) => topOf(owner, x);

  // Insert envelope/terrain crossings, then collect the gaps.
  const extra = [];
  for (let k = 0; k + 1 < grid.length; k++) {
    const xm = (grid[k] + grid[k + 1]) / 2;
    const o = ownerAt(xm);
    if (!o) continue;
    const x = crossing(grid[k], grid[k + 1], terr(grid[k]), terr(grid[k + 1]), envelope(grid[k], o.p), envelope(grid[k + 1], o.p));
    if (x != null) extra.push(x);
  }
  grid = uniqSorted([...grid, ...extra]);

  const fills = [];
  let cur = null;
  for (let k = 0; k + 1 < grid.length; k++) {
    const xa = grid[k];
    const xb = grid[k + 1];
    const xm = (xa + xb) / 2;
    const o = ownerAt(xm);
    if (!o) {
      throw new Error(
        `tussen ${xa.toFixed(3).replace('.', ',')} en ${xb.toFixed(3).replace('.', ',')} m langs de lijn ligt het terrein onder alle eenheden van het model`
      );
    }
    const gap = terr(xm) - o.t;
    if (gap > EPS) {
      if (cur && cur.owner === o.p && cur.xs[cur.xs.length - 1] === xa) {
        cur.xs.push(xb);
      } else {
        if (cur) fills.push(cur);
        cur = { owner: o.p, xs: [xa, xb] };
      }
    } else if (cur) {
      fills.push(cur);
      cur = null;
    }
  }
  if (cur) fills.push(cur);

  const pieces = [...clipped];
  fills.forEach(({ owner, xs }) => {
    pieces.push({
      unitId: owner.unitId,
      kind: 'aanvulling',
      points: null,
      lobe: { xs, top: xs.map((x) => terr(x)), bot: xs.map((x) => Math.min(topOf(owner, x), terr(x))) }
    });
  });
  return { pieces };
}
