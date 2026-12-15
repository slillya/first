#!/usr/bin/env python3
"""Second-author worked examples for list D (milling, spindle, tool deflection,
vacuum hold-down, snap-fit profile).  Standard library only.

Every function computes in SI base units (m, N, Pa, W, rad, s) and converts to
the unit the interface states with the factor written out.
Run:  python3 -I derive.py   -> writes examples.json and left-out.json
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# ---- unit factors (written out, not hidden) --------------------------------
MM = 1.0e-3            # m per mm
MM2 = 1.0e-6           # m2 per mm2
MM3 = 1.0e-9           # m3 per mm3
N_PER_MM2 = 1.0e6      # Pa per N/mm2
KPA = 1.0e3            # Pa per kPa
KW = 1.0e3             # W per kW
MIN = 60.0             # s per min
RPM = 2.0 * math.pi / 60.0   # rad/s per rpm
M_PER_MIN = 1.0 / 60.0       # (m/s) per (m/min)

EXAMPLES = []
CROSSCHECKS = []


def add(id_, case, args, expect, tol, basis, conf, check, derivation, note=""):
    EXAMPLES.append({"id": id_, "case": case, "args": args, "expect": expect,
                     "tolerance": tol, "basis": basis, "confidence": conf,
                     "summaryCheck": check, "derivation": derivation,
                     "note": note})


# =============================================================================
# helpers
# =============================================================================
def simpson(f, a, b, n=4000):
    if n % 2:
        n += 1
    h = (b - a) / n
    s = f(a) + f(b)
    for i in range(1, n):
        s += (4 if i % 2 else 2) * f(a + i * h)
    return s * h / 3.0


def chip_angle(ae, D):
    """Engagement (exit) angle phi_e of a cut lying against one side:
    R - R cos(phi_e) = ae  ->  cos(phi_e) = 1 - 2 ae / D."""
    return math.acos(1.0 - 2.0 * ae / D)


def chip_circular(fz, ae, D):
    """Largest chip, circular tooth paths: h(phi) = fz sin(phi) (component of the
    feed along the tool radius), largest at phi_e if phi_e <= 90 deg, else at 90.
    Returns (h, phi_at_max, neglected)."""
    pe = chip_angle(ae, D)
    phi = min(pe, math.pi / 2)
    h = fz * math.sin(phi)
    # second-order term of the shifted-circle chip (see derive notes):
    # h = fz sin + R - sqrt(R^2 - fz^2 cos^2) = fz sin [1 + (fz/D) cos^2/sin + ...]
    # at phi = 90 deg (ae >= D/2) cos = 0 exactly: write the term as 0
    negl = 0.0 if pe >= math.pi / 2 else (fz / D) * math.cos(phi) ** 2 / math.sin(phi)
    return h, phi, negl


# =============================================================================
# 1. snapfit.strainForProfile
# =============================================================================
def snap_solve(stations, y_mm):
    """Virtual work (unit load at the tip) for a cantilever, rigid root at s=0:
        y = F/E * int_0^L (L-x)^2 / I(x) dx,  I = b t^3 / 12
    Outer-fibre strain: eps = M c /(E I) = F (L-x) (t/2) / (E I) = 6 F (L-x)/(E b t^2).
    Eliminating F/E:  eps(x) = y * 6 (L-x)/(b t^2) / J,  J = int 12 (L-x)^2/(b t^3) dx.
    Work in metres; strain is dimensionless."""
    st = [(s * MM, t * MM, b * MM) for s, t, b in
          ((d["s"], d["t"], d["b"]) for d in stations)]
    L = st[-1][0]
    y = y_mm * MM

    def tb(x):
        for (s0, t0, b0), (s1, t1, b1) in zip(st[:-1], st[1:]):
            if s0 <= x <= s1:
                u = (x - s0) / (s1 - s0)
                return t0 + u * (t1 - t0), b0 + u * (b1 - b0)
        raise ValueError(x)

    J = 0.0
    for (s0, t0, b0), (s1, t1, b1) in zip(st[:-1], st[1:]):
        def g(x, s0=s0, s1=s1, t0=t0, t1=t1, b0=b0, b1=b1):
            u = (x - s0) / (s1 - s0)
            t = t0 + u * (t1 - t0)
            b = b0 + u * (b1 - b0)
            return 12.0 * (L - x) ** 2 / (b * t ** 3)
        J += simpson(g, s0, s1, 20000)
    FE = y / J                                   # F/E in m^2

    def eps(x):
        t, b = tb(x)
        return FE * 6.0 * (L - x) / (b * t * t)

    # largest strain: dense scan per segment, then golden refinement
    best_x, best_e = 0.0, eps(0.0)
    for (s0, _, _), (s1, _, _) in zip(st[:-1], st[1:]):
        n = 4000
        xs = [s0 + (s1 - s0) * i / n for i in range(n + 1)]
        es = [eps(x) for x in xs]
        k = max(range(n + 1), key=lambda i: es[i])
        a, c = xs[max(k - 1, 0)], xs[min(k + 1, n)]
        gr = (math.sqrt(5) - 1) / 2
        for _ in range(200):
            x1 = c - gr * (c - a)
            x2 = a + gr * (c - a)
            if eps(x1) > eps(x2):
                c = x2
            else:
                a = x1
        for xc in (xs[k], 0.5 * (a + c)):
            if eps(xc) > best_e * (1 + 1e-15):
                best_x, best_e = xc, eps(xc)
    e_root = eps(0.0)
    t_root = st[0][1]
    C = y * t_root / (e_root * L * L)
    return {"strainMax": best_e, "sMax": best_x / MM, "strainRoot": e_root,
            "C": C, "L": L / MM}, FE, tb, L, eps


def snap_ode_tip(stations, FE):
    """Second way: integrate v'' = M/(EI) = (F/E)(L-x)/I(x) from the rigid root
    (v = v' = 0) with fine steps (trapezoid on slope, then on deflection)."""
    st = [(d["s"] * MM, d["t"] * MM, d["b"] * MM) for d in stations]
    L = st[-1][0]
    n = 200000
    dx = L / n

    def I(x):
        for (s0, t0, b0), (s1, t1, b1) in zip(st[:-1], st[1:]):
            if s0 <= x <= s1:
                u = (x - s0) / (s1 - s0)
                t = t0 + u * (t1 - t0)
                b = b0 + u * (b1 - b0)
                return b * t ** 3 / 12.0
    slope = 0.0
    v = 0.0
    k_prev = FE * L / I(0.0)
    for i in range(1, n + 1):
        x = i * dx
        k = FE * (L - x) / I(x)
        slope_new = slope + 0.5 * (k + k_prev) * dx
        v += 0.5 * (slope + slope_new) * dx
        slope, k_prev = slope_new, k
    return v / MM


def ex_snapfit():
    ID = "snapfit.strainForProfile"
    base = ("textbook formula: Euler-Bernoulli cantilever, unit-load (virtual work) "
            "deflection with I = b t^3/12")

    # (a) constant section
    S = [{"s": 0, "t": 2.2, "b": 7.0}, {"s": 16.5, "t": 2.2, "b": 7.0}]
    y = 1.35
    r, *_ = snap_solve(S, y)
    eps_closed = 1.5 * y * 2.2 / 16.5 ** 2      # eps = 3 y t / (2 L^2)
    assert abs(r["strainRoot"] / eps_closed - 1) < 1e-9
    add(ID, "constant section", {"stations": S, "y": y},
        {"strainMax": r["strainRoot"], "sMax": 0.0, "strainRoot": r["strainRoot"],
         "C": 2.0 / 3.0, "L": 16.5}, 1e-6, base, "sure", "agrees",
        "y = F L^3/(3EI); eps_root = F L t/(2EI) -> eps = 3 y t/(2 L^2) = "
        "1.5*1.35*2.2/16.5^2 = %.7g; C = 2/3 exactly; strain falls linearly to 0 at "
        "the tip so the largest is at the root (sMax = 0)." % eps_closed,
        "sMax = 0: strain is largest at the root (strictly decreasing along the arm).")

    # (b) thickness taper, t_L > t_0/2 -> max at root
    S = [{"s": 0, "t": 2.6, "b": 8.0}, {"s": 18, "t": 1.6, "b": 8.0}]
    y = 2.1
    r, *_ = snap_solve(S, y)
    add(ID, "thickness taper (max at root)", {"stations": S, "y": y},
        {k: r[k] for k in ("strainMax", "sMax", "strainRoot", "C", "L")},
        1e-6, base, "sure", "agrees",
        "J = int_0^18 12 (18-x)^2/(b t(x)^3) dx with t = 2.6 - x/18 mm, b = 8 mm; "
        "F/E = y/J; eps(x) = (F/E) 6 (L-x)/(b t^2). d/dx[(L-x)/t^2] < 0 everywhere since "
        "t_L = 1.6 > t_0/2 = 1.3, so the max is at the root. C = %.6f (> 2/3: the taper "
        "makes the arm more flexible for the same root strain)." % r["C"],
        "")

    # (c) width taper
    S = [{"s": 0, "t": 2.0, "b": 9.0}, {"s": 15, "t": 2.0, "b": 4.5}]
    y = 1.6
    r, *_ = snap_solve(S, y)
    # closed form: b = b0(1 - q x/L), q = 0.5; J = 12/(b0 t^3) int (L-x)^2/(1-qx/L) dx
    b0, q, L, t = 9.0, 0.5, 15.0, 2.0
    # substitute u = x/L: int_0^1 (1-u)^2/(1-q u) du, analytic:
    #   (1-u) = (1-qu)/q - (1-q)/q  ... evaluated numerically-exactly below
    # exact: with w = 1-qu, u = (1-w)/q:
    # (1-u) = (q-1+w)/q -> (1-u)^2 = ((q-1)^2 + 2(q-1)w + w^2)/q^2
    # int (1-u)^2/w du, du = -dw/q, w from 1 to 1-q:
    w1 = 1 - q
    Iu = (1 / q ** 3) * ((q - 1) ** 2 * math.log(1 / w1) + 2 * (q - 1) * (1 - w1)
                          + (1 - w1 ** 2) / 2)
    J = 12 / (b0 * t ** 3) * L ** 3 * Iu        # mm^-1 units in mm
    eps_root = y * 6 * L / (b0 * t * t) / J
    assert abs(eps_root / r["strainRoot"] - 1) < 1e-8, (eps_root, r["strainRoot"])
    add(ID, "width taper", {"stations": S, "y": y},
        {k: r[k] for k in ("strainMax", "sMax", "strainRoot", "C", "L")},
        1e-6, base, "sure", "agrees",
        "b = 9(1 - x/30) mm, t = 2 mm. J = 12 L^3/(b0 t^3) int_0^1 (1-u)^2/(1-qu) du, "
        "q = 0.5, integral = [(q-1)^2 ln(1/(1-q)) + 2(q-1)q + (1-(1-q)^2)/2]/q^3 = %.8f; "
        "eps_root = 6 y L/(b0 t^2 J) = %.7g (closed form = quadrature). (L-x)/b(x) "
        "decreases unless b_L = 0, so the max is at the root." % (Iu, eps_root), "")

    # (d) four stations
    S = [{"s": 0, "t": 2.8, "b": 7.5}, {"s": 5, "t": 2.3, "b": 7.0},
         {"s": 12, "t": 1.9, "b": 6.2}, {"s": 20, "t": 1.7, "b": 5.5}]
    y = 2.4
    r, FE, tb, L, eps = snap_solve(S, y)
    v_ode = snap_ode_tip(S, FE)
    CROSSCHECKS.append("snapfit 4-station profile: tip deflection from F/E found by "
                       "virtual work, re-integrated as v''=M/EI (double integration): "
                       "%.9f mm vs y = %.9f mm (rel %.1e)" % (v_ode, y, v_ode / y - 1))
    add(ID, "profile of four stations", {"stations": S, "y": y},
        {k: r[k] for k in ("strainMax", "sMax", "strainRoot", "C", "L")},
        1e-6, base, "sure", "agrees",
        "Piecewise-linear t and b; J = sum over 3 segments of int 12 (L-x)^2/(b t^3) dx "
        "(Simpson, 20000 panels per segment, exact to ~1e-13). F/E = y/J; "
        "eps(x) = (F/E) 6 (L-x)/(b t^2), max by scan + golden search: at s = %.4f mm. "
        "Checked: double integration of v'' = M/EI with this F/E returns y." % r["sMax"],
        "Largest strain here is at the root.")

    # (e) smooth interior maximum: single linear thickness taper with t_L < t_0/2
    S = [{"s": 0, "t": 3.2, "b": 6.0}, {"s": 21, "t": 1.1, "b": 6.0}]
    y = 1.9
    r, FE, tb, L, eps = snap_solve(S, y)
    # analytic location: d/dx[(L-x)/t^2] = 0 with t = t0 - a x -> t = 2 a (L-x)
    # -> x* = 2L - t0/a = 42 - 32 = 10 mm
    xs = 2 * 21 - 3.2 / ((3.2 - 1.1) / 21)
    assert abs(r["sMax"] - xs) < 1e-5, (r["sMax"], xs)
    v_ode = snap_ode_tip(S, FE)
    CROSSCHECKS.append("snapfit interior-max taper: sMax analytic x* = 2L - t0/a = %.6f mm "
                       "vs numeric search %.6f mm; tip deflection by ODE %.9f vs y %.9f"
                       % (xs, r["sMax"], v_ode, y))
    add(ID, "max strain not at root (smooth, inside a segment)",
        {"stations": S, "y": y},
        {"strainMax": r["strainMax"], "sMax": xs, "strainRoot": r["strainRoot"],
         "C": r["C"], "L": 21.0}, 1e-5, base, "sure", "agrees",
        "t = t0 - a x, a = 0.1, b const: eps ~ (L-x)/t^2; d/dx = [-t + 2a(L-x)]/t^3 = 0 "
        "-> t = 2a(L-x) -> x* = 2L - t0/a = 10 mm (t = 2.2 mm). Second derivative < 0, "
        "eps(10)/eps(0) = (11/2.2^2)/(21/3.2^2) = %.5f > 1. Any linear thickness taper "
        "with t_L < t_0/2 peaks inside the arm." % ((11 / 2.2 ** 2) / (21 / 3.2 ** 2)),
        "Largest strain at s = 10 mm, not at the root (proved analytically above). "
        "Tolerance 1e-5 because sMax is the location of a smooth maximum (a numerical "
        "search is flat there); strainMax itself is good to 1e-9.")

    # (f) maximum at an interior station (kink of the profile)
    S = [{"s": 0, "t": 3.0, "b": 6.0}, {"s": 6, "t": 1.5, "b": 6.0},
         {"s": 20, "t": 1.4, "b": 5.0}]
    y = 1.2
    r, FE, tb, L, eps = snap_solve(S, y)
    assert abs(r["sMax"] - 6.0) < 1e-6, r["sMax"]
    add(ID, "max strain at an interior station (kink)", {"stations": S, "y": y},
        {"strainMax": r["strainMax"], "sMax": 6.0, "strainRoot": r["strainRoot"],
         "C": r["C"], "L": 20.0}, 1e-6, base, "sure", "agrees",
        "eps ~ (L-x)/(b t^2). Segment 1 (t 3->1.5, b 6): x* = 2L - t0/a = 40 - 12 = 28 > 6 "
        "so (L-x)/t^2 rises all along it. Segment 2 (t 1.5->1.4, b 6->5): "
        "d/dx ln[(L-x)/(b t^2)] = -1/(L-x) + (1/14)/b + 2(0.1/14)/t <= -1/14 + 1/70 + 1/105 "
        "< 0, so it falls. Max at the station s = 6: eps(6)/eps(0) = (14/(6*2.25))/(20/(6*9)) "
        "= %.4f." % ((14 / (6 * 2.25)) / (20 / (6 * 9))),
        "Largest strain exactly at the station s = 6 mm (a corner of the profile).")


# =============================================================================
# 2. cutting.maxChipThickness  (+ exact trochoidal path)
# =============================================================================
def chip_exact(fz, ae, D, z, mode):
    """Exact tooth path: the tool advances while it turns.  Tool centre at
    (f_r*theta, 0), f_r = z fz/(2 pi) per radian; tooth tip at angle phi measured
    from the -y axis toward the feed (+x): u = (sin phi, -cos phi).
    Up milling: phi = +theta (thin -> thick); climb: phi = -theta.
    The previous tooth passed each angle 1/z rev earlier, so its path is this one
    shifted by -fz in x (exact for a trochoid).  The finished wall is at y = -R, the
    stock edge at y = -R + ae.  Chip thickness = length of the radial segment
    (from the current centre through the tip) that lies in uncut material:
    from max(rho_prev, rho_stock) to R.  Largest over phi."""
    R = D / 2
    s = 1.0 if mode == "up" else -1.0
    fr = z * fz / (2 * math.pi)

    def rho_prev(phi):
        # g(p) = 0: Q(p) - C parallel to u, Q(p) previous-path point at tooth angle p
        def g(p):
            return -(fr * s * (p - phi) - fz) * math.cos(phi) + R * math.sin(phi - p)
        a, b = phi - 0.6, phi + 0.6
        ga = g(a)
        for _ in range(200):
            m = 0.5 * (a + b)
            gm = g(m)
            if (gm > 0) == (ga > 0):
                a, ga = m, gm
            else:
                b = m
        p = 0.5 * (a + b)
        qx = fr * s * p - fz + R * math.sin(p)
        qy = -R * math.cos(p)
        cx = fr * s * phi
        return (qx - cx) * math.sin(phi) + qy * (-math.cos(phi))

    def h(phi):
        rs = (R - ae) / math.cos(phi) if math.cos(phi) > 0 else float("inf")
        return R - max(rho_prev(phi), rs)

    pe = chip_angle(ae, D)
    # dense scan, then refine
    n = 4000
    best = max(range(1, n + 1), key=lambda i: h(pe * i / n))
    a, b = pe * (best - 1) / n, pe * min(best + 1, n) / n
    gr = (math.sqrt(5) - 1) / 2
    for _ in range(120):
        x1 = b - gr * (b - a)
        x2 = a + gr * (b - a)
        if h(x1) > h(x2):
            b = x2
        else:
            a = x1
    return h(0.5 * (a + b))


def ex_maxchip():
    ID = "cutting.maxChipThickness"
    basis = "derived"

    # narrow cut
    fz, ae, D = 0.12, 1.5, 12.0
    h, phi, ng = chip_circular(fz, ae, D)
    hs = 2 * fz * math.sqrt((ae / D) * (1 - ae / D))
    assert abs(h / hs - 1) < 1e-12
    # cross-check: intersection of two circles (current, previous shifted by fz)
    R = D / 2
    h_circ = fz * math.sin(phi) + R - math.sqrt(R * R - (fz * math.cos(phi)) ** 2)
    CROSSCHECKS.append("chip thickness 0.12/1.5/12: formula %.8f mm; radial gap between "
                       "two circles offset by fz at the exit angle %.8f mm -> ratio-1 = %.6f "
                       "vs neglected %.6f (first-order term confirmed)"
                       % (h, h_circ, h_circ / h - 1, ng))
    add(ID, "narrow cut (ae < D/2)", {"fz": fz, "ae": ae, "D": D},
        {"value": h, "neglected": ng}, 1e-6, basis, "sure", "agrees",
        "Circular paths: h(phi) = fz sin(phi); the cut against one side spans phi = 0 .. "
        "phi_e, cos(phi_e) = 1 - 2ae/D = 0.75; sin = 2 sqrt(a(1-a)) = 0.661438 -> "
        "h = %.7f mm. Previous path = circle shifted by fz: h = fz sin + R - sqrt(R^2 - "
        "fz^2 cos^2) = fz sin[1 + (fz/D) cos^2/sin + ...]: neglected = 0.01*0.5625/0.661438 "
        "= %.7f." % (h, ng), "")

    # wide cut
    fz, ae, D = 0.085, 7.5, 10.0
    h, phi, ng = chip_circular(fz, ae, D)
    add(ID, "wide cut (ae > D/2)", {"fz": fz, "ae": ae, "D": D},
        {"value": fz, "neglected": 0.0}, 1e-6, basis, "sure", "agrees",
        "ae/D = 0.75 >= 1/2: the tooth passes phi = 90 deg (radius along the feed) inside "
        "the cut, where h = fz sin 90 = fz = 0.085 mm. At phi = 90 deg cos = 0 so the "
        "neglected term (fz/D) cos^2/sin is 0 (the shifted-circle gap is exactly fz there).",
        "neglected expected exactly 0 (absolute check). If the code reports the term at the "
        "exit angle instead (cos(phi_e) = -0.5, sin = 0.866: 0.085/10*0.25/0.866 = 0.00245) "
        "that is a different definition, not the location of the largest chip.")

    # slot
    fz, ae, D = 0.07, 16.0, 16.0
    add(ID, "slot (ae = D)", {"fz": fz, "ae": ae, "D": D},
        {"value": fz, "neglected": 0.0}, 1e-6, basis, "sure", "agrees",
        "phi_e = 180 deg; largest chip at 90 deg: h = fz = 0.07 mm; neglected 0.", "")

    # case to be compared with the exact tooth path
    fz, ae, D = 0.15, 0.4, 6.0
    h, phi, ng = chip_circular(fz, ae, D)
    ex = {}
    for z in (1, 2, 3):
        for mode in ("up", "climb"):
            ex[(z, mode)] = chip_exact(fz, ae, D, z, mode)
    lines = ["z=%d %s: %.6f mm (%+.2f%%, %.2f x neglected)" %
             (z, m, ex[(z, m)], 100 * (ex[(z, m)] / h - 1), (ex[(z, m)] / h - 1) / ng)
             for (z, m) in sorted(ex)]
    global EXACT_CHIP_LINES
    EXACT_CHIP_LINES = lines
    add(ID, "narrow cut, large fz/D (compared with exact tooth path)",
        {"fz": fz, "ae": ae, "D": D},
        {"value": h, "neglected": ng}, 1e-6, basis, "sure", "agrees",
        "Formula: a = 0.0666667, sin(phi_e) = 2 sqrt(a(1-a)) = %.6f, h = %.7f mm; "
        "cos(phi_e) = %.6f, neglected = (0.15/6) cos^2/sin = %.6f. Exact trochoid "
        "(radial thickness in uncut stock, previous tooth path = own path shifted by fz): "
        "%s." % (math.sin(phi), h, math.cos(phi), ng, "; ".join(lines)),
        "Exact-path values are not expected results (the interface has no z or "
        "direction); they test the summary's error claims. Up milling: the clip of the "
        "chip by the stock edge removes ~2 x neglected and the trochoid more; climb milling "
        "the two nearly cancel.")


# =============================================================================
# 3. cutting.feedPerToothForChipThickness
# =============================================================================
def ex_feedfor():
    ID = "cutting.feedPerToothForChipThickness"
    h, ae, D = 0.05, 2.2, 16.0
    a = ae / D
    fz = h / (2 * math.sqrt(a * (1 - a)))
    _, phi, ng = chip_circular(fz, ae, D)
    hb, _, _ = chip_circular(fz, ae, D)
    assert abs(hb / h - 1) < 1e-12
    add(ID, "narrow cut (ae < D/2)", {"h": h, "ae": ae, "D": D},
        {"value": fz, "neglected": ng}, 1e-6, "derived", "sure", "agrees",
        "Invert h = 2 fz sqrt(a(1-a)), a = 2.2/16 = 0.1375: sqrt(a(1-a)) = %.7f, "
        "fz = 0.05/(2*that) = %.7f mm. Neglected at this fz: (fz/D) cos^2/sin with "
        "cos = 1-2a = 0.725, sin = %.6f -> %.7f. Round trip h(fz) = 0.05 checked."
        % (math.sqrt(a * (1 - a)), fz, math.sin(phi), ng), "")
    h, ae, D = 0.04, 5.5, 8.0
    add(ID, "wide cut (ae > D/2)", {"h": h, "ae": ae, "D": D},
        {"value": h, "neglected": 0.0}, 1e-6, "derived", "sure", "agrees",
        "ae/D = 0.6875 >= 1/2: largest chip = fz, so fz = h = 0.04 mm; at phi = 90 deg "
        "the neglected term is 0.", "neglected expected exactly 0 (absolute).")


# =============================================================================
# 4. cutting.spindlePowerAvailable
# =============================================================================
def spindle_power(Pr_kW, n, nr, nmin=None, nb=None):
    """Constant torque: T = P_rated/omega_ref is the torque limit, so P = T omega
    grows linearly with speed up to the reference speed (n_rated, or the base speed);
    above the base speed the power limit P_rated holds (constant power)."""
    Pr = Pr_kW * KW
    if nmin is not None:
        assert n >= nmin
    assert n <= nr
    ref = nb if nb is not None else nr
    T = Pr / (ref * RPM)                    # N.m, torque limit
    P = T * (n * RPM) if n < ref else Pr     # W
    return P / KW, T


def ex_spindle():
    ID = "cutting.spindlePowerAvailable"
    P, T = spindle_power(5.5, 9000, 24000)
    add(ID, "constant torque, no base speed", {"ratedPowerKw": 5.5, "n": 9000,
        "ratedSpeedRpm": 24000}, {"value": P}, 1e-6, "derived", "sure", "agrees",
        "T = 5500 W/(24000*2pi/60 rad/s) = %.5f N.m; P = T*omega(9000 rpm) = "
        "5.5*9000/24000 = %.6f kW." % (T, P), "")
    P, T = spindle_power(3.7, 15500, 30000, nmin=6000)
    add(ID, "constant torque with minSpeedRpm (n above it)", {"ratedPowerKw": 3.7,
        "n": 15500, "ratedSpeedRpm": 30000, "minSpeedRpm": 6000}, {"value": P}, 1e-6,
        "derived", "sure", "agrees",
        "minSpeedRpm only bounds the range; P = 3.7*15500/30000 = %.6f kW." % P, "")
    P, T = spindle_power(7.5, 5200, 18000, nb=8000)
    P2, _ = spindle_power(7.5, 8000 * (1 - 1e-12), 18000, nb=8000)
    CROSSCHECKS.append("spindle base speed: power just below base %.9f kW = rated 7.5 kW "
                       "(continuity of the torque/power curve at n_base)" % P2)
    add(ID, "base speed, n below it (constant torque)", {"ratedPowerKw": 7.5, "n": 5200,
        "ratedSpeedRpm": 18000, "baseSpeedRpm": 8000}, {"value": P}, 1e-6, "derived",
        "sure", "agrees",
        "Torque limit T = 7500/(8000*2pi/60) = %.4f N.m; P = T omega = 7.5*5200/8000 = "
        "%.6f kW. Continuous with 7.5 kW at n = 8000." % (T, P), "")
    P, T = spindle_power(7.5, 12500, 18000, nb=8000)
    add(ID, "base speed, n above it (constant power)", {"ratedPowerKw": 7.5, "n": 12500,
        "ratedSpeedRpm": 18000, "baseSpeedRpm": 8000}, {"value": P}, 1e-6, "derived",
        "sure", "agrees", "8000 <= n = 12500 <= 18000: constant power, P = 7.5 kW.", "")
    P, T = spindle_power(11.0, 2700, 12000, nmin=1500, nb=4500)
    add(ID, "base speed and minSpeedRpm, n between", {"ratedPowerKw": 11.0, "n": 2700,
        "ratedSpeedRpm": 12000, "minSpeedRpm": 1500, "baseSpeedRpm": 4500},
        {"value": P}, 1e-6, "derived", "sure", "agrees",
        "1500 <= 2700 < 4500: P = 11*2700/4500 = %.6f kW." % P, "")


# =============================================================================
# 5. cutting.toolDeflection
# =============================================================================
def deflection(F, L_mm, E_Nmm2, D_mm, core=0.8, Lf_mm=None, ds_mm=None, c_mm=0.0):
    """Virtual work, unit load at the tip, x from the tip:
        delta = (F/E) int_0^{L+c} x^2 / I(x) dx,  I = pi d^4/64
    Segments: 0..Lf core diameter core*D; Lf..L shank ds (default D);
    L..L+c clamp allowance at the clamp diameter (ds, or D).
        delta = F/(3E) [Lf^3/I1 + (L^3 - Lf^3)/I2 + ((L+c)^3 - L^3)/I3]"""
    F = F
    E = E_Nmm2 * N_PER_MM2
    L = L_mm * MM
    Lf = (Lf_mm if Lf_mm is not None else L_mm) * MM
    d1 = core * D_mm * MM
    d2 = (ds_mm if ds_mm is not None else D_mm) * MM
    c = c_mm * MM
    I = lambda d: math.pi * d ** 4 / 64.0
    dl = F / (3 * E) * (Lf ** 3 / I(d1) + (L ** 3 - Lf ** 3) / I(d2)
                        + ((L + c) ** 3 - L ** 3) / I(d2))
    return dl / MM


def deflection_ode(F, L_mm, E_Nmm2, D_mm, core, Lf_mm, ds_mm, c_mm):
    """Second way: integrate w'' = M/(EI) from the effective clamp (w = w' = 0)."""
    E = E_Nmm2 * N_PER_MM2
    Ltot = (L_mm + c_mm) * MM
    n = 400000
    dx = Ltot / n

    def EI(xc):     # xc from the clamp
        xt = Ltot - xc  # distance from the tip
        d = core * D_mm if xt <= Lf_mm * MM else ds_mm
        return E * math.pi * (d * MM) ** 4 / 64.0
    s = w = 0.0
    for i in range(n):
        xm = (i + 0.5) * dx
        k = F * (Ltot - xm) / EI(xm)
        w += s * dx + 0.5 * k * dx * dx
        s += k * dx
    return w / MM


def ex_deflection():
    ID = "cutting.toolDeflection"
    base = "textbook formula: cantilever tip load, stepped section by unit-load method"
    v = deflection(180, 35, 600000, 10)
    I = math.pi * 8 ** 4 / 64
    add(ID, "plain tool, default core ratio", {"force": 180, "overhang": 35,
        "elasticModulus": 600000, "diameter": 10}, {"value": v}, 1e-6, base, "sure",
        "agrees",
        "Whole overhang at d = 0.8*10 = 8 mm: I = pi 8^4/64 = %.4f mm^4; "
        "delta = F L^3/(3EI) = 180*35^3/(3*600000*%.4f) = %.6f mm." % (I, I, v), "")
    v = deflection(95, 28, 610000, 6, core=0.72)
    add(ID, "plain tool, coreRatio 0.72", {"force": 95, "overhang": 28,
        "elasticModulus": 610000, "diameter": 6, "coreRatio": 0.72}, {"value": v}, 1e-6,
        base, "sure", "agrees",
        "d = 4.32 mm, I = pi d^4/64; delta = 95*28^3/(3*610000*I) = %.6f mm." % v, "")
    v = deflection(240, 42, 210000, 12, core=0.78, Lf_mm=26, ds_mm=11)
    vo = deflection_ode(240, 42, 210000, 12, 0.78, 26, 11, 0)
    CROSSCHECKS.append("stepped tool 240 N/42/26/12/11: unit-load %.7f mm vs double "
                       "integration of w''=M/EI %.7f mm" % (v, vo))
    add(ID, "stepped tool (fluteLength, shankDiameter)", {"force": 240, "overhang": 42,
        "elasticModulus": 210000, "diameter": 12, "coreRatio": 0.78, "fluteLength": 26,
        "shankDiameter": 11}, {"value": v}, 1e-6, base, "sure", "agrees",
        "x from the tip: 0..26 at d1 = 9.36 mm, 26..42 at d2 = 11 mm. delta = F/(3E) "
        "[26^3/I1 + (42^3 - 26^3)/I2] = %.6f mm (double integration gives the same)." % v,
        "")
    v = deflection(150, 38, 600000, 10, Lf_mm=22, c_mm=4.0)
    vo = deflection_ode(150, 38, 600000, 10, 0.8, 22, 10, 4.0)
    add(ID, "stepped, clamp allowance, shank = D by default", {"force": 150,
        "overhang": 38, "elasticModulus": 600000, "diameter": 10, "fluteLength": 22,
        "clampAllowance": 4.0}, {"value": v}, 1e-6, base, "sure", "agrees",
        "Beam length 38 + 4 = 42 mm from tip to effective fixed end: 0..22 at 8 mm "
        "(default core 0.8), 22..42 at the shank = D = 10 mm. delta = F/(3E)[22^3/I(8) + "
        "(42^3 - 22^3)/I(10)] = %.6f mm (ODE %.6f)." % (v, vo),
        "Clamp allowance taken at the shank diameter (here D, no shankDiameter given), as "
        "the clamp limit text implies.")


# =============================================================================
# 6. cutting.vacuumLiftingHoldDown
# =============================================================================
def ex_vacuum():
    ID = "cutting.vacuumLiftingHoldDown"
    for case, p, A, sf, pull in (("holds (ratio > 1)", 72.5, 18500, 1.6, 310.0),
                                 ("lifts (ratio < 1)", 38.0, 4200, 2.5, 95.0)):
        cap = p * KPA * A * MM2 / sf      # N
        CROSSCHECKS_V = cap
        add(ID, case, {"effectiveVacuumKpa": p, "sealedAreaMm2": A, "safetyFactor": sf,
            "axialPull": pull}, {"capacity": cap, "ratio": cap / pull}, 1e-6,
            "definition", "sure", "agrees",
            "Pressure difference x area: F = (%g e3 Pa)(%g e-6 m^2)/%g = %.5f N; "
            "ratio = %.5f/%g = %.6f." % (p, A, sf, cap, cap, pull, cap / pull), "")
    CROSSCHECKS.append("vacuum: kPa x mm^2 = 1e3 Pa x 1e-6 m^2 = 1e-3 N, so 72.5*18500/1.6 "
                       "*1e-3 = %.5f N agrees with SI evaluation" % (72.5 * 18500 / 1.6e3))


# =============================================================================
# 7. cutting.peakToothForce
# =============================================================================
def teeth_sim(z, ae, D, n=200000):
    """Count teeth inside the engagement arc [0, phi_e] over a revolution."""
    pe = chip_angle(ae, D)
    tot = 0
    mx = 0
    for i in range(n):
        th = 2 * math.pi * (i + 0.5) / n
        c = sum(1 for k in range(z) if ((th + 2 * math.pi * k / z) % (2 * math.pi)) < pe)
        tot += c
        mx = max(mx, c)
    return tot / n, mx


def peak(fz, ae, D, ap, z, ratio, kc=None, kc1=None, mc=None, helix=None, runout=None):
    """Interface (D2) definitions.
    Without runout: h = fz s, s = thinning factor at (ae, D) (1 if ae >= D/2).
    With runout r (TIR): h = min(fz s + r, z fz s'), s' at (ae + r, D + 2r).
    kc = kc1 h^-mc (h in mm) if kc not given; Ft = kc ap h; Fr = ratio Ft;
    resultant = Ft sqrt(1+ratio^2); teethInCut = z phi_e/(2 pi) nominal;
    maxTeethInCut = ceil(z phi_P/(2 pi)), phi_P = arc of the prominent tooth
    (cos phi_P = 1 - 2(ae+r)/(D+2r)) with runout, else the nominal arc.
    axial = Ft tan(helix); bounds = value x maxTeethInCut.

    Own derivation (circular paths, first order in fz/D and r/D): the prominent
    tooth P (radius R+r) follows the least prominent Q (radius R, centre fz
    behind) in the worst order.  Along P's radius at angle phi the uncut stock
    lies outside Q's surface (gap r + fz sin phi), outside P's own surface one
    revolution earlier (gap z fz sin phi) and inside the stock edge
    (gap R + r - (R - ae)/cos phi).  The chip is the least of the three; the
    first two rise with phi and the third falls, so the largest chip is
    min(A(phi1), B(phi2)) at their crossings with the third: phi1 ~ Q's exit
    angle (sin = s), phi2 = P's exit angle, cos = (R-ae)/(R+r) (sin = s').
    -> h = min(fz s + r, z fz s'): the interface formula."""
    def thin(a_, D_):
        q = a_ / D_
        return 1.0 if q >= 0.5 else 2 * math.sqrt(q * (1 - q))
    s = thin(ae, D)
    if runout is None or z == 1:   # one flute: no difference of tooth radii, no effect
        h = fz * s
        arc = chip_angle(ae, D)
    else:
        sp = thin(ae + runout, D + 2 * runout)
        h = min(fz * s + runout, z * fz * sp)
        arc = chip_angle(ae + runout, D + 2 * runout)
    k = kc if kc is not None else kc1 * h ** (-mc)
    Ft = k * N_PER_MM2 * (ap * MM) * (h * MM)     # N
    Fr = ratio * Ft
    Fres = math.hypot(Ft, Fr)
    tic = z * chip_angle(ae, D) / (2 * math.pi)
    mt = math.ceil(z * arc / (2 * math.pi) - 1e-12)
    out = {"tangential": Ft, "radial": Fr, "resultant": Fres, "teethInCut": tic,
           "maxTeethInCut": mt, "resultantBound": Fres * mt,
           "chipOfProminentTooth": h}
    if helix is None:
        out["axial"] = None
        out["axialBound"] = None
    else:
        Fa = Ft * math.tan(math.radians(helix))
        out["axial"] = Fa
        out["axialBound"] = Fa * mt
    return out, h, k


def runout_chip_circles(fz, ae, D, z, r):
    """Cross-check without first-order algebra: exact circles. Current centre at
    the origin; Q (radius R) centred fz behind, P one revolution earlier
    (radius R + r) centred z fz behind; stock edge y = -R + ae.  Chip along P's
    radius = R + r - max(rho_Q, rho_P', rho_stock); largest over phi (thin cuts)."""
    R = D / 2

    def rho(c, Rc, phi):
        return -c * math.sin(phi) + math.sqrt(Rc * Rc - (c * math.cos(phi)) ** 2)

    def h(phi):
        return R + r - max(rho(fz, R, phi), rho(z * fz, R + r, phi),
                           (R - ae) / math.cos(phi))
    n = 200000
    pe = math.acos((R - ae) / (R + r))
    return max(h(pe * i / n) for i in range(1, n))


def ex_peak():
    ID = "cutting.peakToothForce"
    basis = "definition"
    defn = ("Ft = kc ap h (one straight tooth over the full depth); h = fz s, or with runout "
            "r: min(fz s + r, z fz s'), s at (ae, D), s' at (ae + r, D + 2r); Fr = forceRatio "
            "Ft; resultant = Ft sqrt(1+ratio^2); mean teeth = z phi_e/2pi (nominal); max = "
            "ceil(z arc/2pi), arc of the prominent tooth with runout.")

    # A: kc1/mc, narrow cut, one tooth in cut, helix 30
    o, h, k = peak(0.055, 2.5, 10.0, 14.0, 3, 0.38, kc1=1650.0, mc=0.24, helix=30.0)
    tm, mx = teeth_sim(3, 2.5, 10.0)
    CROSSCHECKS.append("peakToothForce teeth in cut (z=3, ae/D=0.25): formula %.6f / ceil %d; "
                       "simulated time-average %.6f, simulated max %d" %
                       (o["teethInCut"], o["maxTeethInCut"], tm, mx))
    add(ID, "kc1/mc, narrow cut, one tooth in cut, helix 30 deg",
        {"fz": 0.055, "ae": 2.5, "D": 10.0, "ap": 14.0, "z": 3, "kc1": 1650.0, "mc": 0.24,
         "forceRatio": 0.38, "helixDeg": 30.0}, o, 1e-6, basis, "sure",
        "agrees (definition); see note on soundness",
        defn + " phi_e = 60 deg, h = 0.055 sin60 = %.6f mm, kc = 1650 h^-0.24 = %.3f N/mm2, "
        "Ft = %.4f N, mean teeth 0.5 -> 1. Axial = Ft tan30 = %.4f N."
        % (h, k, o["tangential"], o["axial"]),
        "kc1 is evaluated at the largest chip (the interface says so). Axial = Ft tan(helix) "
        "is not a proven bound (depends on friction and chip-flow angle).")

    # B: kc given, slot, several teeth, no helix -> axial null
    o, h, k = peak(0.04, 8.0, 8.0, 6.0, 4, 0.55, kc=2100.0)
    add(ID, "kc given, slot, two teeth in cut, no helix (axial null)",
        {"fz": 0.04, "ae": 8.0, "D": 8.0, "ap": 6.0, "z": 4, "kc": 2100.0,
         "forceRatio": 0.55}, o, 1e-6, basis, "sure", "agrees",
        defn + " Slot: h = fz = 0.04 mm; Ft = 2100*6*0.04 = %.3f N; mean teeth = "
        "4*pi/2pi = 2 exactly -> max 2." % o["tangential"],
        "teethInCut is exactly 2.0; maxTeethInCut must be 2, not 3. axial, axialBound null.")

    # C: wide cut, several teeth, helix 45
    o, h, k = peak(0.07, 11.2, 16.0, 9.0, 4, 0.42, kc=1720.0, helix=45.0)
    tm, mx = teeth_sim(4, 11.2, 16.0)
    add(ID, "wide cut (ae > D/2), 1.26 teeth mean -> 2, helix 45",
        {"fz": 0.07, "ae": 11.2, "D": 16.0, "ap": 9.0, "z": 4, "kc": 1720.0,
         "forceRatio": 0.42, "helixDeg": 45.0}, o, 1e-6, basis, "sure", "agrees",
        defn + " ae/D = 0.7: h = fz; phi_e = acos(-0.4) = %.6f rad, mean = %.6f -> 2 "
        "(simulated max %d). tan45 = 1 makes axial = Ft."
        % (chip_angle(11.2, 16), o["teethInCut"], mx), "")

    # D: thin cut, runout below the cap
    o, h, k = peak(0.06, 2.4, 8.0, 10.0, 3, 0.4, kc=1900.0, runout=0.025)
    hc = runout_chip_circles(0.06, 2.4, 8.0, 3, 0.025)
    CROSSCHECKS.append("peakToothForce runout below cap (0.06/2.4/8/z3/r0.025): first-order "
                       "min(fz s + r, z fz s') = %.6f mm; exact circles with stock clip %.6f mm "
                       "(%+.2f%%; nominal-chip neglected term %.4f)" %
                       (h, hc, 100 * (hc / h - 1), chip_circular(0.06, 2.4, 8.0)[2]))
    add(ID, "thin cut, runout below the cap",
        {"fz": 0.06, "ae": 2.4, "D": 8.0, "ap": 10.0, "z": 3, "kc": 1900.0,
         "forceRatio": 0.4, "runoutMm": 0.025}, o, 1e-6, basis, "sure", "agrees",
        defn + " s = 2 sqrt(0.3*0.7) = 0.916515; s' at (2.425, 8.05): cos = 0.397516, "
        "s' = 0.917597; h = min(0.054991 + 0.025, 0.18*0.917597) = %.6f mm; arc acos(0.397516) "
        "-> mean 0.555 -> 1 tooth." % h,
        "Own derivation agrees (see derive.py peak docstring). Exact circles give %.6f mm."
        % hc)

    # E: thin cut, runout above the cap (prominent tooth takes the whole feed)
    o, h, k = peak(0.03, 1.2, 10.0, 8.0, 2, 0.5, kc=2250.0, runout=0.05, helix=35.0)
    hc = runout_chip_circles(0.03, 1.2, 10.0, 2, 0.05)
    CROSSCHECKS.append("peakToothForce runout above cap (0.03/1.2/10/z2/r0.05): first-order "
                       "%.6f mm; exact circles %.6f mm (%+.2f%%)" % (h, hc, 100 * (hc / h - 1)))
    add(ID, "thin cut, runout above the cap (one tooth takes the whole feed)",
        {"fz": 0.03, "ae": 1.2, "D": 10.0, "ap": 8.0, "z": 2, "kc": 2250.0,
         "forceRatio": 0.5, "helixDeg": 35.0, "runoutMm": 0.05}, o, 1e-6, basis, "sure",
        "agrees",
        defn + " s = 2 sqrt(0.12*0.88) = 0.649923, A = 0.0195 + 0.05 = 0.0695; s' at "
        "(1.25, 10.1): cos = 0.752475, s' = 0.658623, B = 2*0.03*s' = %.6f -> h = B." % h,
        "Exact circles give %.6f mm." % hc)

    # F: single flute with runout
    o, h, k = peak(0.1, 3.0, 12.0, 5.0, 1, 0.3, kc1=1500.0, mc=0.27, runout=0.03)
    add(ID, "single flute with runout (runout has no effect)",
        {"fz": 0.1, "ae": 3.0, "D": 12.0, "ap": 5.0, "z": 1, "kc1": 1500.0, "mc": 0.27,
         "forceRatio": 0.3, "runoutMm": 0.03}, o, 1e-6, basis, "sure", "agrees",
        defn + " z = 1: runout is a difference of tooth radii, which one tooth does not have, "
        "so h = fz s = 0.1 sin60 = %.7f mm and the nominal arc (mean 1/6 -> 1); "
        "kc = 1500 h^-0.27 = %.3f N/mm2." % (h, k),
        "Nominal chip and arc with one flute, as ruled for the entry.")

    # G: runout changes the whole teeth count; kc1/mc
    o, h, k = peak(0.05, 2.95, 12.0, 7.0, 6, 0.35, kc1=1800.0, mc=0.22, runout=0.15,
                   helix=40.0)
    o0, _, _ = peak(0.05, 2.95, 12.0, 7.0, 6, 0.35, kc1=1800.0, mc=0.22, helix=40.0)
    assert o0["maxTeethInCut"] == 1 and o["maxTeethInCut"] == 2
    add(ID, "runout raises the whole teeth count (1 -> 2), kc1/mc",
        {"fz": 0.05, "ae": 2.95, "D": 12.0, "ap": 7.0, "z": 6, "kc1": 1800.0, "mc": 0.22,
         "forceRatio": 0.35, "helixDeg": 40.0, "runoutMm": 0.15}, o, 1e-6, basis, "sure",
        "agrees",
        defn + " Nominal arc acos(1 - 5.9/12) = 1.037450 rad -> mean 6*arc/2pi = %.5f -> 1; "
        "prominent arc acos(3.05/6.15) = %.6f rad -> %.5f -> 2. h = min(0.05 s + 0.15, "
        "0.3 s') = %.6f mm (below the cap); kc = 1800 h^-0.22 = %.3f."
        % (o["teethInCut"], chip_angle(3.1, 12.3), 6 * chip_angle(3.1, 12.3) / (2 * math.pi),
           h, k),
        "teethInCut stays nominal (%.6f); only maxTeethInCut uses the prominent arc. "
        "Bound sound: every tooth's arc is at most the prominent one's." % o["teethInCut"])

    # H: wide cut with runout above the cap
    o, h, k = peak(0.04, 7.0, 12.0, 8.0, 2, 0.5, kc=2250.0, runout=0.06, helix=35.0)
    add(ID, "wide cut, runout above the cap",
        {"fz": 0.04, "ae": 7.0, "D": 12.0, "ap": 8.0, "z": 2, "kc": 2250.0,
         "forceRatio": 0.5, "helixDeg": 35.0, "runoutMm": 0.06}, o, 1e-6, basis, "sure",
        "agrees",
        defn + " ae/D > 1/2 so s = s' = 1: h = min(0.04 + 0.06, 2*0.04) = 0.08 mm; "
        "Ft = 2250*8*0.08 = %.2f N; prominent arc acos(-1.06/6.06) -> mean %.4f -> 1."
        % (o["tangential"], 2 * chip_angle(7.06, 12.12) / (2 * math.pi)), "")


# =============================================================================
# 8. cutting.millingCut
# =============================================================================
def milling(D, z, n, fz, ae, ap, eta, kc=None, kc1=None, mc=None, Pr=None, nr=None,
            nmin=None, nb=None):
    vc = math.pi * (D * MM) * (n / 60.0)            # m/s
    vf = fz * MM * z * n / 60.0                     # m/s
    pe = chip_angle(ae, D)
    hmax, _, ng = chip_circular(fz, ae, D)
    hm = fz * (1 - math.cos(pe)) / pe               # mm: (1/phi_e) int fz sin
    Q = (ae * MM) * (ap * MM) * vf                  # m3/s
    k = kc if kc is not None else kc1 * hm ** (-mc)  # N/mm2
    Pc = k * N_PER_MM2 * Q                          # W
    Pn = Pc / eta
    T = Pc / (n * RPM)                              # N.m
    Ft_total = Pc / vc                              # N, = 2T/D
    Ft_tooth = k * N_PER_MM2 * (ap * MM) * (hm * MM)  # N, mean on an engaged tooth
    out = {"surfaceSpeed": vc / M_PER_MIN, "feedRate": vf / MM * MIN,
           "maxChipThickness": hmax if ng <= 0.25 else None,
           "meanChipThickness": hm, "removalRate": Q / MM3 * MIN,
           "specificCuttingForce": k, "cuttingPower": Pc / KW,
           "spindlePowerNeeded": Pn / KW, "tangentialForce": Ft_total,
           "toolTorque": T, "chipFormulaNeglected": ng}
    if Pr is not None:
        Pa, _ = spindle_power(Pr, n, nr, nmin, nb)
        out["powerAvailable"] = Pa
        out["availableToNeededRatio"] = Pa / (Pn / KW)
    else:
        out["powerAvailable"] = None
        out["availableToNeededRatio"] = None
    return out, Ft_tooth, z * pe / (2 * math.pi)


def ex_milling():
    ID = "cutting.millingCut"
    basis = "textbook formula: milling power, mean chip (Sandvik/ISO style) and P = T omega"
    gen = ("vc = pi D n; vf = fz z n; hmax = 2fz sqrt(a(1-a)) (a<1/2); hm = fz(1-cos phi_e)/"
           "phi_e = 2 ae fz/(D phi_e); Q = ae ap vf; Pc = kc Q; P_need = Pc/eta; T = Pc/omega; "
           "Ft = Pc/vc = 2T/D.")
    tf_note = ("tangentialForce = time mean of all teeth together, Pc/vc = 2T/D (the interface "
               "now says so). For reference only, the mean force on one engaged tooth, "
               "kc ap hm, is %.5f N; mean teeth in cut z phi_e/2pi = %.5f.")

    # 1: default, kc, rating without base
    args = {"D": 10.0, "z": 3, "n": 9500, "fz": 0.045, "ae": 3.5, "ap": 12.0,
            "kc": 1850.0, "efficiency": 0.82, "ratedPowerKw": 5.5,
            "ratedSpeedRpm": 24000}
    o, Ft1, tic = milling(10.0, 3, 9500, 0.045, 3.5, 12.0, 0.82, kc=1850.0, Pr=5.5,
                          nr=24000)
    CROSSCHECKS.append("millingCut default: Pc/vc = %.6f N vs (per-tooth mean kc ap hm) x "
                       "(mean teeth z phi_e/2pi) = %.6f N; torque Ft D/2 = %.6f vs Pc/omega "
                       "%.6f N.m" % (o["tangentialForce"], Ft1 * tic,
                                     o["tangentialForce"] * 0.005, o["toolTorque"]))
    add(ID, "kc given, rated spindle (constant torque)", args, o, 1e-6, basis, "sure",
        "agrees", gen + " Here a = 0.35, phi_e = acos(0.3) = %.6f rad; hm = %.6f mm; "
        "Pc = %.5f kW." % (chip_angle(3.5, 10), o["meanChipThickness"], o["cuttingPower"]),
        tf_note % (Ft1, tic))

    # 2: kc1/mc, base speed, n below base, minSpeed
    args = {"D": 16.0, "z": 4, "n": 2400, "fz": 0.08, "ae": 5.0, "ap": 20.0,
            "kc1": 1700.0, "mc": 0.25, "efficiency": 0.78, "ratedPowerKw": 15.0,
            "ratedSpeedRpm": 12000, "minSpeedRpm": 800, "baseSpeedRpm": 3500}
    o, Ft1, tic = milling(16.0, 4, 2400, 0.08, 5.0, 20.0, 0.78, kc1=1700.0, mc=0.25,
                          Pr=15.0, nr=12000, nmin=800, nb=3500)
    add(ID, "kc1/mc (kc at mean chip), base speed, n below base", args, o, 1e-6, basis,
        "sure", "agrees",
        gen + " kc = 1700 hm^-0.25 with hm = %.6f mm -> %.3f N/mm2; P_avail = 15*2400/3500 "
        "= %.6f kW." % (o["meanChipThickness"], o["specificCuttingForce"],
                        o["powerAvailable"]), tf_note % (Ft1, tic))

    # 3: kc1/mc, base speed, n above base
    args = {"D": 12.0, "z": 3, "n": 7800, "fz": 0.06, "ae": 8.0, "ap": 9.0,
            "kc1": 1450.0, "mc": 0.21, "efficiency": 0.85, "ratedPowerKw": 9.0,
            "ratedSpeedRpm": 15000, "baseSpeedRpm": 5000}
    o, Ft1, tic = milling(12.0, 3, 7800, 0.06, 8.0, 9.0, 0.85, kc1=1450.0, mc=0.21,
                          Pr=9.0, nr=15000, nb=5000)
    add(ID, "kc1/mc, wide cut, base speed, n above base (constant power)", args, o, 1e-6,
        basis, "sure", "agrees",
        gen + " ae/D = 2/3 > 1/2 -> hmax = fz, neglected 0; P_avail = 9 kW (constant power).",
        tf_note % (Ft1, tic))

    # 4: slot, z = 2, no rating -> nulls; both tangential readings coincide
    args = {"D": 8.0, "z": 2, "n": 11000, "fz": 0.035, "ae": 8.0, "ap": 4.0,
            "kc": 2300.0, "efficiency": 0.9}
    o, Ft1, tic = milling(8.0, 2, 11000, 0.035, 8.0, 4.0, 0.9, kc=2300.0)
    assert abs(Ft1 / o["tangentialForce"] - 1) < 1e-12
    add(ID, "slot, two flutes, no spindle rating (power available null)", args, o, 1e-6,
        basis, "sure", "agrees",
        gen + " Slot: phi_e = pi, hm = 2 fz/pi = %.6f mm; mean teeth = 1 so Pc/vc = kc ap hm "
        "= %.5f N (both readings agree)." % (o["meanChipThickness"], Ft1),
        "powerAvailable and availableToNeededRatio null (no rating).")

    # 5: tiny engagement -> max chip null
    args = {"D": 3.0, "z": 2, "n": 18000, "fz": 0.12, "ae": 0.015, "ap": 3.0,
            "kc": 2600.0, "efficiency": 0.8, "ratedPowerKw": 2.2,
            "ratedSpeedRpm": 24000}
    o, Ft1, tic = milling(3.0, 2, 18000, 0.12, 0.015, 3.0, 0.8, kc=2600.0, Pr=2.2,
                          nr=24000)
    assert o["maxChipThickness"] is None
    add(ID, "very light radial cut: max chip null (neglected > 0.25)", args, o, 1e-6,
        basis, "sure", "agrees",
        gen + " a = 0.005, sin = 2 sqrt(a(1-a)) = 0.141067, cos = 0.99: neglected = "
        "(0.12/3)(0.9801)/0.141067 = %.5f > 0.25 -> maxChipThickness null; the rest "
        "still follows." % o["chipFormulaNeglected"], tf_note % (Ft1, tic))


# =============================================================================
EXACT_CHIP_LINES = []


def main():
    ex_snapfit()
    ex_maxchip()
    ex_feedfor()
    ex_spindle()
    ex_deflection()
    ex_vacuum()
    ex_peak()
    ex_milling()
    for e in EXAMPLES:
        for k, v in e["expect"].items():
            assert v is None or (isinstance(v, (int, float)) and math.isfinite(v)), (e, k)
    with open(os.path.join(HERE, "examples.json"), "w") as f:
        json.dump(EXAMPLES, f, indent=1)
    with open(os.path.join(HERE, "left-out.json"), "w") as f:
        json.dump([], f, indent=1)
    print("examples:", len(EXAMPLES), "ids:", len({e["id"] for e in EXAMPLES}))
    print("\nexact chip (fz 0.15, ae 0.4, D 6):")
    for l in EXACT_CHIP_LINES:
        print("  ", l)
    print("\ncross-checks:")
    for c in CROSSCHECKS:
        print("  ", c)


if __name__ == "__main__":
    main()
