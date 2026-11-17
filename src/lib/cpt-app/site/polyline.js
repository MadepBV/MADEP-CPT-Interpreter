// SPDX-License-Identifier: AGPL-3.0-or-later
// @ts-nocheck
//
// site/polyline.js — a section line given as a polyline, and the projection of a point on it.
//
// Conventions (civiel contract §2, "Links en rechts"; `doorsnede` definition):
//   - afstand langs (chainage) counts from the first point, along the polyline, in m;
//   - dwarsafstand is the distance from the point to its nearest point on the polyline, positive
//     LEFT of the line looking in the direction of the line (order of the points), negative right;
//   - no coordinate system is assumed: the line and the points must be in the same plane
//     coordinates, which the caller is responsible for.
//
// Nearest point: over every segment the orthogonal projection clamped to the segment; the
// smallest distance wins, the earlier segment on an exact tie (deterministic). A point beyond the
// first or last point projects on that end point; its |dwarsafstand| is then the straight distance
// to the end point (it contains a component along the line) and `positie` says so.

/** Parse "x1,y1;x2,y2[;…]" into [[x, y], …]. Throws Error with a Dutch message. */
export function parseLine(text) {
  const parts = String(text ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  const pts = parts.map((p, i) => {
    const xy = p.split(',').map((s) => s.trim());
    if (xy.length !== 2 || xy.some((s) => s === '')) throw new Error(`lijnpunt ${i + 1} "${p}" is geen paar x,y`);
    const [x, y] = xy.map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`lijnpunt ${i + 1} "${p}" bevat geen getallen`);
    return [x, y];
  });
  validateLine(pts);
  return pts;
}

export function validateLine(pts) {
  if (!Array.isArray(pts) || pts.length < 2) throw new Error('een doorsnedelijn heeft minstens twee punten');
  for (let i = 1; i < pts.length; i++) {
    if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) === 0) {
      throw new Error(`lijnpunten ${i} en ${i + 1} vallen samen (segment van lengte 0)`);
    }
  }
}

/** Cumulative chainage at every vertex. */
export function vertexChainage(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

export function lineLength(pts) {
  const cum = vertexChainage(pts);
  return cum[cum.length - 1];
}

/**
 * @param {number[][]} pts  polyline [[x, y], …]
 * @param {{x: number, y: number}} p
 * @returns {{afstand_langs: number, dwars: number, afstand: number, segment: number, t: number,
 *            positie: 'binnen'|'voor_begin'|'voorbij_einde'}}
 *   t is the unclamped parameter on the chosen segment.
 */
export function projectOnLine(pts, p) {
  const cum = vertexChainage(pts);
  let best = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = ((p.x - ax) * dx + (p.y - ay) * dy) / len2;
    const tc = Math.min(Math.max(t, 0), 1);
    const cx = ax + tc * dx;
    const cy = ay + tc * dy;
    const dist = Math.hypot(p.x - cx, p.y - cy);
    if (best === null || dist < best.afstand - 1e-12) {
      const cross = dx * (p.y - cy) - dy * (p.x - cx);
      best = {
        afstand: dist,
        dwars: cross < 0 ? -dist : dist,
        afstand_langs: cum[i] + tc * Math.sqrt(len2),
        segment: i,
        t
      };
    }
  }
  const last = pts.length - 2;
  best.positie = best.segment === 0 && best.t < 0 ? 'voor_begin' : best.segment === last && best.t > 1 ? 'voorbij_einde' : 'binnen';
  return best;
}
