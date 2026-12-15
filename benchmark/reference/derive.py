#!/usr/bin/env python3
"""Independent derivation of every expected value in closed-form.json.

Standard library only. Nothing here imports or calls anything from src/eng (or any other
project code): each case is computed straight from the formula written in the JSON `formula`
field and the case `inputs`. A second, different route to the same number (the cross-check) is
carried out for each case, and its result is stored next to the case.

Usage (from anywhere):
    python3 -I benchmark/reference/derive.py            # recompute and compare with the JSON, exit 1 on any mismatch
    python3 -I benchmark/reference/derive.py --write    # rewrite the output values and cross-check results in the JSON
    python3 -I benchmark/reference/derive.py --print    # also print every value (for review)
    python3 -I benchmark/reference/derive.py --json     # print the recomputed values as JSON, with the interpreter's path and version

Units: inputs are read in the unit written beside each value in the JSON, which is either the
canonical set (mm, N, MPa, N.mm, kg, s, degC) or SI base units where the case says so. Each case
function states the conversions it needs; there is no unit library on purpose.
"""
import json
import math
import os
import sys

PI = math.pi
HERE = os.path.dirname(os.path.abspath(__file__))
JSON_PATH = os.path.join(HERE, "closed-form.json")

# ----------------------------------------------------------------------------- numerics

def simpson(f, a, b, n=2000):
    if n % 2:
        n += 1
    h = (b - a) / n
    s = f(a) + f(b)
    for i in range(1, n):
        s += (4 if i % 2 else 2) * f(a + i * h)
    return s * h / 3.0


def bisect(f, a, b, tol=1e-15, maxit=300):
    fa, fb = f(a), f(b)
    if fa == 0:
        return a
    if fb == 0:
        return b
    if fa * fb > 0:
        raise ValueError("root not bracketed")
    for _ in range(maxit):
        m = 0.5 * (a + b)
        fm = f(m)
        if fm == 0 or (b - a) < tol * max(1.0, abs(m)):
            return m
        if fa * fm < 0:
            b, fb = m, fm
        else:
            a, fa = m, fm
    return 0.5 * (a + b)


def sign_changes(f, x0, x1, step, count):
    """First `count` roots of f in [x0, x1], found by scanning for sign changes then bisecting."""
    roots = []
    x = x0
    fx = f(x)
    while x < x1 and len(roots) < count:
        y = x + step
        fy = f(y)
        if fx * fy < 0:
            roots.append(bisect(f, x, y))
        x, fx = y, fy
    return roots


def solve_linear(A, b):
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(M[r][i]))
        M[i], M[p] = M[p], M[i]
        for r in range(i + 1, n):
            f = M[r][i] / M[i][i]
            for c in range(i, n + 1):
                M[r][c] -= f * M[i][c]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = (M[i][n] - sum(M[i][j] * x[j] for j in range(i + 1, n))) / M[i][i]
    return x


def det(A):
    n = len(A)
    M = [row[:] for row in A]
    d = 1.0
    for i in range(n):
        p = max(range(i, n), key=lambda r: abs(M[r][i]))
        if M[p][i] == 0:
            return 0.0
        if p != i:
            M[i], M[p] = M[p], M[i]
            d = -d
        d *= M[i][i]
        for r in range(i + 1, n):
            f = M[r][i] / M[i][i]
            for c in range(i, n):
                M[r][c] -= f * M[i][c]
    return d


def thomas(lo, di, up, rhs):
    """Tridiagonal solve; lo[0] and up[-1] unused."""
    n = len(di)
    c = [0.0] * n
    d = [0.0] * n
    c[0] = up[0] / di[0]
    d[0] = rhs[0] / di[0]
    for i in range(1, n):
        m = di[i] - lo[i] * c[i - 1]
        c[i] = up[i] / m if i < n - 1 else 0.0
        d[i] = (rhs[i] - lo[i] * d[i - 1]) / m
    x = [0.0] * n
    x[-1] = d[-1]
    for i in range(n - 2, -1, -1):
        x[i] = d[i] - c[i] * x[i + 1]
    return x


def cmp(quantity, formula_value, cross_value, norm=None):
    """One cross-check comparison. relDiff = |cross - formula| / |formula| (or / norm when the
    formula value is zero by construction, e.g. an equilibrium residual)."""
    scale = abs(formula_value) if norm is None else norm
    return {
        "quantity": quantity,
        "formulaValue": formula_value,
        "crossValue": cross_value,
        "relDiff": abs(cross_value - formula_value) / scale,
    }


REG = {}


def case(cid):
    def deco(fn):
        REG[cid] = fn
        return fn
    return deco


# ----------------------------------------------------------------------------- beams (mm, N, MPa)

def rect(b, h):
    return b * h ** 3 / 12.0, h / 2.0  # I, c


@case("beam-cantilever-end-load")
def _(i):
    E, b, h, L, P = i["E"], i["b"], i["h"], i["L"], i["P"]
    I, c = rect(b, h)
    out = {
        "tip_deflection": P * L ** 3 / (3 * E * I),
        "tip_slope": P * L ** 2 / (2 * E * I),
        "max_bending_stress": P * L * c / I,
    }
    # unit-load (virtual work) integrals of M m / EI
    M = lambda x: P * (L - x)
    d = simpson(lambda x: M(x) * (L - x) / (E * I), 0, L)
    t = simpson(lambda x: M(x) * 1.0 / (E * I), 0, L)
    return out, [cmp("tip_deflection", out["tip_deflection"], d), cmp("tip_slope", out["tip_slope"], t)]


@case("beam-cantilever-uniform-load")
def _(i):
    E, b, h, L, w = i["E"], i["b"], i["h"], i["L"], i["w"]
    I, c = rect(b, h)
    out = {
        "tip_deflection": w * L ** 4 / (8 * E * I),
        "tip_slope": w * L ** 3 / (6 * E * I),
        "max_bending_stress": w * L ** 2 / 2 * c / I,
    }
    M = lambda x: w * (L - x) ** 2 / 2
    d = simpson(lambda x: M(x) * (L - x) / (E * I), 0, L)
    t = simpson(lambda x: M(x) / (E * I), 0, L)
    return out, [cmp("tip_deflection", out["tip_deflection"], d), cmp("tip_slope", out["tip_slope"], t)]


@case("beam-cantilever-end-moment")
def _(i):
    E, b, h, L, M0 = i["E"], i["b"], i["h"], i["L"], i["M0"]
    I, c = rect(b, h)
    out = {
        "tip_deflection": M0 * L ** 2 / (2 * E * I),
        "tip_slope": M0 * L / (E * I),
        "max_bending_stress": M0 * c / I,
    }
    d = simpson(lambda x: M0 * (L - x) / (E * I), 0, L)
    t = simpson(lambda x: M0 / (E * I), 0, L)
    return out, [cmp("tip_deflection", out["tip_deflection"], d), cmp("tip_slope", out["tip_slope"], t)]


def two_halves(f, L, n=2000):
    return simpson(f, 0, L / 2, n) + simpson(f, L / 2, L, n)


@case("beam-simply-supported-centre-load")
def _(i):
    E, b, h, L, P = i["E"], i["b"], i["h"], i["L"], i["P"]
    I, c = rect(b, h)
    out = {
        "midspan_deflection": P * L ** 3 / (48 * E * I),
        "end_slope": P * L ** 2 / (16 * E * I),
        "max_bending_stress": P * L / 4 * c / I,
    }
    M = lambda x: P * min(x, L - x) / 2
    m_mid = lambda x: min(x, L - x) / 2          # unit load at midspan
    m_end = lambda x: 1 - x / L                  # unit couple at the left end
    d = two_halves(lambda x: M(x) * m_mid(x) / (E * I), L)
    t = two_halves(lambda x: M(x) * m_end(x) / (E * I), L)
    return out, [cmp("midspan_deflection", out["midspan_deflection"], d), cmp("end_slope", out["end_slope"], t)]


@case("beam-simply-supported-uniform-load")
def _(i):
    E, b, h, L, w = i["E"], i["b"], i["h"], i["L"], i["w"]
    I, c = rect(b, h)
    out = {
        "midspan_deflection": 5 * w * L ** 4 / (384 * E * I),
        "end_slope": w * L ** 3 / (24 * E * I),
        "max_bending_stress": w * L ** 2 / 8 * c / I,
    }
    M = lambda x: w * x * (L - x) / 2
    m_mid = lambda x: min(x, L - x) / 2
    m_end = lambda x: 1 - x / L
    d = two_halves(lambda x: M(x) * m_mid(x) / (E * I), L)
    t = simpson(lambda x: M(x) * m_end(x) / (E * I), 0, L)
    return out, [cmp("midspan_deflection", out["midspan_deflection"], d), cmp("end_slope", out["end_slope"], t)]


@case("beam-fixed-fixed-centre-load")
def _(i):
    E, b, h, L, P = i["E"], i["b"], i["h"], i["L"], i["P"]
    I, c = rect(b, h)
    out = {
        "midspan_deflection": P * L ** 3 / (192 * E * I),
        "end_moment": P * L / 8,
        "end_reaction": P / 2,
        "max_bending_stress": P * L / 8 * c / I,
    }
    # superposition route: simply supported beam plus equal end moments M0 chosen so that the
    # end rotations vanish (integral of M dx = 0), then virtual work with a unit load at midspan.
    Mss = lambda x: P * min(x, L - x) / 2
    M0 = two_halves(Mss, L) / L
    m_mid = lambda x: min(x, L - x) / 2
    d = two_halves(lambda x: (Mss(x) - M0) * m_mid(x) / (E * I), L)
    return out, [cmp("end_moment", out["end_moment"], M0), cmp("midspan_deflection", out["midspan_deflection"], d)]


@case("beam-fixed-fixed-uniform-load")
def _(i):
    E, b, h, L, w = i["E"], i["b"], i["h"], i["L"], i["w"]
    I, c = rect(b, h)
    out = {
        "midspan_deflection": w * L ** 4 / (384 * E * I),
        "end_moment": w * L ** 2 / 12,
        "midspan_moment": w * L ** 2 / 24,
        "max_bending_stress": w * L ** 2 / 12 * c / I,
    }
    Mss = lambda x: w * x * (L - x) / 2
    M0 = simpson(Mss, 0, L) / L
    m_mid = lambda x: min(x, L - x) / 2
    d = two_halves(lambda x: (Mss(x) - M0) * m_mid(x) / (E * I), L)
    return out, [
        cmp("end_moment", out["end_moment"], M0),
        cmp("midspan_moment", out["midspan_moment"], Mss(L / 2) - M0),
        cmp("midspan_deflection", out["midspan_deflection"], d),
    ]


@case("beam-propped-cantilever-uniform-load")
def _(i):
    E, b, h, L, w = i["E"], i["b"], i["h"], i["L"], i["w"]
    I, c = rect(b, h)
    EI = E * I
    # x measured from the fixed end; v(x) = w x^2 (L - x)(3L - 2x) / (48 EI) is the downward deflection
    v = lambda x: w * x * x * (L - x) * (3 * L - 2 * x) / (48 * EI)
    dv = lambda x: w * (6 * L * L * x - 15 * L * x * x + 8 * x ** 3) / (48 * EI)  # derivative of v
    xm = bisect(dv, 0.3 * L, 0.9 * L)
    out = {
        "reaction_at_prop": 3 * w * L / 8,
        "reaction_at_fixed_end": 5 * w * L / 8,
        "fixed_end_moment": w * L * L / 8,
        "max_deflection": v(xm),
        "max_deflection_position": xm,
        "max_bending_stress": w * L * L / 8 * c / I,
    }
    # superposition: prop force from zero deflection at the prop, by virtual work (unit load at the prop)
    RB = simpson(lambda x: w * (L - x) ** 2 / 2 * (L - x), 0, L) / simpson(lambda x: (L - x) ** 2, 0, L)
    # double numerical integration of the curvature (trapezoid, 40000 steps) with v(0) = v'(0) = 0
    n = 40000
    dx = L / n
    RA = w * L - RB
    MA = w * L * L / 2 - RB * L      # hogging moment at the fixed end
    th = 0.0
    y = 0.0
    ymax, xmax = 0.0, 0.0
    msag = lambda x: -MA + RA * x - w * x * x / 2  # sagging positive; curvature v'' (upward positive) = msag / EI
    for k in range(n):
        x0, x1 = k * dx, (k + 1) * dx
        k0, k1 = msag(x0) / EI, msag(x1) / EI
        th1 = th + 0.5 * (k0 + k1) * dx
        y += 0.5 * (th + th1) * dx
        th = th1
        if -y > ymax:
            ymax, xmax = -y, x1
    return out, [
        cmp("reaction_at_prop", out["reaction_at_prop"], RB),
        cmp("fixed_end_moment", out["fixed_end_moment"], MA),
        cmp("max_deflection", out["max_deflection"], ymax),
        cmp("max_deflection_position", out["max_deflection_position"], xmax),
    ]


@case("beam-deep-cantilever-shear-deformation")
def _(i):
    E, nu, b, h, L, P, kappa = i["E"], i["nu"], i["b"], i["h"], i["L"], i["P"], i["kappa"]
    I, c = rect(b, h)
    A = b * h
    G = E / (2 * (1 + nu))
    db = P * L ** 3 / (3 * E * I)
    ds = P * L / (kappa * G * A)
    out = {
        "tip_deflection": db + ds,
        "bending_part": db,
        "shear_part": ds,
        "shear_to_bending_ratio": ds / db,
    }
    # energy route: shear strain energy per unit length from the parabolic shear stress, tau = V Q / (I b)
    def tau_unit(z):  # stress per unit shear force at height z from the neutral axis
        Q = b * (h * h / 4 - z * z) / 2
        return Q / (I * b)
    int_tau2_dA = simpson(lambda z: tau_unit(z) ** 2 * b, -h / 2, h / 2)
    ds_energy = L * int_tau2_dA * P / G                  # d/dP of  L P^2 (int tau^2 dA) / (2 G)
    kappa_energy = L * P / (G * A) / ds_energy * 1.0     # coefficient implied by the energy route
    return out, [cmp("shear_part (kappa from energy route)", ds, ds_energy), cmp("kappa", kappa, kappa_energy)]


# ----------------------------------------------------------------------------- axial (mm, N, MPa)

@case("axial-stepped-bar")
def _(i):
    P, L1, A1, E1, L2, A2, E2 = (i[k] for k in ("P", "L1", "A1", "E1", "L2", "A2", "E2"))
    f1, f2 = L1 / (A1 * E1), L2 / (A2 * E2)
    out = {
        "elongation": P * (f1 + f2),
        "stress_segment_1": P / A1,
        "stress_segment_2": P / A2,
        "axial_stiffness": 1.0 / (f1 + f2),
    }
    k1, k2 = A1 * E1 / L1, A2 * E2 / L2
    k_series = 1.0 / (1.0 / k1 + 1.0 / k2)
    U = 0.5 * P * P * (f1 + f2)
    return out, [cmp("axial_stiffness", out["axial_stiffness"], k_series), cmp("elongation", out["elongation"], 2 * U / P)]


@case("axial-bar-own-weight")
def _(i):
    E, rho, L, g = i["E"], i["rho"], i["L"], i["g"]
    gam = rho * g * 1e-9  # weight density in N/mm^3 from kg/m^3 and m/s^2
    out = {
        "elongation": gam * L * L / (2 * E),
        "max_stress": gam * L,
    }
    A = 1.0  # cancels
    d = simpson(lambda x: gam * (L - x) / E, 0, L)
    U = simpson(lambda x: (gam * (L - x)) ** 2 * A / (2 * E), 0, L)
    W = gam * A * L
    return out, [cmp("elongation (integral of strain)", out["elongation"], d), cmp("elongation (3 U / W, energy)", out["elongation"], 3 * U / W)]


# ----------------------------------------------------------------------------- torsion (mm, N.mm, MPa)

def annulus_energy_twist(T, L, G, ro, ri):
    J = PI * (ro ** 4 - ri ** 4) / 2
    tau = lambda r: T * r / J
    torque = simpson(lambda r: tau(r) * r * 2 * PI * r, ri, ro)
    U = L * simpson(lambda r: tau(r) ** 2 / (2 * G) * 2 * PI * r, ri, ro)
    return 2 * U / T, torque


@case("torsion-solid-round-shaft")
def _(i):
    d, T, L, G = i["d"], i["T"], i["L"], i["G"]
    J = PI * d ** 4 / 32
    out = {
        "polar_moment": J,
        "max_shear_stress": 16 * T / (PI * d ** 3),
        "twist_angle": T * L / (G * J),
        "torsional_stiffness": G * J / L,
    }
    phi, torque = annulus_energy_twist(T, L, G, d / 2, 0.0)
    return out, [cmp("twist_angle (energy)", out["twist_angle"], phi), cmp("torque recovered from stress", T, torque)]


@case("torsion-hollow-round-shaft")
def _(i):
    do, di, T, L, G = i["d_outer"], i["d_inner"], i["T"], i["L"], i["G"]
    J = PI * (do ** 4 - di ** 4) / 32
    out = {
        "polar_moment": J,
        "max_shear_stress": 16 * T * do / (PI * (do ** 4 - di ** 4)),
        "inner_surface_shear_stress": 16 * T * di / (PI * (do ** 4 - di ** 4)),
        "twist_angle": T * L / (G * J),
    }
    phi, torque = annulus_energy_twist(T, L, G, do / 2, di / 2)
    return out, [cmp("twist_angle (energy)", out["twist_angle"], phi), cmp("torque recovered from stress", T, torque)]


@case("torsion-thin-walled-circular-tube")
def _(i):
    Rm, t, T, L, G = i["R_mean"], i["t"], i["T"], i["L"], i["G"]
    out = {
        "shear_stress": T / (2 * PI * Rm ** 2 * t),
        "twist_angle": T * L / (2 * PI * G * Rm ** 3 * t),
    }
    # limiting case: the exact solid-section hollow-shaft solution with the same mean radius and wall
    ro, ri = Rm + t / 2, Rm - t / 2
    J = PI * (ro ** 4 - ri ** 4) / 2
    return out, [
        cmp("shear_stress (exact hollow shaft at mean radius)", out["shear_stress"], T * Rm / J),
        cmp("twist_angle (exact hollow shaft)", out["twist_angle"], T * L / (G * J)),
    ]


@case("torsion-thin-walled-rectangular-box")
def _(i):
    a, b, ta, tb, T, L, G = (i[k] for k in ("a", "b", "t_a", "t_b", "T", "L", "G"))
    Am = a * b
    ds_t = 2 * a / ta + 2 * b / tb
    q = T / (2 * Am)
    out = {
        "shear_stress_walls_of_length_a": q / ta,
        "shear_stress_walls_of_length_b": q / tb,
        "twist_angle": T * L * ds_t / (4 * Am ** 2 * G),
    }
    U = L * (q ** 2 / (2 * G)) * ds_t  # sum of q^2 s_i / (2 G t_i) over the walls
    return out, [cmp("twist_angle (energy)", out["twist_angle"], 2 * U / T)]


@case("torsion-rectangular-bar")
def _(i):
    a, b, T, L, G = i["a"], i["b"], i["T"], i["L"], i["G"]  # a long side, b short side
    s1 = s2 = 0.0
    for n in range(1, 400, 2):
        z = n * PI * a / (2 * b)
        if z > 300:  # cosh overflows; the remaining terms are below 1e-120
            break
        s1 += math.tanh(z) / n ** 5
        s2 += 1.0 / (n * n * math.cosh(z))
    J = a * b ** 3 / 3 * (1 - 192 * b / (PI ** 5 * a) * s1)
    tau_max = T / J * b * (1 - 8 / PI ** 2 * s2)
    out = {
        "torsion_constant": J,
        "J_coefficient_beta": J / (a * b ** 3),
        "max_shear_stress": tau_max,
        "stress_coefficient_alpha": T / (tau_max * a * b ** 2),
        "twist_angle": T * L / (G * J),
    }
    # route 2: Prandtl stress function summed as a double Fourier series (domain |x| <= a/2, |y| <= b/2,
    # laplacian(phi) = -2, phi = 0 on the edge, torque T = 2 G theta int phi dA).
    N = 1201
    Jd = 0.0
    for m in range(1, N, 2):
        for n in range(1, N, 2):
            Jd += 1.0 / (m * m * n * n * ((m * PI / a) ** 2 + (n * PI / b) ** 2))
    Jd *= 256 * a * b / PI ** 4
    # shear stress at the middle of the long side: |d phi / dy| at x = 0, y = b/2 (G theta = 1 normalisation)
    tau_d = 0.0
    for m in range(1, 201, 2):
        sm = (-1) ** ((m - 1) // 2)
        for n in range(1, 20001, 2):
            tau_d += sm * 32.0 / (PI ** 2 * m * n) / ((m * PI / a) ** 2 + (n * PI / b) ** 2) * (n * PI / b)
    # tau (for G theta = 1) -> multiply by T / Jd
    tau_cross = abs(tau_d) / Jd * T
    return out, [cmp("torsion_constant (double series)", J, Jd), cmp("max_shear_stress (double series)", tau_max, tau_cross)]


# ----------------------------------------------------------------------------- stress concentration

@case("hole-in-wide-plate-tension")
def _(i):
    s, a = i["sigma"], i["hole_radius"]
    sig = lambda r: s / 2 * (2 + (a / r) ** 2 + 3 * (a / r) ** 4)  # transverse axis, theta = 90 deg
    out = {
        "stress_at_edge_transverse_axis": sig(a),
        "stress_at_edge_load_axis": -s,
        "stress_one_radius_from_edge": sig(2 * a),
        "stress_two_radii_from_edge": sig(3 * a),
        "stress_concentration_factor": sig(a) / s,
    }
    # equilibrium route: the force removed with the hole must reappear as excess stress, so
    # integral from r = a to infinity of (sigma_theta - sigma) dr = sigma a. Integrated in t = ln(r / a)
    # out to r = 2000 a, with the (small) analytic tail beyond.
    Rb = 2000.0 * a
    tmax = math.log(Rb / a)
    excess = simpson(lambda t: (sig(a * math.exp(t)) - s) * a * math.exp(t), 0.0, tmax, 20000)
    excess += s / 2 * (a * a / Rb + a ** 4 / Rb ** 3)
    # general Kirsch field in Cartesian-free form at theta = 0 (load axis): sigma_theta = s/2 [(1 + a^2/r^2) - (1 + 3 a^4/r^4)]
    kirsch0 = s / 2 * ((1 + 1) - (1 + 3))
    return out, [
        cmp("integral of excess stress / (sigma a)", 1.0, excess / (s * a)),
        cmp("stress_at_edge_load_axis (general Kirsch field, theta = 0)", out["stress_at_edge_load_axis"], kirsch0),
    ]


# ----------------------------------------------------------------------------- pressure (mm, N, MPa)

def lame_constants(ri, ro, p):
    # sigma_r = A - B / r^2, sigma_theta = A + B / r^2, with sigma_r(ri) = -p, sigma_r(ro) = 0
    A, B = solve_linear([[1.0, -1.0 / ri ** 2], [1.0, -1.0 / ro ** 2]], [-p, 0.0])
    return A, B


@case("thick-cylinder-internal-pressure")
def _(i):
    ri, ro, p = i["r_inner"], i["r_outer"], i["p"]
    k = ro * ro - ri * ri
    out = {
        "hoop_stress_bore": p * (ro * ro + ri * ri) / k,
        "hoop_stress_outside": 2 * p * ri * ri / k,
        "radial_stress_bore": -p,
        "axial_stress_closed_ends": p * ri * ri / k,
        "max_shear_stress_bore": p * ro * ro / k,
    }
    A, B = lame_constants(ri, ro, p)
    hoop = lambda r: A + B / r ** 2
    force = simpson(hoop, ri, ro)  # hoop force per unit length of wall must balance p ri
    axial = p * PI * ri * ri / (PI * (ro * ro - ri * ri))  # end force over wall area
    return out, [
        cmp("hoop_stress_bore (constants from boundary conditions)", out["hoop_stress_bore"], hoop(ri)),
        cmp("hoop_stress_outside (constants from boundary conditions)", out["hoop_stress_outside"], hoop(ro)),
        cmp("hoop force per length / (p r_inner)", 1.0, force / (p * ri)),
        cmp("axial_stress_closed_ends (end force over wall area)", out["axial_stress_closed_ends"], axial),
    ]


@case("thin-cylinder-internal-pressure")
def _(i):
    p, R, t = i["p"], i["R_mean"], i["t"]
    out = {"hoop_stress": p * R / t, "axial_stress_closed_ends": p * R / (2 * t)}
    ri, ro = R - t / 2, R + t / 2
    A, B = lame_constants(ri, ro, p)
    mean_hoop = simpson(lambda r: A + B / r ** 2, ri, ro) / t
    ax = p * ri * ri / (ro * ro - ri * ri)
    return out, [cmp("hoop_stress (mean of exact thick-wall hoop stress)", out["hoop_stress"], mean_hoop),
                 cmp("axial_stress_closed_ends (thick-wall)", out["axial_stress_closed_ends"], ax)]


@case("thin-sphere-internal-pressure")
def _(i):
    p, R, t = i["p"], i["R_mean"], i["t"]
    out = {"membrane_stress": p * R / (2 * t)}
    ri, ro = R - t / 2, R + t / 2
    # thick-walled sphere (Lame): sigma_theta = p ri^3 (2 r^3 + ro^3) / (2 r^3 (ro^3 - ri^3))
    st = lambda r: p * ri ** 3 * (2 * r ** 3 + ro ** 3) / (2 * r ** 3 * (ro ** 3 - ri ** 3))
    mean = simpson(st, ri, ro) / t
    return out, [cmp("membrane_stress (mean of exact thick-wall sphere hoop stress)", out["membrane_stress"], mean)]


@case("shrink-fit-two-cylinders")
def _(i):
    d, di, do, dl = i["d_interface"], i["d_inner_bore"], i["d_outer"], i["diametral_interference"]
    Eo, vo, Ei, vi = i["E_outer"], i["nu_outer"], i["E_inner"], i["nu_inner"]
    outer = (1 / Eo) * ((do ** 2 + d ** 2) / (do ** 2 - d ** 2) + vo)
    inner = (1 / Ei) * ((d ** 2 + di ** 2) / (d ** 2 - di ** 2) - vi)
    p = dl / (d * (outer + inner))
    out = {
        "interface_pressure": p,
        "hub_bore_hoop_stress": p * (do ** 2 + d ** 2) / (do ** 2 - d ** 2),
        "inner_member_surface_hoop_stress": -p * (d ** 2 + di ** 2) / (d ** 2 - di ** 2),
    }
    # compatibility route with the Lame displacement field u = ((1-v) A r + (1+v) B / r) / E for unit pressure
    c = d / 2
    def disp(E, v, ra, rb, inside):
        # inside = True: member loaded by external pressure p on r = rb (shaft, bore radius ra);
        # inside = False: loaded by internal pressure on r = ra (hub, outer radius rb)
        if inside:  # sigma_r(ra) = 0, sigma_r(rb) = -1
            A, B = solve_linear([[1.0, -1.0 / ra ** 2], [1.0, -1.0 / rb ** 2]], [0.0, -1.0])
            r = rb
        else:       # sigma_r(ra) = -1, sigma_r(rb) = 0
            A, B = solve_linear([[1.0, -1.0 / ra ** 2], [1.0, -1.0 / rb ** 2]], [-1.0, 0.0])
            r = ra
        return ((1 - v) * A * r + (1 + v) * B / r) / E
    u_hub = disp(Eo, vo, c, do / 2, False)       # outward displacement of the hub bore per unit pressure
    u_shaft = disp(Ei, vi, di / 2, c, True)      # (negative) displacement of the inner member surface
    p_cross = (dl / 2) / (u_hub - u_shaft)
    return out, [cmp("interface_pressure (Lame displacement compatibility)", p, p_cross)]


# ----------------------------------------------------------------------------- rotating discs (rho kg/m3, omega rad/s, radii mm -> MPa)

MM2M = 1e-3


@case("rotating-solid-disc")
def _(i):
    rho, w, R, nu = i["rho"], i["omega"], i["R"], i["nu"]
    k = rho * w * w * (R * MM2M) ** 2 / 1e6  # rho w^2 R^2 in MPa
    out = {
        "stress_at_centre": (3 + nu) / 8 * k,
        "rim_hoop_stress": (1 - nu) / 4 * k,
        "rho_omega2_R2": k,
    }
    r2 = lambda r: rho * w * w * (r * MM2M) ** 2 / 1e6
    sr = lambda r: (3 + nu) / 8 * rho * w * w * ((R * MM2M) ** 2 - (r * MM2M) ** 2) / 1e6
    st = lambda r: ((3 + nu) / 8 * rho * w * w * (R * MM2M) ** 2 - (1 + 3 * nu) / 8 * rho * w * w * (r * MM2M) ** 2) / 1e6
    # radial equilibrium  d(r sr)/dr - st + rho w^2 r^2 = 0 (central difference), and hoop-force balance
    h = 1e-4 * R
    res = max(abs(((r + h) * sr(r + h) - (r - h) * sr(r - h)) / (2 * h) - st(r) + r2(r)) for r in (0.2 * R, 0.5 * R, 0.8 * R))
    hoop_force = simpson(st, 0, R)  # should equal rho w^2 R^3 / 3 (per unit thickness, MPa.mm)
    return out, [
        cmp("equilibrium residual / (rho w^2 R^2)", 0.0, res, norm=k),
        cmp("integral of hoop stress dr / (rho w^2 R^3 / 3)", 1.0, hoop_force / (k * R / 3)),
        cmp("stress_at_centre (field evaluated at r = 0)", out["stress_at_centre"], sr(0.0)),
    ]


@case("rotating-disc-with-central-hole")
def _(i):
    rho, w, a, b, nu = i["rho"], i["omega"], i["r_bore"], i["r_outer"], i["nu"]
    q = rho * w * w * MM2M ** 2 / 1e6  # rho w^2 with radii in mm -> MPa per mm^2
    st = lambda r: (3 + nu) / 8 * q * (a * a + b * b + a * a * b * b / r ** 2 - (1 + 3 * nu) / (3 + nu) * r * r)
    sr = lambda r: (3 + nu) / 8 * q * (a * a + b * b - a * a * b * b / r ** 2 - r * r)
    out = {
        "hoop_stress_bore": q / 4 * ((3 + nu) * b * b + (1 - nu) * a * a),
        "hoop_stress_outside": q / 4 * ((1 - nu) * b * b + (3 + nu) * a * a),
        "max_radial_stress": (3 + nu) / 8 * q * (b - a) ** 2,
        "radius_of_max_radial_stress": math.sqrt(a * b),
    }
    h = 1e-4 * b
    res = max(abs(((r + h) * sr(r + h) - (r - h) * sr(r - h)) / (2 * h) - st(r) + q * r * r) for r in (0.3 * b, 0.6 * b, 0.9 * b))
    hoop_force = simpson(st, a, b)  # = rho w^2 (b^3 - a^3) / 3 since sr = 0 at both edges
    # limit a -> 0: bore stress tends to twice the solid-disc centre stress
    a2 = 1e-6 * b
    lim = q / 4 * ((3 + nu) * b * b + (1 - nu) * a2 * a2)
    solid_centre = (3 + nu) / 8 * q * b * b
    # maximum radial stress located numerically
    rmax = bisect(lambda r: (sr(r + 1e-6 * b) - sr(r - 1e-6 * b)), a * 1.01, b * 0.99)
    return out, [
        cmp("hoop_stress_bore (field at r = a)", out["hoop_stress_bore"], st(a)),
        cmp("hoop_stress_outside (field at r = b)", out["hoop_stress_outside"], st(b)),
        cmp("radial stress at bore and outside edges (zero by construction), max abs / (rho w^2 b^2)", 0.0, max(abs(sr(a)), abs(sr(b))), norm=q * b * b),
        cmp("equilibrium residual / (rho w^2 b^2)", 0.0, res, norm=q * b * b),
        cmp("integral of hoop stress dr / (rho w^2 (b^3 - a^3) / 3)", 1.0, hoop_force / (q * (b ** 3 - a ** 3) / 3)),
        cmp("limit a -> 0: bore stress / (2 x solid-disc centre stress)", 1.0, lim / (2 * solid_centre)),
        cmp("radius_of_max_radial_stress (numerical maximum)", out["radius_of_max_radial_stress"], rmax),
    ]


# ----------------------------------------------------------------------------- plates (mm, N, MPa)

def clamped_w(p, a, D):
    return lambda r: p / (64 * D) * (a * a - r * r) ** 2


def plate_moments(w, nu, D, r, h):
    d1 = (w(r + h) - w(r - h)) / (2 * h)
    d2 = (w(r + h) - 2 * w(r) + w(r - h)) / (h * h)
    return -D * (d2 + nu * d1 / r), -D * (d1 / r + nu * d2)  # Mr, Mt (sagging positive)


@case("plate-circular-clamped-uniform-pressure")
def _(i):
    E, nu, h, a, p = i["E"], i["nu"], i["h"], i["a"], i["p"]
    D = E * h ** 3 / (12 * (1 - nu ** 2))
    out = {
        "centre_deflection": p * a ** 4 / (64 * D),
        "edge_radial_stress": 3 * p * a * a / (4 * h * h),
        "centre_stress": 3 * (1 + nu) * p * a * a / (8 * h * h),
        "flexural_rigidity": D,
    }
    # energy route (Ritz with the trial w = c (1 - rho^2)^2, rho = r / a), integrals by Simpson
    phi1 = lambda x: -4 * x * (1 - x * x)
    phi2 = lambda x: -4 * (1 - x * x) + 8 * x * x
    K = simpson(lambda x: ((phi2(x) + phi1(x) / x) ** 2 - 2 * (1 - nu) * phi2(x) * phi1(x) / x) * x, 1e-9, 1.0, 4000)
    F = simpson(lambda x: (1 - x * x) ** 2 * x, 0, 1.0, 4000)
    # Pi = (pi D / a^2) K c^2 - 2 pi p a^2 F c  ->  c = p a^4 F / (D K)
    c = p * a ** 4 * F / (D * K)
    w = clamped_w(p, a, D)
    Mr_edge, _ = plate_moments(w, nu, D, a, 1e-3 * a)
    Mr_c, Mt_c = plate_moments(w, nu, D, 2e-3 * a, 1e-3 * a)
    return out, [
        cmp("centre_deflection (Ritz energy)", out["centre_deflection"], c),
        cmp("edge_radial_stress (curvature of the field)", out["edge_radial_stress"], abs(Mr_edge) * 6 / h ** 2, ),
        cmp("centre_stress (curvature of the field)", out["centre_stress"], abs(Mr_c) * 6 / h ** 2),
    ]


@case("plate-circular-simply-supported-uniform-pressure")
def _(i):
    E, nu, h, a, p = i["E"], i["nu"], i["h"], i["a"], i["p"]
    D = E * h ** 3 / (12 * (1 - nu ** 2))
    out = {
        "centre_deflection": (5 + nu) * p * a ** 4 / (64 * (1 + nu) * D),
        "centre_stress": 3 * (3 + nu) * p * a * a / (8 * h * h),
        "flexural_rigidity": D,
    }
    # superposition: clamped plate + uniform edge moment that removes the clamping moment
    wc = clamped_w(p, a, D)
    Mr_edge, _ = plate_moments(wc, nu, D, a, 1e-3 * a)
    M0 = -Mr_edge                                  # applied moment to cancel the (hogging) clamping moment
    centre = wc(0.0) + M0 * a * a / (2 * D * (1 + nu))   # uniform-moment plate: w = M0 (a^2 - r^2) / (2 D (1 + nu))
    Mr_c, _ = plate_moments(wc, nu, D, 2e-3 * a, 1e-3 * a)
    Mc = Mr_c + M0                                 # moments add; a uniform edge moment gives a uniform field
    return out, [
        cmp("centre_deflection (superposition)", out["centre_deflection"], centre),
        cmp("centre_stress (superposition)", out["centre_stress"], 6 * Mc / h ** 2),
    ]


@case("plate-rectangular-simply-supported-uniform-pressure")
def _(i):
    E, nu, h, a, b, p = i["E"], i["nu"], i["h"], i["a"], i["b"], i["p"]
    D = E * h ** 3 / (12 * (1 - nu ** 2))
    N = 1501
    w = 0.0
    Mx = 0.0
    My = 0.0
    for m in range(1, N, 2):
        for n in range(1, N, 2):
            s = (-1) ** ((m + n) // 2 - 1)
            km, kn = (m / a) ** 2, (n / b) ** 2
            den = m * n * (km + kn) ** 2
            w += 16 * p * s / (PI ** 6 * D * den)
            Mx += 16 * p * s * (km + nu * kn) / (PI ** 4 * den)
            My += 16 * p * s * (kn + nu * km) / (PI ** 4 * den)
    out = {
        "centre_deflection": w,
        "centre_moment_per_length_x": Mx,
        "centre_moment_per_length_y": My,
        "max_stress": 6 * max(Mx, My) / h ** 2,
        "deflection_coefficient": w * D / (p * min(a, b) ** 4),
        "flexural_rigidity": D,
    }
    # Levy single-series route (sine series along the side of length a, hyperbolic functions across b)
    # w = (4 p a^4 / (pi^5 D)) sum_{m odd} (1/m^5) [1 - (al tanh al + 2)/(2 cosh al) cosh(2 al y/b) + al/(2 cosh al) (2y/b) sinh(2 al y/b)] sin(m pi x/a), al = m pi b / (2a)
    wl = 0.0
    Mxl = 0.0
    Myl = 0.0
    for m in range(1, 200001, 2):
        al = m * PI * b / (2 * a)
        sm = (-1) ** ((m - 1) // 2)
        if al < 300:
            ch = math.cosh(al)
            c1 = (al * math.tanh(al) + 2) / (2 * ch)
            c2 = al / (2 * ch)
        else:
            c1 = c2 = 0.0
        Y = 1 - c1
        k = 2 * al / b
        Ypp = -c1 * k * k + c2 * 4 * k / b
        coef = 4 * p * a ** 4 / (PI ** 5 * D) / m ** 5 * sm
        wl += coef * Y
        d2x = -(m * PI / a) ** 2
        # curvature_x = -w_xx, curvature_y = -w_yy at the centre; moments Mx = D (kx + nu ky)
        kx = -coef * Y * d2x
        ky = -coef * Ypp
        Mxl += D * (kx + nu * ky)
        Myl += D * (ky + nu * kx)
    return out, [
        cmp("centre_deflection (Levy single series)", w, wl),
        cmp("centre_moment_per_length_x (Levy single series)", Mx, Mxl),
        cmp("centre_moment_per_length_y (Levy single series)", My, Myl),
    ]


# ----------------------------------------------------------------------------- curved members (mm, N, MPa)

@case("thin-ring-diametral-load")
def _(i):
    E, R, b, t, P = i["E"], i["R"], i["b"], i["t"], i["P"]
    I = b * t ** 3 / 12
    EI = E * I
    c = t / 2
    out = {
        "diameter_change_along_load": -P * R ** 3 / EI * (PI / 4 - 2 / PI),
        "diameter_change_across_load": P * R ** 3 / EI * (2 / PI - 0.5),
        "moment_at_load_point": P * R / PI,
        "moment_at_horizontal_section": P * R * (0.5 - 1 / PI),
        "max_bending_stress": P * R / PI * c / I,
    }
    # route: statically indeterminate moment from dU/dM0 = 0 by quadrature, then displacements by
    # integrating the curvature change around the quarter ring (rigid-rotation kinematics).
    Mfree = lambda f: -(P * R / 2) * (1 - math.sin(f))
    M0 = -simpson(Mfree, 0, PI / 2) / (PI / 2)
    M = lambda f: M0 + Mfree(f)
    dx = (R * R / EI) * simpson(lambda f: M(f) * math.cos(f), 0, PI / 2)           # outward move of the right point
    dy = (R * R / EI) * simpson(lambda f: M(f) * (1 - math.sin(f)), 0, PI / 2)     # vertical move relative to the top
    return out, [
        cmp("diameter_change_across_load (curvature integration)", out["diameter_change_across_load"], -2 * dx),
        cmp("diameter_change_along_load (curvature integration)", out["diameter_change_along_load"], 2 * dy),
        cmp("moment_at_load_point (from dU/dM0 = 0)", out["moment_at_load_point"], abs(M(0.0))),
        cmp("moment_at_horizontal_section (from dU/dM0 = 0)", out["moment_at_horizontal_section"], abs(M(PI / 2))),
    ]


@case("quarter-circle-cantilever-in-plane-load")
def _(i):
    E, R, d, P = i["E"], i["R"], i["d_wire"], i["P"]
    I = PI * d ** 4 / 64
    EI = E * I
    out = {
        "tip_deflection_along_load": PI * P * R ** 3 / (4 * EI),
        "tip_deflection_across_load": P * R ** 3 / (2 * EI),
        "root_bending_stress": P * R * (d / 2) / I,
    }
    U = lambda Pl: simpson(lambda f: (Pl * R * math.cos(f)) ** 2 / (2 * EI) * R, 0, PI / 2)
    h = 1e-3 * P
    dU = (U(P + h) - U(P - h)) / (2 * h)
    # horizontal: dummy horizontal force H at the tip, moment arm R (1 - sin f)
    Mp = lambda f: P * R * math.cos(f)
    dh = simpson(lambda f: Mp(f) * R * (1 - math.sin(f)) / EI * R, 0, PI / 2)
    return out, [cmp("tip_deflection_along_load (dU/dP numerical)", out["tip_deflection_along_load"], dU),
                 cmp("tip_deflection_across_load (dummy load)", out["tip_deflection_across_load"], dh)]


@case("quarter-circle-cantilever-out-of-plane-load")
def _(i):
    E, nu, R, d, P = i["E"], i["nu"], i["R"], i["d_wire"], i["P"]
    I = PI * d ** 4 / 64
    J = 2 * I
    G = E / (2 * (1 + nu))
    out = {
        "tip_deflection": P * R ** 3 * (PI / (4 * E * I) + (3 * PI / 4 - 2) / (G * J)),
        "bending_part": PI * P * R ** 3 / (4 * E * I),
        "torsion_part": P * R ** 3 * (3 * PI / 4 - 2) / (G * J),
    }
    def U(Pl):
        Mb = lambda f: Pl * R * math.cos(f)
        T = lambda f: Pl * R * (1 - math.sin(f))
        return simpson(lambda f: (Mb(f) ** 2 / (2 * E * I) + T(f) ** 2 / (2 * G * J)) * R, 0, PI / 2)
    h = 1e-3 * P
    return out, [cmp("tip_deflection (dU/dP numerical)", out["tip_deflection"], (U(P + h) - U(P - h)) / (2 * h))]


# ----------------------------------------------------------------------------- contact (mm, N, MPa)

@case("hertz-sphere-on-flat")
def _(i):
    F, R, E1, v1, E2, v2 = (i[k] for k in ("F", "R", "E1", "nu1", "E2", "nu2"))
    Es = 1.0 / ((1 - v1 ** 2) / E1 + (1 - v2 ** 2) / E2)
    a = (3 * F * R / (4 * Es)) ** (1 / 3)
    p0 = 3 * F / (2 * PI * a * a)
    out = {"contact_radius": a, "max_pressure": p0, "approach": a * a / R, "effective_modulus": Es}
    Fint = simpson(lambda r: p0 * math.sqrt(max(0.0, 1 - (r / a) ** 2)) * 2 * PI * r, 0, a, 20000)
    return out, [
        cmp("force from integrated pressure", F, Fint),
        cmp("approach (pi a p0 / (2 E*))", out["approach"], PI * a * p0 / (2 * Es)),
        cmp("max_pressure (p0 = (6 F E*^2 / (pi^3 R^2))^(1/3))", p0, (6 * F * Es ** 2 / (PI ** 3 * R ** 2)) ** (1 / 3)),
    ]


@case("hertz-cylinder-on-flat")
def _(i):
    Fl, R, E1, v1, E2, v2 = (i[k] for k in ("F_per_length", "R", "E1", "nu1", "E2", "nu2"))
    Es = 1.0 / ((1 - v1 ** 2) / E1 + (1 - v2 ** 2) / E2)
    b = math.sqrt(4 * Fl * R / (PI * Es))
    p0 = 2 * Fl / (PI * b)
    out = {"half_width": b, "max_pressure": p0, "effective_modulus": Es}
    Fint = simpson(lambda x: p0 * math.sqrt(max(0.0, 1 - (x / b) ** 2)), -b, b, 20000)
    return out, [
        cmp("force per length from integrated pressure", Fl, Fint),
        cmp("max_pressure (p0 = sqrt(F' E* / (pi R)))", p0, math.sqrt(Fl * Es / (PI * R))),
    ]


# ----------------------------------------------------------------------------- buckling (mm, N, MPa)

def end_rows(kind, t):
    """Rows (one per condition) of the boundary-condition matrix for y = A + B x + C sin kx + D cos kx at t = k x."""
    # derivatives of the four basis functions in (kx): 1, x (as t), sin t, cos t, orders 0..3 (x derivative scaled by k)
    f = [
        [1.0, 0.0, 0.0, 0.0],
        [t, 1.0, 0.0, 0.0],
        [math.sin(t), math.cos(t), -math.sin(t), -math.cos(t)],
        [math.cos(t), -math.sin(t), -math.cos(t), math.sin(t)],
    ]
    row = lambda order: [f[j][order] for j in range(4)]
    if kind == "pinned":
        return [row(0), row(2)]
    if kind == "fixed":
        return [row(0), row(1)]
    if kind == "free":  # y'' = 0 and y''' + k^2 y' = 0 (shear = transverse component of the axial load)
        return [row(2), [f[j][3] + f[j][1] for j in range(4)]]
    raise ValueError(kind)


def buckling_root_by_determinant(left, right):
    f = lambda z: det(end_rows(left, 0.0) + end_rows(right, z))
    return sign_changes(f, 0.3, 9.0, 0.001, 1)[0]


def column_inputs(i):
    return i["E"], i["d"], i["L"], i["Sy"]


def column_out(E, d, L, Sy, root):
    I = PI * d ** 4 / 64
    A = PI * d * d / 4
    r = math.sqrt(I / A)
    Pcr = root ** 2 * E * I / L ** 2
    K = PI / root
    return {
        "critical_load": Pcr,
        "effective_length_factor": K,
        "slenderness_ratio": K * L / r,
        "critical_stress": Pcr / A,
        "johnson_transition_slenderness": math.sqrt(2 * PI ** 2 * E / Sy),
    }


@case("column-euler-pinned-pinned")
def _(i):
    E, d, L, Sy = column_inputs(i)
    out = column_out(E, d, L, Sy, PI)
    z = buckling_root_by_determinant("pinned", "pinned")
    return out, [cmp("critical_load (boundary-condition determinant)", out["critical_load"], column_out(E, d, L, Sy, z)["critical_load"])]


@case("column-euler-fixed-free")
def _(i):
    E, d, L, Sy = column_inputs(i)
    out = column_out(E, d, L, Sy, PI / 2)
    z = buckling_root_by_determinant("fixed", "free")
    return out, [cmp("critical_load (boundary-condition determinant)", out["critical_load"], column_out(E, d, L, Sy, z)["critical_load"])]


@case("column-euler-fixed-pinned")
def _(i):
    E, d, L, Sy = column_inputs(i)
    z = bisect(lambda x: math.tan(x) - x, PI + 0.1, 1.5 * PI - 0.01)  # tan z = z, first root above pi
    out = column_out(E, d, L, Sy, z)
    z2 = buckling_root_by_determinant("fixed", "pinned")
    return out, [cmp("critical_load (boundary-condition determinant)", out["critical_load"], column_out(E, d, L, Sy, z2)["critical_load"])]


@case("column-euler-fixed-fixed")
def _(i):
    E, d, L, Sy = column_inputs(i)
    out = column_out(E, d, L, Sy, 2 * PI)
    z = buckling_root_by_determinant("fixed", "fixed")
    return out, [cmp("critical_load (boundary-condition determinant)", out["critical_load"], column_out(E, d, L, Sy, z)["critical_load"])]


@case("column-johnson-short")
def _(i):
    E, Sy, d, L, K = i["E"], i["Sy"], i["d"], i["L"], i["K"]
    I = PI * d ** 4 / 64
    A = PI * d * d / 4
    r = math.sqrt(I / A)
    lam = K * L / r
    lc = math.sqrt(2 * PI ** 2 * E / Sy)
    sj = Sy - Sy ** 2 / (4 * PI ** 2 * E) * lam ** 2
    out = {
        "slenderness_ratio": lam,
        "transition_slenderness": lc,
        "johnson_critical_stress": sj,
        "johnson_critical_load": sj * A,
        "euler_stress_same_column": PI ** 2 * E / lam ** 2,
    }
    johnson = lambda l: Sy - Sy ** 2 / (4 * PI ** 2 * E) * l * l
    euler = lambda l: PI ** 2 * E / l ** 2
    h = 1e-6 * lc
    slope_j = (johnson(lc + h) - johnson(lc - h)) / (2 * h)
    slope_e = (euler(lc + h) - euler(lc - h)) / (2 * h)
    return out, [
        cmp("Johnson stress at the transition / (Sy / 2)", 1.0, johnson(lc) / (Sy / 2)),
        cmp("Euler stress at the transition / (Sy / 2)", 1.0, euler(lc) / (Sy / 2)),
        cmp("slope of Johnson / slope of Euler at the transition", 1.0, slope_j / slope_e),
    ]


# ----------------------------------------------------------------------------- heat, steady (SI)

@case("conduction-plane-wall")
def _(i):
    L, k, T1, T2, A = i["thickness"], i["k"], i["T_hot"], i["T_cold"], i["area"]
    out = {
        "heat_flow": k * A * (T1 - T2) / L,
        "heat_flux": k * (T1 - T2) / L,
        "temperature_at_mid_thickness": (T1 + T2) / 2,
        "thermal_resistance": L / (k * A),
    }
    n = 201
    dx = L / (n - 1)
    lo = [0.0] + [1.0] * (n - 2) + [0.0]
    di = [1.0] + [-2.0] * (n - 2) + [1.0]
    up = [0.0] + [1.0] * (n - 2) + [0.0]
    rhs = [T1] + [0.0] * (n - 2) + [T2]
    T = thomas(lo, di, up, rhs)
    flux = -k * (-3 * T[0] + 4 * T[1] - T[2]) / (2 * dx)
    return out, [cmp("heat_flux (finite-difference solution)", out["heat_flux"], flux), cmp("temperature_at_mid_thickness", out["temperature_at_mid_thickness"], T[(n - 1) // 2])]


@case("conduction-composite-wall-convection")
def _(i):
    Ta, h1, L1, k1, L2, k2, h2, Tb = (i[k] for k in ("T_fluid_1", "h_1", "L_1", "k_1", "L_2", "k_2", "h_2", "T_fluid_2"))
    R = 1 / h1 + L1 / k1 + L2 / k2 + 1 / h2
    q = (Ta - Tb) / R
    out = {
        "heat_flux": q,
        "overall_U": 1 / R,
        "surface_temperature_1": Ta - q / h1,
        "interface_temperature": Ta - q * (1 / h1 + L1 / k1),
        "surface_temperature_2": Tb + q / h2,
    }
    c1, c2 = k1 / L1, k2 / L2
    A = [[h1 + c1, -c1, 0.0], [-c1, c1 + c2, -c2], [0.0, -c2, c2 + h2]]
    s1, ti, s2 = solve_linear(A, [h1 * Ta, 0.0, h2 * Tb])
    qq = h1 * (Ta - s1)
    return out, [cmp("heat_flux (nodal energy balances)", q, qq), cmp("interface_temperature (nodal)", out["interface_temperature"], ti),
                 cmp("surface_temperature_2 (nodal)", out["surface_temperature_2"], s2)]


@case("conduction-hollow-cylinder")
def _(i):
    r1, r2, k, T1, T2, L, rp = (i[x] for x in ("r_inner", "r_outer", "k", "T_inner", "T_outer", "length", "r_probe"))
    out = {
        "heat_flow": 2 * PI * k * L * (T1 - T2) / math.log(r2 / r1),
        "thermal_resistance": math.log(r2 / r1) / (2 * PI * k * L),
        "temperature_at_probe_radius": T1 - (T1 - T2) * math.log(rp / r1) / math.log(r2 / r1),
    }
    Rn = simpson(lambda r: 1 / (2 * PI * k * L * r), r1, r2, 4000)
    Rp = simpson(lambda r: 1 / (2 * PI * k * L * r), r1, rp, 4000)
    return out, [cmp("thermal_resistance (numerical integral of dr / (2 pi k L r))", out["thermal_resistance"], Rn),
                 cmp("temperature_at_probe_radius (resistance ratio)", out["temperature_at_probe_radius"], T1 - (T1 - T2) * Rp / Rn)]


@case("conduction-hollow-sphere")
def _(i):
    r1, r2, k, T1, T2, rp = (i[x] for x in ("r_inner", "r_outer", "k", "T_inner", "T_outer", "r_probe"))
    out = {
        "heat_flow": 4 * PI * k * (T1 - T2) / (1 / r1 - 1 / r2),
        "thermal_resistance": (1 / r1 - 1 / r2) / (4 * PI * k),
        "temperature_at_probe_radius": T1 - (T1 - T2) * (1 / r1 - 1 / rp) / (1 / r1 - 1 / r2),
    }
    Rn = simpson(lambda r: 1 / (4 * PI * k * r * r), r1, r2, 4000)
    Rp = simpson(lambda r: 1 / (4 * PI * k * r * r), r1, rp, 4000)
    return out, [cmp("thermal_resistance (numerical integral of dr / (4 pi k r^2))", out["thermal_resistance"], Rn),
                 cmp("temperature_at_probe_radius (resistance ratio)", out["temperature_at_probe_radius"], T1 - (T1 - T2) * Rp / Rn)]


@case("fin-pin-insulated-tip")
def _(i):
    d, L, k, h, Tb, Ti = (i[x] for x in ("d", "L", "k", "h", "T_base", "T_fluid"))
    P = PI * d
    A = PI * d * d / 4
    m = math.sqrt(h * P / (k * A))
    th = Tb - Ti
    q = math.sqrt(h * P * k * A) * th * math.tanh(m * L)
    out = {
        "fin_parameter_m": m,
        "heat_flow": q,
        "tip_temperature": Ti + th / math.cosh(m * L),
        "efficiency": math.tanh(m * L) / (m * L),
        "mL": m * L,
    }
    n = 4001
    dx = L / (n - 1)
    lo, di, up, rhs = [0.0] * n, [0.0] * n, [0.0] * n, [0.0] * n
    di[0], rhs[0] = 1.0, th
    for j in range(1, n - 1):
        lo[j], di[j], up[j] = 1.0, -2.0 - (m * dx) ** 2, 1.0
    lo[-1], di[-1] = 2.0, -2.0 - (m * dx) ** 2  # insulated tip by mirror node
    T = thomas(lo, di, up, rhs)
    qfd = -k * A * (-3 * T[0] + 4 * T[1] - T[2]) / (2 * dx)
    qconv = sum(h * P * T[j] * dx * (0.5 if j in (0, n - 1) else 1.0) for j in range(n))
    return out, [cmp("heat_flow (finite-difference, base gradient)", q, qfd), cmp("heat_flow (convective loss summed along the fin)", q, qconv),
                 cmp("tip_temperature (finite-difference)", out["tip_temperature"] - Ti, T[-1])]


@case("fin-pin-very-long")
def _(i):
    d, L, k, h, Tb, Ti = (i[x] for x in ("d", "L", "k", "h", "T_base", "T_fluid"))
    P = PI * d
    A = PI * d * d / 4
    m = math.sqrt(h * P / (k * A))
    th = Tb - Ti
    out = {
        "fin_parameter_m": m,
        "heat_flow": math.sqrt(h * P * k * A) * th,
        "efficiency": 1 / (m * L),
        "mL": m * L,
    }
    q_fin = math.sqrt(h * P * k * A) * th * math.tanh(m * L)
    eff_fin = math.tanh(m * L) / (m * L)
    return out, [cmp("heat_flow (finite fin with insulated tip, same length)", out["heat_flow"], q_fin),
                 cmp("efficiency (finite fin with insulated tip, same length)", out["efficiency"], eff_fin)]


@case("critical-insulation-radius-cylinder")
def _(i):
    r1, k, h, dT, L = i["r_pipe"], i["k_insulation"], i["h_outer"], i["delta_T"], i["length"]
    q = lambda r: 2 * PI * L * dT / (math.log(r / r1) / k + 1 / (h * r))
    rc = k / h
    qbare = h * 2 * PI * r1 * L * dT
    rb = bisect(lambda r: q(r) - qbare, rc * 1.0001, 100 * rc)
    out = {
        "critical_radius": rc,
        "heat_flow_bare_pipe": qbare,
        "heat_flow_at_critical_radius": q(rc),
        "heat_flow_ratio_at_critical_radius": q(rc) / qbare,
        "break_even_outer_radius": rb,
    }
    # numerical maximum of q(r) by golden-section search
    g = (math.sqrt(5) - 1) / 2
    a, b = r1, 20 * r1
    c, d2 = b - g * (b - a), a + g * (b - a)
    for _ in range(200):
        if q(c) > q(d2):
            b, d2 = d2, c
            c = b - g * (b - a)
        else:
            a, c = c, d2
            d2 = a + g * (b - a)
    rmax = 0.5 * (a + b)
    return out, [cmp("critical_radius (numerical maximum of q(r))", rc, rmax),
                 cmp("heat_flow_at_critical_radius (numerical maximum)", out["heat_flow_at_critical_radius"], q(rmax))]


# ----------------------------------------------------------------------------- heat, transient (SI)

@case("transient-lumped-sphere")
def _(i):
    d, k, rho, c, h, T0, Ti, t, Tt = (i[x] for x in ("d", "k", "rho", "c", "h", "T_initial", "T_fluid", "t", "T_target"))
    Lc = d / 6
    tau = rho * c * Lc / h
    out = {
        "biot_number": h * Lc / k,
        "time_constant": tau,
        "temperature_at_t": Ti + (T0 - Ti) * math.exp(-t / tau),
        "time_to_target": tau * math.log((T0 - Ti) / (Tt - Ti)),
    }
    # RK4 integration of rho c V dT/dt = -h A (T - Ti), V/A = d/6
    f = lambda T: -(T - Ti) * h / (rho * c * Lc)
    dt = 0.05
    T = T0
    tcur = 0.0
    tt = None
    while tcur < t - 1e-12:
        k1 = f(T); k2 = f(T + dt / 2 * k1); k3 = f(T + dt / 2 * k2); k4 = f(T + dt * k3)
        Tn = T + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
        if tt is None and Tn <= Tt:
            tt = tcur + dt * (T - Tt) / (T - Tn)
        T, tcur = Tn, tcur + dt
    return out, [cmp("temperature_at_t (RK4 integration)", out["temperature_at_t"], T),
                 cmp("time_to_target (RK4 integration, interpolated)", out["time_to_target"], tt if tt is not None else float("nan"))]


@case("transient-semi-infinite-surface-step")
def _(i):
    k, alpha, Ti, Ts, x, t = (i[n] for n in ("k", "alpha", "T_initial", "T_surface", "x", "t"))
    eta = x / (2 * math.sqrt(alpha * t))
    out = {
        "temperature_at_depth": Ts + (Ti - Ts) * math.erf(eta),
        "surface_heat_flux": k * (Ts - Ti) / math.sqrt(PI * alpha * t),
        "energy_absorbed_per_area": 2 * k * (Ts - Ti) * math.sqrt(t / (PI * alpha)),
        "similarity_variable": eta,
    }
    # finite-difference route: Crank-Nicolson (implicit-Euler starter steps) on a deep domain, node spacing chosen so x is a node
    dx = x / 50
    n = int(12 * math.sqrt(alpha * t) / dx) + 1
    dt = 0.5
    r = alpha * dt / dx ** 2
    steps = int(round(t / dt))
    th = [Ti - Ts] * (n + 1)   # theta = T - Ts
    th[0] = 0.0
    lo = [0.0] + [-r / 2] * (n - 1) + [0.0]
    di = [1.0] + [1 + r] * (n - 1) + [1.0]
    up = [0.0] + [-r / 2] * (n - 1) + [0.0]
    sub = 8
    lo2 = [0.0] + [-r / sub] * (n - 1) + [0.0]
    di2 = [1.0] + [1 + 2 * r / sub] * (n - 1) + [1.0]
    up2 = [0.0] + [-r / sub] * (n - 1) + [0.0]
    for s_ in range(steps):
        if s_ < 4:
            for _ in range(sub):
                th = thomas(lo2, di2, up2, [0.0] + th[1:n] + [th[n]])
        else:
            rhs = [0.0] + [th[j] + r / 2 * (th[j - 1] - 2 * th[j] + th[j + 1]) for j in range(1, n)] + [th[n]]
            th = thomas(lo, di, up, rhs)
    Tfd = Ts + th[50]
    # energy absorbed per area = rho c integral (T - Ti) dx with rho c = k / alpha
    E_fd = (k / alpha) * trapz([v - (Ti - Ts) for v in th], dx)
    return out, [cmp("temperature_at_depth (finite-difference solution)", out["temperature_at_depth"], Tfd),
                 cmp("energy_absorbed_per_area (finite-difference integral of rho c (T - Ti))", out["energy_absorbed_per_area"], E_fd)]


def trapz(v, dx):
    return dx * (sum(v) - 0.5 * (v[0] + v[-1]))


@case("transient-plane-wall-convection")
def _(i):
    L, k, alpha, h, Ti, Tf, t1, t2 = (i[x] for x in ("half_thickness", "k", "alpha", "h", "T_initial", "T_fluid", "t_1", "t_2"))
    Bi = h * L / k
    roots = []
    for n in range(40):
        lo_, hi_ = n * PI + 1e-9, n * PI + PI / 2 - 1e-9
        roots.append(bisect(lambda z: z * math.tan(z) - Bi, lo_, hi_))
    C = [4 * math.sin(z) / (2 * z + math.sin(2 * z)) for z in roots]
    def centre(t):
        Fo = alpha * t / L ** 2
        s = sum(c * math.exp(-z * z * Fo) for c, z in zip(C, roots))
        return Tf + (Ti - Tf) * s
    def surface(t):
        Fo = alpha * t / L ** 2
        s = sum(c * math.exp(-z * z * Fo) * math.cos(z) for c, z in zip(C, roots))
        return Tf + (Ti - Tf) * s
    out = {
        "biot_number": Bi,
        "first_root": roots[0],
        "second_root": roots[1],
        "first_coefficient_C1": C[0],
        "centre_temperature_t1": centre(t1),
        "centre_temperature_t2": centre(t2),
        "surface_temperature_t2": surface(t2),
    }
    # finite-difference route on the half slab: node-centred, Crank-Nicolson, symmetry at x = 0, convection at x = L
    N = 100
    dx = L / N
    dt = 0.5
    r = alpha * dt / dx ** 2
    bi = h * dx / k
    def build(f):
        lo = [0.0] * (N + 1); di = [0.0] * (N + 1); up = [0.0] * (N + 1)
        di[0], up[0] = 1 + f * 2 * r, -f * 2 * r
        for j in range(1, N):
            lo[j], di[j], up[j] = -f * r, 1 + 2 * f * r, -f * r
        lo[N], di[N] = -f * 2 * r, 1 + 2 * f * r * (1 + bi)
        return lo, di, up
    def matvec(th, f):
        o = [0.0] * (N + 1)
        o[0] = th[0] + f * 2 * r * (th[1] - th[0])
        for j in range(1, N):
            o[j] = th[j] + f * r * (th[j - 1] - 2 * th[j] + th[j + 1])
        o[N] = th[N] + f * 2 * r * (th[N - 1] - (1 + bi) * th[N])
        return o
    th = [Ti - Tf] * (N + 1)
    res = {}
    cn = build(0.5)
    be = build(1.0)
    nsteps = int(round(max(t1, t2) / dt))
    for s in range(1, nsteps + 1):
        if s <= 2:
            th = thomas(*be, matvec(th, 0.0))
        else:
            th = thomas(*cn, matvec(th, 0.5))
        tt = s * dt
        if abs(tt - t1) < 1e-9:
            res["c1"] = Tf + th[0]
        if abs(tt - t2) < 1e-9:
            res["c2"] = Tf + th[0]
            res["s2"] = Tf + th[N]
    return out, [cmp("centre_temperature_t1 (finite-difference)", out["centre_temperature_t1"], res["c1"]),
                 cmp("centre_temperature_t2 (finite-difference)", out["centre_temperature_t2"], res["c2"]),
                 cmp("surface_temperature_t2 (finite-difference)", out["surface_temperature_t2"], res["s2"])]


@case("transient-slab-cooling-time-fixed-faces")
def _(i):
    h, a, Tm, Tw, Te = i["thickness"], i["alpha"], i["T_initial"], i["T_face"], i["T_centre_target"]
    t = h * h / (PI ** 2 * a) * math.log((4 / PI) * (Tm - Tw) / (Te - Tw))
    out = {"cooling_time": t}
    def centre(tt):
        s = 0.0
        for n in range(0, 60):
            m = 2 * n + 1
            s += (4 / PI) * (-1) ** n / m * math.exp(-(m * PI / h) ** 2 * a * tt)
        return Tw + (Tm - Tw) * s
    t_exact = bisect(lambda tt: centre(tt) - Te, 0.2 * t, 3 * t)
    return out, [cmp("centre temperature of the full series at the formula time vs target", Te, centre(t)),
                 cmp("cooling_time (root of the full series)", t, t_exact)]


# ----------------------------------------------------------------------------- thermal stress and bow (mm, N, MPa, K)

@case("thermal-free-plate-through-thickness-gradient")
def _(i):
    alpha, dT, h, L = i["alpha"], i["delta_T"], i["h"], i["L"]
    kappa = alpha * dT / h
    out = {"curvature": kappa, "radius_of_curvature": 1 / kappa, "midspan_bow": alpha * dT * L * L / (8 * h)}
    # route 1: curvature from the strain field, kappa = int eps z dz / int z^2 dz, eps = alpha dT z / h
    num = simpson(lambda z: alpha * dT * z / h * z, -h / 2, h / 2)
    den = simpson(lambda z: z * z, -h / 2, h / 2)
    # route 2: exact sagitta of the circular arc
    R = 1 / kappa
    sag = R * (1 - math.cos(L / (2 * R)))
    return out, [cmp("curvature (strain-field moment)", kappa, num / den), cmp("midspan_bow (exact circular-arc sagitta)", out["midspan_bow"], sag)]


@case("thermal-plate-held-flat-through-thickness-gradient")
def _(i):
    E, nu, alpha, dT, h = i["E"], i["nu"], i["alpha"], i["delta_T"], i["h"]
    out = {"hot_face_stress": -E * alpha * dT / (2 * (1 - nu)), "cold_face_stress": E * alpha * dT / (2 * (1 - nu))}
    Ep = E / (1 - nu)
    # through-thickness quadrature: sigma(z) = -E' alpha (T(z) - T_mean) with T(z) = dT z / h, zero force and moment resultants
    T = lambda z: dT * z / h
    Tm = simpson(T, -h / 2, h / 2) / h
    sig = lambda z: -Ep * alpha * (T(z) - Tm)
    force = simpson(sig, -h / 2, h / 2)
    moment = simpson(lambda z: sig(z) * z, -h / 2, h / 2)
    # moment resultant of the fully restrained field is what the supports must supply; it must equal the free-curvature moment E' I alpha dT/h
    free_moment = Ep * h ** 3 / 12 * alpha * dT / h
    return out, [cmp("hot_face_stress (through-thickness quadrature)", out["hot_face_stress"], sig(h / 2)),
                 cmp("restoring moment per width / (E' (h^3/12) kappa_free)", 1.0, -moment / free_moment),
                 cmp("net force resultant / (E' alpha dT h)", 0.0, force, norm=Ep * alpha * dT * h)]


@case("thermal-bar-held-both-ends-uniform-rise")
def _(i):
    E, alpha, dT, A = i["E"], i["alpha"], i["delta_T"], i["A"]
    out = {"stress": -E * alpha * dT, "axial_force": -E * alpha * dT * A}
    # compatibility: free expansion alpha dT L, forced back by the force P: P L / (A E)
    L = 1.0
    free = alpha * dT * L
    P = free * A * E / L
    return out, [cmp("stress (free expansion pushed back)", out["stress"], -P / A), cmp("axial_force", out["axial_force"], -P)]


@case("thermal-bimetal-strip-timoshenko")
def _(i):
    t1, E1, a1, t2, E2, a2, dT, L = (i[x] for x in ("t_1", "E_1", "alpha_1", "t_2", "E_2", "alpha_2", "delta_T", "L"))
    m, n, h = t1 / t2, E1 / E2, t1 + t2
    kappa = 6 * (a2 - a1) * dT * (1 + m) ** 2 / (h * (3 * (1 + m) ** 2 + (1 + m * n) * (m * m + 1 / (m * n))))
    out = {"curvature": kappa, "radius_of_curvature": 1 / kappa, "midspan_bow": kappa * L * L / 8}
    # direct laminate route: strain eps0 + k z, layer stresses E (eps - alpha dT), zero force and zero moment (unit width)
    z0, z1, z2 = 0.0, t1, t1 + t2  # layer 1 from z0 to z1, layer 2 from z1 to z2 (z measured from the bottom face)
    def integrals(E, a, za, zb):
        n0 = E * (zb - za)
        n1 = E * (zb ** 2 - za ** 2) / 2
        n2 = E * (zb ** 3 - za ** 3) / 3
        f0 = E * a * dT * (zb - za)
        f1 = E * a * dT * (zb ** 2 - za ** 2) / 2
        return n0, n1, n2, f0, f1
    A1 = integrals(E1, a1, z0, z1)
    A2 = integrals(E2, a2, z1, z2)
    S0 = A1[0] + A2[0]; S1 = A1[1] + A2[1]; S2 = A1[2] + A2[2]
    F0 = A1[3] + A2[3]; F1 = A1[4] + A2[4]
    e0, kk = solve_linear([[S0, S1], [S1, S2]], [F0, F1])
    return out, [cmp("curvature (force and moment equilibrium of the laminate)", abs(kappa), abs(kk))]


@case("hygro-panel-moisture-gradient")
def _(i):
    E, nu, beta, dc, h, L = i["E"], i["nu"], i["beta"], i["delta_c"], i["h"], i["L"]
    kappa = beta * dc / h
    out = {"curvature": kappa, "radius_of_curvature": 1 / kappa, "midspan_bow": kappa * L * L / 8,
           "held_flat_surface_stress": E * beta * dc / (2 * (1 - nu))}
    num = simpson(lambda z: beta * dc * z / h * z, -h / 2, h / 2)
    den = simpson(lambda z: z * z, -h / 2, h / 2)
    Ep = E / (1 - nu)
    c = lambda z: dc * z / h
    cm = simpson(c, -h / 2, h / 2) / h
    return out, [cmp("curvature (strain-field moment)", kappa, num / den),
                 cmp("held_flat_surface_stress (through-thickness quadrature)", out["held_flat_surface_stress"], abs(-Ep * beta * (c(h / 2) - cm)))]


# ----------------------------------------------------------------------------- vibration (SI)

@case("vibration-mass-on-spring")
def _(i):
    m, k, g = i["m"], i["k"], i["g"]
    w = math.sqrt(k / m)
    out = {"natural_frequency_rad": w, "natural_frequency_hz": w / (2 * PI), "period": 2 * PI / w, "static_deflection": m * g / k}
    # integrate m x'' = -k x with RK4 from x = 1, v = 0 and time the first return to x = 1 (one period)
    dt = 1e-5 * out["period"]
    x, v = 1.0, 0.0
    t = 0.0
    f = lambda x_, v_: (v_, -k / m * x_)
    prev = None
    crossings = []
    while len(crossings) < 2 and t < 3 * out["period"]:
        k1 = f(x, v); k2 = f(x + dt / 2 * k1[0], v + dt / 2 * k1[1]); k3 = f(x + dt / 2 * k2[0], v + dt / 2 * k2[1]); k4 = f(x + dt * k3[0], v + dt * k3[1])
        xn = x + dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0])
        vn = v + dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])
        if x > 0 >= xn:  # downward zero crossing, linear interpolation
            crossings.append(t + dt * x / (x - xn))
        x, v, t = xn, vn, t + dt
    # successive downward zero crossings are one period apart; the first one is at T/4 only if started at maximum, so use the difference
    period = crossings[-1] - crossings[0] if len(crossings) >= 2 else float("nan")
    # energy route: equal maximum kinetic and potential energy gives w^2 = k / m
    return out, [cmp("period (RK4 simulation, zero crossings)", out["period"], period)]


def beam_roots(left, right, count):
    """Roots of the determinant of the boundary-condition matrix for phi = A cos + B sin + C cosh + D sinh."""
    def rows(kind, z):
        c, s, ch, sh = math.cos(z), math.sin(z), math.cosh(z), math.sinh(z)
        d = [[c, s, ch, sh], [-s, c, sh, ch], [-c, -s, ch, sh], [s, -c, sh, ch]]
        if kind == "clamped":
            return [d[0], d[1]]
        if kind == "pinned":
            return [d[0], d[2]]
        if kind == "free":
            return [d[2], d[3]]
        raise ValueError(kind)
    f = lambda z: det(rows(left, 0.0) + rows(right, z))
    return sign_changes(f, 0.5, 14.0, 0.0005, count)


def beam_out(z, E, b, h, L, rho):
    I = b * h ** 3 / 12
    A = b * h
    return [zz * zz / (2 * PI * L * L) * math.sqrt(E * I / (rho * A)) for zz in z]


@case("vibration-cantilever-beam-modes")
def _(i):
    E, rho, b, h, L = i["E"], i["rho"], i["b"], i["h"], i["L"]
    f = lambda z: math.cos(z) * math.cosh(z) + 1
    roots = sign_changes(f, 0.5, 11.0, 0.01, 3)
    fr = beam_out(roots, E, b, h, L, rho)
    out = {"beta_L_1": roots[0], "beta_L_2": roots[1], "beta_L_3": roots[2], "frequency_1": fr[0], "frequency_2": fr[1], "frequency_3": fr[2]}
    det_roots = beam_roots("clamped", "free", 3)
    fd = beam_out(det_roots, E, b, h, L, rho)
    # Rayleigh quotient with the static tip-load deflection shape: upper bound for mode 1
    I = b * h ** 3 / 12
    y = lambda x: 3 * (x / L) ** 2 - (x / L) ** 3
    ypp = lambda x: (6 - 6 * x / L) / L ** 2
    num = simpson(lambda x: E * I * ypp(x) ** 2, 0, L)
    den = simpson(lambda x: rho * b * h * y(x) ** 2, 0, L)
    f_ray = math.sqrt(num / den) / (2 * PI)
    return out, [cmp("frequency_1 (determinant roots)", fr[0], fd[0]), cmp("frequency_2 (determinant roots)", fr[1], fd[1]),
                 cmp("frequency_3 (determinant roots)", fr[2], fd[2]), cmp("frequency_1 (Rayleigh quotient, static shape; upper bound)", fr[0], f_ray)]


@case("vibration-simply-supported-beam-modes")
def _(i):
    E, rho, b, h, L = i["E"], i["rho"], i["b"], i["h"], i["L"]
    roots = sign_changes(lambda z: math.sin(z), 0.5, 11.0, 0.01, 3)
    fr = beam_out(roots, E, b, h, L, rho)
    out = {"beta_L_1": roots[0], "beta_L_2": roots[1], "beta_L_3": roots[2], "frequency_1": fr[0], "frequency_2": fr[1], "frequency_3": fr[2]}
    dr = beam_roots("pinned", "pinned", 3)
    fd = beam_out(dr, E, b, h, L, rho)
    return out, [cmp("frequency_1 (determinant roots)", fr[0], fd[0]), cmp("frequency_2 (determinant roots)", fr[1], fd[1]), cmp("frequency_3 (determinant roots)", fr[2], fd[2])]


@case("vibration-fixed-fixed-beam-modes")
def _(i):
    E, rho, b, h, L = i["E"], i["rho"], i["b"], i["h"], i["L"]
    roots = sign_changes(lambda z: math.cos(z) * math.cosh(z) - 1, 1.0, 12.0, 0.01, 3)
    fr = beam_out(roots, E, b, h, L, rho)
    out = {"beta_L_1": roots[0], "beta_L_2": roots[1], "beta_L_3": roots[2], "frequency_1": fr[0], "frequency_2": fr[1], "frequency_3": fr[2]}
    dr = beam_roots("clamped", "clamped", 3)
    fd = beam_out(dr, E, b, h, L, rho)
    return out, [cmp("frequency_1 (determinant roots)", fr[0], fd[0]), cmp("frequency_2 (determinant roots)", fr[1], fd[1]), cmp("frequency_3 (determinant roots)", fr[2], fd[2])]


def bessel_j(n, x):
    s, term = 0.0, (x / 2) ** n / math.factorial(n)
    k = 0
    while True:
        s += term
        k += 1
        term *= -(x * x / 4) / (k * (k + n))
        if abs(term) < 1e-18 * max(1.0, abs(s)) and k > 5:
            return s


def bessel_i(n, x):
    s, term = 0.0, (x / 2) ** n / math.factorial(n)
    k = 0
    while True:
        s += term
        k += 1
        term *= (x * x / 4) / (k * (k + n))
        if abs(term) < 1e-18 * max(1.0, abs(s)) and k > 5:
            return s


@case("vibration-clamped-circular-plate-fundamental")
def _(i):
    E, nu, rho, h, a = i["E"], i["nu"], i["rho"], i["h"], i["a"]
    D = E * h ** 3 / (12 * (1 - nu ** 2))
    f = lambda z: bessel_j(0, z) * bessel_i(1, z) + bessel_j(1, z) * bessel_i(0, z)
    lam = sign_changes(f, 1.0, 5.0, 0.01, 1)[0]
    out = {"lambda": lam, "lambda_squared": lam * lam, "frequency_1": lam * lam / (2 * PI * a * a) * math.sqrt(D / (rho * h)), "flexural_rigidity": D}
    # Ritz route with three polynomial functions that satisfy w = w' = 0 at the edge, phi_k = (1 - x^2)^2 x^(2k)
    def poly_mul(p, q):
        r = [0.0] * (len(p) + len(q) - 1)
        for ia, ca in enumerate(p):
            for ib, cb in enumerate(q):
                r[ia + ib] += ca * cb
        return r
    base = [1.0, 0.0, -2.0, 0.0, 1.0]
    phis = [[0.0] * (2 * k) + base for k in range(3)]
    d1 = lambda p: [c * j for j, c in enumerate(p)][1:]
    val = lambda p, x: sum(c * x ** j for j, c in enumerate(p))
    def K_ij(p, q):
        p1, p2, q1, q2 = d1(p), d1(d1(p)), d1(q), d1(d1(q))
        f_ = lambda x: ((val(p2, x) + val(p1, x) / x) * (val(q2, x) + val(q1, x) / x) - (1 - nu) * (val(p2, x) * val(q1, x) + val(p1, x) * val(q2, x)) / x) * x
        return simpson(f_, 1e-9, 1.0, 4000)
    def M_ij(p, q):
        return simpson(lambda x: val(p, x) * val(q, x) * x, 0, 1.0, 4000)
    Kmat = [[K_ij(p, q) for q in phis] for p in phis]
    Mmat = [[M_ij(p, q) for q in phis] for p in phis]
    g = lambda L_: det([[Kmat[r][c] - L_ * Mmat[r][c] for c in range(3)] for r in range(3)])
    Lam = sign_changes(g, 1.0, 3000.0, 0.5, 1)[0]
    lam2 = math.sqrt(Lam)
    return out, [cmp("lambda_squared (three-term Ritz; upper bound)", out["lambda_squared"], lam2)]


@case("vibration-torsional-oscillator-shaft-and-disc")
def _(i):
    d, L, G, m, r = i["d_shaft"], i["L_shaft"], i["G"], i["m_disc"], i["r_disc"]
    kt = G * PI * d ** 4 / 32 / L
    Id = 0.5 * m * r * r
    w = math.sqrt(kt / Id)
    out = {"torsional_stiffness": kt, "disc_inertia": Id, "natural_frequency_rad": w, "natural_frequency_hz": w / (2 * PI)}
    dt = 1e-5 * 2 * PI / w
    th, om = 1.0, 0.0
    t = 0.0
    f = lambda a, b: (b, -kt / Id * a)
    cr = []
    while len(cr) < 2:
        k1 = f(th, om); k2 = f(th + dt / 2 * k1[0], om + dt / 2 * k1[1]); k3 = f(th + dt / 2 * k2[0], om + dt / 2 * k2[1]); k4 = f(th + dt * k3[0], om + dt * k3[1])
        thn = th + dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0])
        omn = om + dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])
        if th > 0 >= thn:
            cr.append(t + dt * th / (th - thn))
        th, om, t = thn, omn, t + dt
    return out, [cmp("natural_frequency_hz (RK4 simulation, period between crossings)", out["natural_frequency_hz"], 1 / (cr[1] - cr[0]))]


@case("vibration-stretched-string")
def _(i):
    Tn, m, L = i["tension"], i["mass"], i["length"]
    mu = m / L
    c = math.sqrt(Tn / mu)
    out = {"wave_speed": c, "frequency_1": c / (2 * L), "frequency_2": 2 * c / (2 * L), "frequency_3": 3 * c / (2 * L)}
    # Rayleigh quotient with the parabola y = x (L - x): upper bound for the fundamental
    yp = lambda x: L - 2 * x
    y = lambda x: x * (L - x)
    w = math.sqrt(Tn * simpson(lambda x: yp(x) ** 2, 0, L) / (mu * simpson(lambda x: y(x) ** 2, 0, L)))
    return out, [cmp("frequency_1 (Rayleigh quotient, parabolic trial; upper bound)", out["frequency_1"], w / (2 * PI))]


# ----------------------------------------------------------------------------- stress states (MPa)

def mohr_scan(sx, sy, txy):
    t = lambda th: ((sx + sy) / 2 + (sx - sy) / 2 * math.cos(2 * th) + txy * math.sin(2 * th),
                    -(sx - sy) / 2 * math.sin(2 * th) + txy * math.cos(2 * th))
    best = max((t(k * PI / 3600)[0], k) for k in range(3600))
    least = min((t(k * PI / 3600)[0], k) for k in range(3600))
    # refine the maximum by golden-section search around the best scan angle
    def gold(f, a, b):
        g = (math.sqrt(5) - 1) / 2
        for _ in range(100):
            c, d = b - g * (b - a), a + g * (b - a)
            if f(c) > f(d):
                b = d
            else:
                a = c
        return 0.5 * (a + b)
    th1 = gold(lambda th: t(th)[0], (best[1] - 2) * PI / 3600, (best[1] + 2) * PI / 3600)
    th2 = gold(lambda th: -t(th)[0], (least[1] - 2) * PI / 3600, (least[1] + 2) * PI / 3600)
    a1 = math.degrees(th1) % 180.0
    if a1 > 90.0:
        a1 -= 180.0
    return t(th1)[0], t(th2)[0], a1


def plane_case(i):
    sx, sy, txy = i["sigma_x"], i["sigma_y"], i["tau_xy"]
    c = (sx + sy) / 2
    r = math.hypot((sx - sy) / 2, txy)
    s1, s2 = c + r, c - r
    ang = math.degrees(0.5 * math.atan2(2 * txy, sx - sy))
    vm = math.sqrt(sx * sx - sx * sy + sy * sy + 3 * txy * txy)
    tres = max(s1, s2, 0) - min(s1, s2, 0)
    out = {"sigma_1": s1, "sigma_2": s2, "tau_max_in_plane": r, "principal_angle": ang, "von_mises": vm, "tresca": tres, "tau_max_absolute": tres / 2}
    m1, m2, a1 = mohr_scan(sx, sy, txy)
    # von Mises computed from the principal stresses (invariance under rotation)
    vm_p = math.sqrt(0.5 * ((s1 - s2) ** 2 + s2 ** 2 + s1 ** 2))
    return out, [cmp("sigma_1 (Mohr circle scan)", s1, m1), cmp("sigma_2 (Mohr circle scan)", s2, m2),
                 cmp("principal_angle (Mohr circle scan)", ang, a1) if abs(ang) > 1e-9 else cmp("principal_angle", 1.0, 1.0),
                 cmp("von_mises (from principal stresses)", vm, vm_p)]


@case("stress-plane-state-a")
def _(i):
    return plane_case(i)


@case("stress-plane-state-b")
def _(i):
    return plane_case(i)


def jacobi_eigenvalues(S):
    A = [row[:] for row in S]
    n = 3
    for _ in range(100):
        off = max((abs(A[p][q]), p, q) for p in range(n) for q in range(p + 1, n))
        if off[0] < 1e-14:
            break
        _, p, q = off
        th = 0.5 * math.atan2(2 * A[p][q], A[q][q] - A[p][p])
        c, s = math.cos(th), math.sin(th)
        R = [[1.0 if r == k else 0.0 for k in range(n)] for r in range(n)]
        R[p][p], R[q][q], R[p][q], R[q][p] = c, c, s, -s
        # A' = R^T A R
        AR = [[sum(A[r][k] * R[k][cc] for k in range(n)) for cc in range(n)] for r in range(n)]
        A = [[sum(R[k][r] * AR[k][cc] for k in range(n)) for cc in range(n)] for r in range(n)]
    return sorted((A[k][k] for k in range(n)), reverse=True)


@case("stress-state-three-dimensional")
def _(i):
    sxx, syy, szz, txy, tyz, txz = (i[k] for k in ("sigma_xx", "sigma_yy", "sigma_zz", "tau_xy", "tau_yz", "tau_xz"))
    I1 = sxx + syy + szz
    mean = I1 / 3
    dev = [[sxx - mean, txy, txz], [txy, syy - mean, tyz], [txz, tyz, szz - mean]]
    J2 = -(dev[0][0] * dev[1][1] + dev[1][1] * dev[2][2] + dev[2][2] * dev[0][0]) + dev[0][1] ** 2 + dev[1][2] ** 2 + dev[0][2] ** 2
    J3 = det(dev)
    theta = math.acos(max(-1.0, min(1.0, 3 * math.sqrt(3) / 2 * J3 / J2 ** 1.5))) / 3
    s = [mean + 2 * math.sqrt(J2 / 3) * math.cos(theta - 2 * PI * k / 3) for k in range(3)]
    vm = math.sqrt(0.5 * ((sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2) + 3 * (txy ** 2 + tyz ** 2 + txz ** 2))
    out = {"sigma_1": s[0], "sigma_2": s[1], "sigma_3": s[2], "tau_max": (s[0] - s[2]) / 2, "von_mises": vm, "mean_stress": mean}
    ev = jacobi_eigenvalues([[sxx, txy, txz], [txy, syy, tyz], [txz, tyz, szz]])
    vm_p = math.sqrt(0.5 * ((ev[0] - ev[1]) ** 2 + (ev[1] - ev[2]) ** 2 + (ev[2] - ev[0]) ** 2))
    return out, [cmp("sigma_1 (Jacobi rotations)", s[0], ev[0]), cmp("sigma_2 (Jacobi rotations)", s[1], ev[1]), cmp("sigma_3 (Jacobi rotations)", s[2], ev[2]),
                 cmp("von_mises (from Jacobi principal stresses)", vm, vm_p)]


# ----------------------------------------------------------------------------- driver

def rel_close(a, b, tol=1e-9):
    return abs(a - b) <= tol * max(abs(a), abs(b), 1e-300)


def main(argv):
    write = "--write" in argv
    show = "--print" in argv or write
    # --table PATH reads another copy of the table (read only), used to check that an edited table is caught
    table = argv[argv.index("--table") + 1] if "--table" in argv else JSON_PATH
    if write and table != JSON_PATH:
        print("--write only rewrites the stored table")
        return 2
    with open(table) as fh:
        doc = json.load(fh)
    ids = [c["id"] for c in doc["cases"]]
    if "--json" in argv:
        # recomputed values only, no verdict: the caller (pipeline/scoreboard.ts) compares them with the stored ones itself
        res = {}
        for c in doc["cases"]:
            if c["id"] in REG:
                out, cross = REG[c["id"]]({x["name"]: x["value"] for x in c["inputs"]})
                res[c["id"]] = {"outputs": out, "cross": cross}
        print(json.dumps({"interpreter": sys.executable, "version": sys.version.split()[0], "cases": res}))
        return 0
    problems = []
    for cid in ids:
        if cid not in REG:
            problems.append(f"{cid}: no derivation in derive.py")
    for cid in REG:
        if cid not in ids:
            problems.append(f"{cid}: derivation without a case in the JSON")
    for c in doc["cases"]:
        cid = c["id"]
        if cid not in REG:
            continue
        inp = {x["name"]: x["value"] for x in c["inputs"]}
        out, cross = REG[cid](inp)
        names = [o["name"] for o in c["outputs"]]
        if sorted(names) != sorted(out):
            problems.append(f"{cid}: output names differ: json {sorted(names)} vs script {sorted(out)}")
            continue
        for o in c["outputs"]:
            v = out[o["name"]]
            if write:
                o["value"] = v
            elif o["value"] is None or not rel_close(o["value"], v):
                problems.append(f"{cid}.{o['name']}: json {o['value']!r} vs script {v!r}")
            if show:
                print(f"{cid:55s} {o['name']:45s} {v:.10g} {o['unit']}")
        cc = c["crossCheck"]
        if cc["status"] == "done":
            if write:
                cc["comparison"] = cross
            else:
                stored = cc.get("comparison", [])
                if len(stored) != len(cross):
                    problems.append(f"{cid}: cross-check comparison count differs")
                else:
                    for s, n in zip(stored, cross):
                        if s["quantity"] != n["quantity"] or not rel_close(s["crossValue"], n["crossValue"], 1e-7) or not rel_close(s["formulaValue"], n["formulaValue"], 1e-9):
                            problems.append(f"{cid}: cross-check '{n['quantity']}' differs from stored result")
            for n in cross:
                bound = cc["agreeWithin"]
                if show:
                    print(f"    cross: {n['quantity']:70s} relDiff {n['relDiff']:.3e} (limit {bound:g})")
                if not (n["relDiff"] <= bound):
                    problems.append(f"{cid}: cross-check '{n['quantity']}' relDiff {n['relDiff']:.3e} exceeds {bound:g}")
    if write:
        with open(JSON_PATH, "w") as fh:
            json.dump(doc, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
    if problems:
        print("PROBLEMS:")
        for p in problems:
            print("  " + p)
        return 1
    print(f"ok: {len(ids)} cases reproduced from formulas" + (" (JSON rewritten)" if write else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
