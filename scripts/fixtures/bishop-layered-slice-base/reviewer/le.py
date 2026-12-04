"""Reviewer's own limit-equilibrium calculation (independent of the engine and of the author's lem_check.py).
Statics written from first principles: slices with chord bases (or midpoint-tangent bases, selectable), weights by
Gauss quadrature of the layered column, Bishop from moment equilibrium about the centre, Spencer / Morgenstern-Price
from slice force equilibrium and overall moment equilibrium. Mass slides towards +x."""
import math

GL4 = [(-0.8611363115940526, 0.3478548451374538), (-0.3399810435848563, 0.6521451548625461),
       (0.3399810435848563, 0.6521451548625461), (0.8611363115940526, 0.3478548451374538)]


def interp(pts, x):
    if x <= pts[0][0]:
        return pts[0][1]
    if x >= pts[-1][0]:
        return pts[-1][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= x <= x1 and x1 > x0:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


class Model:
    """columns: list of (xmin, xmax, bands); bands: list of (top, bot, mat) top-down, first band's top follows the
    ground; mats: list of (c, phi_deg, gamma). water: None | ('ru', ru, gamma) | ('line', pts, gw)."""

    def __init__(self, terrain, columns, mats, water=None, loads=(), line_loads=()):
        self.terrain, self.columns, self.mats = terrain, columns, mats
        self.water, self.loads, self.line_loads = water, list(loads), list(line_loads)

    def ground(self, x):
        return interp(self.terrain, x)

    def bands(self, x):
        for xmin, xmax, b in self.columns:
            if xmin <= x < xmax:
                return b
        return self.columns[-1][2]

    def colweight(self, x, yb):
        g = self.ground(x)
        w = 0.0
        for i, (top, bot, m) in enumerate(self.bands(x)):
            t = g if i == 0 else min(top, g)
            b = max(bot, yb)
            if t > b:
                w += (t - b) * self.mats[m][2]
        return w

    def mat_at(self, x, y):
        g = self.ground(x)
        for i, (top, bot, m) in enumerate(self.bands(x)):
            t = g if i == 0 else min(top, g)
            if bot <= y <= t + 1e-12:
                return m
        return self.bands(x)[-1][2]

    def u(self, x, y):
        if self.water is None:
            return 0.0
        if self.water[0] == 'ru':
            return self.water[1] * self.water[2] * max(self.ground(x) - y, 0.0)
        if self.water[0] == 'line':
            return max(interp(self.water[1], x) - y, 0.0) * self.water[2]
        raise ValueError


class Circle:
    def __init__(self, xc, yc, r):
        self.xc, self.yc, self.r = xc, yc, r

    def y(self, x):
        return self.yc - math.sqrt(max(self.r ** 2 - (x - self.xc) ** 2, 0.0))

    def slope(self, x):
        d = x - self.xc
        return d / math.sqrt(max(self.r ** 2 - d * d, 1e-300))


class Poly:
    def __init__(self, pts):
        self.pts = pts

    def y(self, x):
        return interp(self.pts, x)

    def slope(self, x):
        for (x0, y0), (x1, y1) in zip(self.pts, self.pts[1:]):
            if x0 <= x <= x1:
                return (y1 - y0) / (x1 - x0)
        return 0.0


class Spiral:
    """r = r_e exp(k (w - w_e)) about the pole, counter-clockwise from the entry."""

    def __init__(self, pole, entry, k):
        self.p, self.k = pole, k
        self.re = math.hypot(entry[0] - pole[0], entry[1] - pole[1])
        self.we = math.atan2(entry[1] - pole[1], entry[0] - pole[0])
        self.wmax = self.we + math.pi

    def pt(self, w):
        r = self.re * math.exp(self.k * (w - self.we))
        return self.p[0] + r * math.cos(w), self.p[1] + r * math.sin(w)

    def w_at(self, x):
        lo, hi = self.we, self.wmax
        for _ in range(200):
            mid = 0.5 * (lo + hi)
            if self.pt(mid)[0] < x:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi)

    def y(self, x):
        return self.pt(self.w_at(x))[1]

    def slope(self, x):
        w = self.w_at(x)
        r = self.re * math.exp(self.k * (w - self.we))
        dx = self.k * r * math.cos(w) - r * math.sin(w)
        dy = self.k * r * math.sin(w) + r * math.cos(w)
        return dy / dx


def bisect(f, a, b, n=200):
    fa = f(a)
    for _ in range(n):
        m = 0.5 * (a + b)
        fm = f(m)
        if (fm > 0) == (fa > 0):
            a, fa = m, fm
        else:
            b = m
    return 0.5 * (a + b)


def cuts(model, surf, x0, x1, n):
    xs = [x0 + (x1 - x0) * i / n for i in range(n + 1)]
    extra = [p[0] for p in model.terrain]
    extra += [c[0] for c in model.columns] + [c[1] for c in model.columns]
    for a, b, _ in model.loads:
        extra += [a, b]
    if isinstance(surf, Poly):
        extra += [p[0] for p in surf.pts]
    if model.water and model.water[0] == 'line':
        extra += [p[0] for p in model.water[1]]
    # crossings of the surface with layer levels and with the water line: scan and bisect
    levels = set()
    for _, _, bands in model.columns:
        for top, bot, _m in bands:
            levels.update([top, bot])
    levels = [v for v in levels if abs(v) < 1e3]
    m = 4000
    fs = [lambda x, L=L: surf.y(x) - L for L in levels]
    if model.water and model.water[0] == 'line':
        fs.append(lambda x: surf.y(x) - interp(model.water[1], x))
    for f in fs:
        px, pf = x0 + 1e-9, None
        for i in range(m + 1):
            x = x0 + 1e-9 + (x1 - x0 - 2e-9) * i / m
            v = f(x)
            if pf is not None and (v > 0) != (pf > 0):
                extra.append(bisect(f, px, x))
            px, pf = x, v
    xs += [x for x in extra if math.isfinite(x) and x0 + 1e-7 < x < x1 - 1e-7]
    xs.sort()
    out = [xs[0]]
    for x in xs[1:]:
        if x - out[-1] > 1e-7:
            out.append(x)
    return out


def slices(model, surf, x0, x1, n, base='chord', hforce=None):
    """hforce: (H, y) external horizontal force (+x) on the first slice (crack water)."""
    xs = cuts(model, surf, x0, x1, n)
    out = []
    for xl, xr in zip(xs, xs[1:]):
        dx = xr - xl
        xm = 0.5 * (xl + xr)
        W = Wx = U = 0.0
        for g, wt in GL4:
            x = xm + 0.5 * dx * g
            w = model.colweight(x, surf.y(x)) * 0.5 * dx * wt
            W += w
            Wx += w * x
            U += model.u(x, surf.y(x)) * 0.5 * wt
        xw = Wx / W if W > 0 else xm
        V, Vx = W, W * xw
        for a, b, q in model.loads:
            o = min(b, xr) - max(a, xl)
            if o > 0:
                V += q * o
                Vx += q * o * 0.5 * (min(b, xr) + max(a, xl))
        for xp, P in model.line_loads:
            if xl <= xp < xr and x0 < xp:
                V += P
                Vx += P * xp
        xv = Vx / V if V > 0 else xm
        yl, yr = surf.y(xl), surf.y(xr)
        if base == 'chord':
            alpha = math.atan2(yl - yr, dx)
            l = math.hypot(dx, yl - yr)
            bx, by = xm, 0.5 * (yl + yr)
        else:  # tangent at the middle, l = dx / cos(alpha), forces at the curve's midpoint
            alpha = math.atan(-surf.slope(xm))
            l = dx / math.cos(alpha)
            bx, by = xm, surf.y(xm)
        m = model.mat_at(xm, surf.y(xm))
        c, phi = model.mats[m][0], model.mats[m][1]
        out.append(dict(xl=xl, xr=xr, dx=dx, V=V, xv=xv, W=W, alpha=alpha, l=l, bx=bx, by=by, c=c,
                        t=math.tan(math.radians(phi)), U=U * l, H=0.0, yH=0.0, mat=m))
    if hforce:
        out[0]['H'], out[0]['yH'] = hforce
    return out


def ordinary(sl):
    num = sum(s['c'] * s['l'] + (s['V'] * math.cos(s['alpha']) - s['U']) * s['t'] for s in sl)
    den = sum(s['V'] * math.sin(s['alpha']) for s in sl)
    return num / den


def bishop_residual(sl, C, F):
    """Moment about C of every external force on the mass (counter-clockwise positive), N from vertical equilibrium
    without interslice shear."""
    M = 0.0
    for s in sl:
        sa, ca = math.sin(s['alpha']), math.cos(s['alpha'])
        ma = ca + sa * s['t'] / F
        N = (s['V'] - (s['c'] * s['l'] - s['U'] * s['t']) * sa / F) / ma
        S = (s['c'] * s['l'] + (N - s['U']) * s['t']) / F
        fx = N * sa - S * ca
        fy = N * ca + S * sa
        M += (s['xv'] - C[0]) * (-s['V'])
        M += (s['bx'] - C[0]) * fy - (s['by'] - C[1]) * fx
        M += -(s['yH'] - C[1]) * s['H']
    return M


def bishop(sl, C, lo=None, hi=50.0):
    pole = max(-math.tan(s['alpha']) * s['t'] for s in sl)
    lo = max(pole, 0.0) + 1e-9 if lo is None else lo
    return bisect(lambda F: bishop_residual(sl, C, F), lo, hi), pole


def gle_residual(sl, O, F, lam, half_sine):
    x0, x1 = sl[0]['xl'], sl[-1]['xr']
    E = X = 0.0
    M = 0.0
    n = len(sl)
    for i, s in enumerate(sl):
        sa, ca, t = math.sin(s['alpha']), math.cos(s['alpha']), s['t']
        f = (math.sin(math.pi * (s['xr'] - x0) / (x1 - x0)) if half_sine else 1.0) if i < n - 1 else 0.0
        a0 = (s['c'] * s['l'] - s['U'] * t) / F
        ma = ca + sa * t / F
        k = sa - t * ca / F
        # vertical: N ca + S sa - V + XL - XR = 0, XR = lam f ER, X holds XL
        N0 = (s['V'] - X - a0 * sa) / ma
        # N = N0 + (lam f / ma) ER ; ER = EL + H + N k - a0 ca
        ER = (E + s['H'] + N0 * k - a0 * ca) / (1.0 - lam * f * k / ma)
        N = N0 + lam * f * ER / ma
        S = a0 + N * t / F
        fx = N * sa - S * ca
        fy = N * ca + S * sa
        M += (s['xv'] - O[0]) * (-s['V'])
        M += (s['bx'] - O[0]) * fy - (s['by'] - O[1]) * fx
        M += -(s['yH'] - O[1]) * s['H']
        E, X = ER, lam * f * ER
    return E, M


def gle(sl, O, half_sine=False, F0=None, lam0=0.2):
    F = F0 or ordinary(sl) * 1.05
    lam = lam0
    scaleE = sum(abs(s['V']) for s in sl)
    scaleM = scaleE * max(math.hypot(s['bx'] - O[0], s['by'] - O[1]) for s in sl)

    def res(F, lam):
        e, m = gle_residual(sl, O, F, lam, half_sine)
        return e / scaleE, m / scaleM

    for it in range(200):
        r = res(F, lam)
        if max(abs(r[0]), abs(r[1])) < 1e-13:
            break
        h = 1e-7
        rF = res(F + h, lam)
        rL = res(F, lam + h)
        a, b = (rF[0] - r[0]) / h, (rL[0] - r[0]) / h
        c, d = (rF[1] - r[1]) / h, (rL[1] - r[1]) / h
        det = a * d - b * c
        dF = (-r[0] * d + r[1] * b) / det
        dL = (-a * r[1] + c * r[0]) / det
        step = 1.0
        while step > 1e-6:
            Fn, Ln = F + step * dF, lam + step * dL
            if Fn > 0.02:
                rn = res(Fn, Ln)
                if max(abs(rn[0]), abs(rn[1])) < max(abs(r[0]), abs(r[1])) or step < 1e-4:
                    break
            step *= 0.5
        F, lam = Fn, Ln
    r = res(F, lam)
    return F, lam, max(abs(r[0]), abs(r[1]))


def min_m(sl, F, lam=0.0):
    return min(math.cos(s['alpha']) + math.sin(s['alpha']) * s['t'] / F for s in sl)


class ModelSat(Model):
    """mats: (c, phi, gamma, gamma_sat); water ('line', pts, gw): saturated weight below the line."""

    def colweight(self, x, yb):
        g = self.ground(x)
        w = 0.0
        wl = interp(self.water[1], x) if self.water else -1e9
        for i, (top, bot, m) in enumerate(self.bands(x)):
            t = g if i == 0 else min(top, g)
            b = max(bot, yb)
            if t > b:
                wet = max(0.0, min(t, wl) - b)
                w += (t - b - wet) * self.mats[m][2] + wet * self.mats[m][3]
        return w
