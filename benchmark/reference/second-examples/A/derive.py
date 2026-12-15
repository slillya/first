#!/usr/bin/env python3
"""Second-author worked examples, derived independently from first principles.
Run: python3 -I derive.py  -> writes examples.json and left-out.json next to this file.
All mechanics is done in SI base units (m, N, Pa, kg, s, K) and converted to the
interface units with explicit factors below.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# ---- explicit unit factors -------------------------------------------------
MM = 1e-3          # m per mm
MM2 = 1e-6         # m^2 per mm^2
MM3 = 1e-9         # m^3 per mm^3
MM4 = 1e-12        # m^4 per mm^4
MPA = 1e6          # Pa per MPa
UM = 1e-6          # m per um
UM_PER_M_K = 1e-6  # (1/K) per um/(m.K)
DEG = math.pi / 180.0
TO_MM = 1e3        # mm per m
TO_MM2 = 1e6
TO_MM3 = 1e9
TO_MM4 = 1e12
TO_MPA = 1e-6      # MPa per Pa
TO_UM = 1e6        # um per m
N_PER_M_TO_N_PER_MM = 1e-3

EX = []


def add(id_, case, args, expect, tol, basis, conf, check, derivation, note=""):
    EX.append({"id": id_, "case": case, "args": args, "expect": expect,
               "tolerance": tol, "basis": basis, "confidence": conf,
               "summaryCheck": check, "derivation": derivation, "note": note})


# ===================== snap-fits ==========================================
def taper_J(kind, n=20000):
    """Integral J = int_0^1 (1-u)^2 / f(u) du, f = I(u)/I_root (Simpson).
    Root strain / tip deflection = t/(2 J L^2)  => C = 2 J."""
    def f(u):
        if kind == "constant":
            return 1.0
        if kind == "taper-thickness":
            return (1 - u / 2) ** 3          # t(u) = t0 (1 - u/2) -> I ~ t^3
        if kind == "taper-width":
            return 1 - 0.75 * u              # b(u) = b0 (1 - 3u/4) -> I ~ b
    h = 1.0 / n
    s = 0.0
    for i in range(n + 1):
        u = i * h
        w = 1 if i in (0, n) else (4 if i % 2 else 2)
        s += w * (1 - u) ** 2 / f(u)
    return s * h / 3


def C_exact(kind):
    """Closed forms of C = 2J (derived, see docstring of ex_snap_strain)."""
    if kind == "constant":
        return 2.0 / 3.0
    if kind == "taper-thickness":
        # J = 2[4 ln w + 4/w - 1/(2w^2)]_{1/2}^{1} = 2(4 ln 2 - 2.5)
        return 2 * 2 * (4 * math.log(2) - 2.5)
    if kind == "taper-width":
        # J = (4/27)[8w^2 - 8w + ln w]_{1/4}^{1} = (4/27)(1.5 + ln 4)
        return 2 * (4.0 / 27.0) * (1.5 + math.log(4))


C_TAB = {"constant": 2.0 / 3.0, "taper-thickness": 1.09, "taper-width": 0.86}


def ex_snap_strain():
    """Cantilever, tip load P. Root stress s = M c / I = P L (t/2)/I; tip
    deflection y = P L^3/(3 E I)  =>  eps = s/E = 3 t y /(2 L^2) = t y/(C L^2), C=2/3.
    Tapered: y = (P L^3/(E I0)) J, J = int (1-u)^2 I0/I(u) du; eps = P L t/(2 E I0)
    => C = 2J: taper-thickness (t to t/2) C = 4(4 ln2 - 2.5) = 1.0904,
    taper-width (b to b/4) C = (8/27)(1.5 + ln 4) = 0.8552.
    Root compliance Q multiplies the deflection for the same root moment: eps = t y/(C Q L^2)."""
    for case, sec, t, y, L, Q in [("default constant section", None, 1.8, 1.25, 16.5, None),
                                  ("taper-thickness option", "taper-thickness", 2.2, 1.6, 21.0, None),
                                  ("taper-width option with Q", "taper-width", 1.55, 0.95, 13.0, 1.18)]:
        kind = sec or "constant"
        Cv = C_TAB[kind]
        Qv = Q if Q is not None else 1.0
        eps = (t * MM) * (y * MM) / (Cv * Qv * (L * MM) ** 2)
        args = {"t": t, "y": y, "L": L}
        if sec:
            args["section"] = sec
        if Q is not None:
            args["Q"] = Q
        note = ""
        check = "agrees"
        if kind != "constant":
            note = ("Expect uses the interface's tabulated C=%.2f (Bayer). My exact C for this taper is %.4f; "
                    "with the exact C the strain would be %.6g (rel. diff %.1e)." %
                    (Cv, C_exact(kind), eps * Cv / C_exact(kind), abs(Cv / C_exact(kind) - 1)))
            check = "agrees (C=%.2f is the rounded value of the exact %.4f)" % (Cv, C_exact(kind))
        add("snapfit.strainAtRoot", case, args, {"value": eps}, 1e-6,
            "derived", "sure", check,
            "Root strain eps = M c/(E I) with M = P L; tip deflection y = Q P L^3 J/(E I0); "
            "eliminating P gives eps = t y/(C Q L^2), C = 2J (2/3 constant). "
            "Here C=%.4g, Q=%g: eps = %.4g*%.4g/(%.4g*%.4g*%.4g^2) = %.6g." % (Cv, Qv, t, y, Cv, Qv, L, eps),
            note)


def ex_snap_thickness():
    """Invert eps = t y/(C Q L^2): t = eps C Q L^2 / y."""
    for case, eps, y, L, sec, Q in [("default constant", 0.021, 1.35, 17.5, None, None),
                                    ("taper-thickness with Q", 0.034, 2.4, 23.0, "taper-thickness", 1.12)]:
        kind = sec or "constant"
        Cv = C_TAB[kind]
        Qv = Q if Q is not None else 1.0
        t_m = eps * Cv * Qv * (L * MM) ** 2 / (y * MM)
        args = {"eps": eps, "y": y, "L": L}
        if sec:
            args["section"] = sec
        if Q is not None:
            args["Q"] = Q
        add("snapfit.thicknessForStrain", case, args, {"value": t_m * TO_MM}, 1e-6, "derived", "sure",
            "agrees",
            "From eps = t y/(C Q L^2) (cantilever beam theory, see strainAtRoot): t = eps C Q L^2/y = "
            "%g*%.4g*%g*%g^2/%g = %.6g mm." % (eps, Cv, Qv, L, y, t_m * TO_MM),
            "C taken as the interface's tabulated value %.4g for %s." % (Cv, kind))


def ex_snap_minlength():
    """eps = t y/(C L^2) <= eps_allow  =>  L >= sqrt(t y/(C eps))."""
    for case, eps, t, y, sec in [("default constant", 0.018, 2.1, 1.45, None),
                                 ("taper-width option", 0.026, 1.7, 1.15, "taper-width")]:
        kind = sec or "constant"
        Cv = C_TAB[kind]
        L_m = math.sqrt((t * MM) * (y * MM) / (Cv * eps))
        args = {"eps": eps, "t": t, "y": y}
        if sec:
            args["section"] = sec
        add("snapfit.minLengthForStrain", case, args, {"value": L_m * TO_MM}, 1e-6, "derived", "sure",
            "agrees",
            "Strain falls with L^2: eps = t y/(C L^2); setting eps = eps_allow: L = sqrt(t y/(C eps)) = "
            "sqrt(%g*%g/(%.4g*%g)) = %.6g mm." % (t, y, Cv, eps, L_m * TO_MM),
            "C = %.4g (interface's tabulated value for %s)." % (Cv, kind))


def ex_snap_force():
    """Root bending stress s = E eps; M = s * S, S = b t^2/6; P = M/L."""
    b, t, E, eps, L = 7.2, 2.4, 2350.0, 0.0175, 18.5
    S = (b * MM) * (t * MM) ** 2 / 6
    P = S * E * MPA * eps / (L * MM)
    add("snapfit.deflectionForce", "default", {"b": b, "t": t, "E": E, "eps": eps, "L": L},
        {"value": P}, 1e-6, "derived", "sure", "agrees",
        "Hooke at the root fibre: s = E eps; root moment M = s b t^2/6 = P L (tip load) => "
        "P = b t^2 E eps/(6 L) = %g*%g^2*%g*%g/(6*%g) = %.6g N." % (b, t, E, eps, L, P))


def axial(P, mu, a_deg):
    ta = math.tan(a_deg * DEG)
    return P * (mu + ta) / (1 - mu * ta)


def ex_snap_axial():
    """Ramp at angle a to the insertion axis; normal N, friction mu N along the ramp.
    Transverse: P = N cos a - mu N sin a; axial: W = N sin a + mu N cos a
    => W = P (tan a + mu)/(1 - mu tan a)."""
    for case, P, mu, a in [("lead angle", 23.5, 0.35, 28.0), ("return angle, steep", 41.0, 0.22, 63.0)]:
        W = axial(P, mu, a)
        add("snapfit.axialForce", case, {"P": P, "mu": mu, "angleDeg": a}, {"value": W}, 1e-6,
            "derived", "sure", "agrees",
            "Force balance on the hook face (angle a from the axis): transverse P = N(cos a - mu sin a), "
            "axial W = N(sin a + mu cos a) => W = P (mu + tan a)/(1 - mu tan a) = %.6g N." % W,
            "mu tan a = %.3f < 1, finite." % (mu * math.tan(a * DEG)))


def ex_snap_analyze():
    """Combine the above: strain eps = t y/(C Q L^2); P = b t^2 E eps/(6L);
    W = P(mu+tan lead)/(1-mu tan lead); retention same with the return angle;
    use = repeated if return < 80 deg or none, else single; minLength = sqrt(t y/(C e_p));
    maxThickness = e_p C L^2 / y; shortBeam = L/t < 5."""
    # case 1: constant section, releasable hook
    L, b, t, y, E, mu = 19.0, 6.5, 2.3, 1.4, 2300.0, 0.3
    lead, ret = 27.0, 48.0
    perm = {"single": 0.045, "repeated": 0.027}
    C = 2.0 / 3.0
    eps = (t * MM) * (y * MM) / (C * (L * MM) ** 2)
    P = (b * MM) * (t * MM) ** 2 * E * MPA * eps / (6 * L * MM)
    W = axial(P, mu, lead)
    R = axial(P, mu, ret)
    ep = perm["repeated"]
    minL = math.sqrt((t * MM) * (y * MM) / (C * ep)) * TO_MM
    maxT = ep * C * (L * MM) ** 2 / (y * MM) * TO_MM
    add("snapfit.analyzeSnap", "constant, releasable (return 48 deg)",
        {"L": L, "b": b, "t": t, "y": y, "E": E, "mu": mu, "leadAngleDeg": lead,
         "returnAngleDeg": ret, "permissible": perm},
        {"C": C, "Q": 1.0, "strain": eps, "P": P, "W": W, "retention": R,
         "permissibleStrain": ep, "strainRatio": eps / ep, "minLength": minL, "maxThickness": maxT},
        1e-6, "derived", "sure", "agrees",
        "eps = t y/(C L^2) = %.6g; P = b t^2 E eps/(6L) = %.6g N; W = P(mu+tan27)/(1-mu tan27) = %.6g N; "
        "retention with 48 deg = %.6g N; return < 80 deg -> repeated, e_p = 0.027; "
        "minLength = sqrt(t y/(C e_p)) = %.6g mm; maxThickness = e_p C L^2/y = %.6g mm." % (eps, P, W, R, minL, maxT),
        "Text/boolean results expected: section 'constant', use 'repeated', selfLocking false, shortBeam false "
        "(L/t = 8.26), Kt null, verdict 'ok' presumably (ratio 0.50; thresholds for 'marginal' not stated).")

    # case 2: taper-thickness, permanent hook, self-locking return angle
    L, b, t, y, E, mu = 24.0, 5.5, 2.6, 2.1, 2600.0, 0.3
    lead, ret = 32.0, 85.0
    perm = {"single": 0.04, "repeated": 0.025}
    C = 1.09
    eps = (t * MM) * (y * MM) / (C * (L * MM) ** 2)
    P = (b * MM) * (t * MM) ** 2 * E * MPA * eps / (6 * L * MM)
    W = axial(P, mu, lead)
    ep = perm["single"]
    minL = math.sqrt((t * MM) * (y * MM) / (C * ep)) * TO_MM
    maxT = ep * C * (L * MM) ** 2 / (y * MM) * TO_MM
    add("snapfit.analyzeSnap", "taper-thickness, permanent self-locking hook (return 85 deg)",
        {"L": L, "b": b, "t": t, "y": y, "E": E, "mu": mu, "section": "taper-thickness",
         "leadAngleDeg": lead, "returnAngleDeg": ret, "permissible": perm},
        {"C": C, "Q": 1.0, "strain": eps, "P": P, "W": W,
         "permissibleStrain": ep, "strainRatio": eps / ep, "minLength": minL, "maxThickness": maxT},
        1e-6, "derived", "sure", "agrees",
        "C = 1.09 (taper to half thickness); eps = t y/(C L^2) = %.6g; P from root moment = b t^2 E eps/(6L) "
        "(b, t at root) = %.6g N; W(32 deg) = %.6g N; return 85 >= 80 -> single, e_p = 0.04; "
        "mu tan85 = %.2f >= 1 -> self-locking; minLength %.6g mm; maxThickness %.6g mm."
        % (eps, P, W, mu * math.tan(ret * DEG), minL, maxT),
        "Expected non-numeric: retention null, selfLocking true, use 'single', section 'taper-thickness', "
        "shortBeam false (L/t=9.2), Kt null. C=1.09 is the tabulated value; exact taper C is 1.0904. "
        "minLength/maxThickness use the section's C with Q=1.")

    # case 3: root compliance on, no return angle, no permissible
    L, b, t, y, E, mu = 11.0, 4.8, 2.5, 0.9, 2100.0, 0.25
    lead = 35.0
    Q = 1 + 1.33 * t / L
    C = 2.0 / 3.0
    eps = (t * MM) * (y * MM) / (C * Q * (L * MM) ** 2)
    P = (b * MM) * (t * MM) ** 2 * E * MPA * eps / (6 * L * MM)
    W = axial(P, mu, lead)
    add("snapfit.analyzeSnap", "rootCompliance on, short beam, no return angle",
        {"L": L, "b": b, "t": t, "y": y, "E": E, "mu": mu, "leadAngleDeg": lead, "rootCompliance": True},
        {"C": C, "Q": Q, "strain": eps, "P": P, "W": W},
        1e-6, "derived", "likely", "agrees",
        "Q = 1 + 1.33 t/L = %.6g (interface's formula); eps = t y/(C Q L^2) = %.6g; "
        "P = b t^2 E eps/(6L) = 3EIy/(Q L^3) = %.6g N; W(35 deg) = %.6g N." % (Q, eps, P, W),
        "The 1.33 coefficient of Q is taken from the interface, not derived (see left-out for rootCompliance). "
        "Expected non-numeric: retention null, use 'repeated' (return angle unknown), shortBeam true "
        "(L/t = 4.4 < 5), permissibleStrain/strainRatio/verdict/minLength/maxThickness null.")


# ===================== ISO 286 / ISO 2768 ==================================
# IT values (um), ISO 286-1 Table 1, ranges over..up to incl.: recalled, and
# cross-checked with the standard tolerance factor i = 0.45 D^(1/3) + 0.001 D
# (D = geometric mean of the range in mm), IT6 = 10i, IT7 = 16i, IT8 = 25i,
# IT9 = 40i, IT11 = 100i, rounded per ISO 286 rounding.
IT_TAB = {  # (grade, range) -> um
    (6, "18-30"): 13, (7, "18-30"): 21, (8, "18-30"): 33,
    (6, "30-50"): 16, (7, "30-50"): 25, (8, "30-50"): 39,
    (9, "80-120"): 87, (11, "180-250"): 290,
}
IT_MULT = {6: 10, 7: 16, 8: 25, 9: 40, 11: 100}
RANGE_D = {"18-30": (18, 30), "30-50": (30, 50), "80-120": (80, 120), "180-250": (180, 250)}


def it_formula(grade, rng):
    lo, hi = RANGE_D[rng]
    D = math.sqrt(lo * hi)
    i = 0.45 * D ** (1 / 3) + 0.001 * D
    return IT_MULT[grade] * i


def ex_fits():
    for case, g, size, rng in [("IT7 at 40", 7, 40.0, "30-50"),
                               ("IT6 at range bound 30", 6, 30.0, "18-30"),
                               ("IT9 at 95", 9, 95.0, "80-120"),
                               ("IT11 at range bound 250", 11, 250.0, "180-250")]:
        v = IT_TAB[(g, rng)]
        add("fits.IT", case, {"grade": g, "size": size}, {"value": v}, 0,
            "standard table (recalled): ISO 286-1 Table 1 standard tolerances", "sure", "agrees",
            "Size %g mm lies in range over %s up to and incl. %s; IT%d = %d um. Check: i = 0.45 D^(1/3)+0.001D, "
            "D = geometric mean; %d i = %.2f um rounds to %d." % (size, RANGE_D[rng][0], RANGE_D[rng][1], g, v,
                                                                  IT_MULT[g], it_formula(g, rng), v),
            "Exact table value." + (" Boundary size: belongs to the lower range (up to and including)."
                                    if size in (30.0, 250.0) else ""))

    # shaft deviations: fundamental deviations recalled from ISO 286-2 (and checked
    # against formulas f: -5.5 D^0.41, g: -2.5 D^0.34, n: +5 D^0.34 for 30-50)
    D3050 = math.sqrt(30 * 50)
    shafts = [("g6 at 40", "g", 6, 40.0, -9, 16, "es = -9 (g: -2.5 D^0.34 = %.2f)" % (-2.5 * D3050 ** 0.34)),
              ("p6 at 40", "p", 6, 40.0, None, 16, "ei = +26"),
              ("k6 at 40", "k", 6, 40.0, None, 16, "ei = +2 (k, grades 4 to 7)"),
              ("f7 at 25", "f", 7, 25.0, -20, 21, "es = -20"),
              ("js6 at 40", "js", 6, 40.0, None, 16, "es = +IT/2, ei = -IT/2"),
              ("s6 at 25", "s", 6, 25.0, None, 13, "ei = +35")]
    for case, let, g, size, es, it, why in shafts:
        if let == "g" or let == "f":
            up, lo = es, es - it
        elif let == "js":
            up, lo = it / 2, -it / 2
        else:
            ei = {"p": 26, "k": 2, "s": 35}[let]
            up, lo = ei + it, ei
        add("fits.shaftDeviations", case, {"letter": let, "grade": g, "size": size},
            {"upper": up, "lower": lo}, 0,
            "standard table (recalled): ISO 286-2 shaft fundamental deviations with ISO 286-1 IT", "sure",
            "summary gives no formula",
            "Fundamental deviation %s; IT%d = %d um; the other deviation = fundamental -/+ IT. upper %g, lower %g um."
            % (why, g, it, up, lo), "Exact table values.")

    holes = [("H7 at 40", "H", 7, 40.0, 0, 25), ("F8 at 25", "F", 8, 25.0, 20, 33),
             ("G7 at 40", "G", 7, 40.0, 9, 25), ("JS6 at 40", "JS", 6, 40.0, None, 16)]
    for case, let, g, size, EI, it in holes:
        if EI is None:
            up, lo = it / 2, -it / 2
            why = "JS: ES = +IT/2, EI = -IT/2"
        else:
            up, lo = EI + it, EI
            why = "EI = -es(shaft %s) = %+d" % (let.lower(), EI)
        add("fits.holeDeviations", case, {"letter": let, "grade": g, "size": size},
            {"upper": up, "lower": lo}, 0,
            "standard table (recalled): ISO 286-2, hole A..H rule EI = -es", "sure", "agrees",
            "%s; IT%d = %d um; ES = EI + IT. upper %g, lower %g um." % (why, g, it, up, lo),
            "Exact table values.")

    def fit_case(id_, case, args, ES, EI, es, ei, kind):
        minC = EI - es
        maxC = ES - ei
        exp = {"holeUpper": ES, "holeLower": EI, "shaftUpper": es, "shaftLower": ei,
               "minClearance": minC, "maxClearance": maxC}
        if kind == "clearance":
            exp["maxInterference"] = 0
        else:
            exp["maxInterference"] = -minC
        if kind == "interference":
            exp["minInterference"] = -maxC
        add(id_, case, args, exp, 0,
            "standard table (recalled): ISO 286 deviations; clearance by definition", "sure",
            "agrees" if id_ == "fits.fit" else "agrees",
            "Clearance = hole size - shaft size: min = EI - es = %g, max = ES - ei = %g um -> %s fit."
            % (minC, maxC, kind),
            "Expected kind: '%s'." % kind)

    fit_case("fits.fit", "40 H7/g6 clearance", {"size": 40.0, "holeCls": "H7", "shaftCls": "g6"},
             25, 0, -9, -25, "clearance")
    fit_case("fits.fit", "40 H7/p6 interference", {"size": 40.0, "holeCls": "H7", "shaftCls": "p6"},
             25, 0, 42, 26, "interference")
    fit_case("fits.fit", "40 H7/k6 transition", {"size": 40.0, "holeCls": "H7", "shaftCls": "k6"},
             25, 0, 18, 2, "transition")
    fit_case("fits.fitFromString", "size in text, 25 H7/s6", {"spec": "25 H7/s6"},
             21, 0, 48, 35, "interference")
    fit_case("fits.fitFromString", "size as argument, H8/f7", {"spec": "H8/f7", "size": 25.0},
             33, 0, -20, -41, "clearance")

    # grade for tolerance
    add("fits.gradeForTolerance", "tolerance equals IT7 exactly", {"size": 40.0, "toleranceUm": 25.0},
        {"value": 7}, 0, "standard table (recalled): ISO 286-1 Table 1", "sure", "agrees",
        "At 40 mm: IT7 = 25, IT8 = 39 um. Wanted 25 = IT7 -> 7 under both readings below.",
        "Equality case: same answer whichever way the comparison runs.")
    add("fits.gradeForTolerance", "summary reading (IT >= wanted)", {"size": 40.0, "toleranceUm": 30.0},
        {"value": 8}, 0, "standard table (recalled): ISO 286-1 Table 1", "sure",
        "differs: the summary picks the finest grade with IT >= the available tolerance, i.e. a grade whose band "
        "(39 um) is wider than the 30 um available; the engineering answer is the coarsest grade with IT <= 30, IT7",
        "Summary rule: finest grade with IT >= 30 um at 40 mm: IT7=25 < 30, IT8=39 >= 30 -> 8.",
        "AMBIGUITY: same args as the next case. This case follows the summary literally.")
    add("fits.gradeForTolerance", "engineering reading (IT <= available)", {"size": 40.0, "toleranceUm": 30.0},
        {"value": 7}, 0, "standard table (recalled): ISO 286-1 Table 1", "likely",
        "differs: see the summary-reading case",
        "A tolerance width of 30 um is available; the coarsest grade that fits inside it is IT7 (25 um); IT8 (39) does not fit.",
        "AMBIGUITY: argument is described as 'Tolerance width available', which supports this reading; "
        "the summary's 'at least' and 'null if even IT16 is tighter' support the other. One of the two cases must fail.")

    # ISO 2768-1
    for case, dim, cls, v, rng in [("m at 75", 75.0, "m", 0.3, "over 30 up to 120"),
                                   ("c at 250", 250.0, "c", 1.2, "over 120 up to 400"),
                                   ("f at 18", 18.0, "f", 0.1, "over 6 up to 30"),
                                   ("v at 4.5", 4.5, "v", 0.5, "over 3 up to 6")]:
        add("processes.iso2768", case, {"dim": dim, "cls": cls}, {"value": v}, 0,
            "standard table (recalled): ISO 2768-1 Table 1 linear dimensions", "sure",
            "summary gives no formula",
            "ISO 2768-1 Table 1, range %s mm, class %s: +-%g mm." % (rng, cls, v), "Exact table value.")


# ===================== press fit (Lame) ====================================
def lame_p(d, dO, dI, delta, Eo, vo, Ei, vi):
    """Closed form p = delta / ( d [ (1/Eo)((c^2+b^2)/(c^2-b^2)+vo) + (1/Ei)((b^2+a^2)/(b^2-a^2)-vi) ] )
    (all SI)."""
    b = d / 2
    c = dO / 2
    a = dI / 2
    Ko = ((c * c + b * b) / (c * c - b * b) + vo) / Eo
    Ki = ((b * b + a * a) / (b * b - a * a) - vi) / Ei
    return delta / (d * (Ko + Ki))


def lame_p_check(d, dO, dI, delta, Eo, vo, Ei, vi):
    """Second way: plane-stress Lame u(r) = A r + B/r, solve both cylinders for unit p
    and scale (compatibility u_hub(b) - u_shaft(b) = delta/2)."""
    b, c, a = d / 2, dO / 2, dI / 2

    def u_unit(ri, ro, pi_, po, E, v, r):
        # s_r = A' - B'/r^2, s_t = A' + B'/r^2 with s_r(ri) = -pi, s_r(ro) = -po
        # from -pi = A' - B'/ri^2 ; -po = A' - B'/ro^2
        Bp = (pi_ - po) / (1 / ri ** 2 - 1 / ro ** 2) if ri > 0 else 0.0
        Ap = -pi_ + Bp / ri ** 2 if ri > 0 else -po
        sr = Ap - Bp / r ** 2
        st = Ap + Bp / r ** 2
        return r * (st - v * sr) / E
    uh = u_unit(b, c, 1.0, 0.0, Eo, vo, b)
    us = u_unit(a, b, 0.0, 1.0, Ei, vi, b)
    return (delta / 2) / (uh - us)


def ex_pressfit():
    """Lame thick cylinders, plane stress. Hub bore: s_t = p (c^2+b^2)/(c^2-b^2), s_r = -p;
    radial interference delta/2 = u_hub(b) - u_shaft(b). Von Mises (s_z = 0):
    sqrt(s_t^2 - s_t s_r + s_r^2). Push force F = mu p pi d L."""
    cases = [("solid steel shaft in aluminium hub", 40.0, 72.0, None, 0.032, 71000.0, 0.33, 206000.0, 0.29, None, None),
             ("hollow shaft with push force", 40.0, 72.0, 14.0, 0.032, 71000.0, 0.33, 206000.0, 0.29, 35.0, 0.14)]
    for case, d, dO, dI, delta, Eo, vo, Ei, vi, L, mu in cases:
        dIs = (dI or 0.0) * MM
        p = lame_p(d * MM, dO * MM, dIs, delta * MM, Eo * MPA, vo, Ei * MPA, vi)
        p2 = lame_p_check(d * MM, dO * MM, dIs, delta * MM, Eo * MPA, vo, Ei * MPA, vi)
        assert abs(p / p2 - 1) < 1e-12, (p, p2)
        b, c = d / 2, dO / 2
        st = p * (c * c + b * b) / (c * c - b * b)
        sr = -p
        vm = math.sqrt(st * st - st * sr + sr * sr)
        args = {"d": d, "dOuter": dO, "delta": delta, "Eo": Eo, "vo": vo, "Ei": Ei, "vi": vi}
        if dI:
            args["dInner"] = dI
        exp = {"p": p * TO_MPA, "hubHoop": st * TO_MPA, "hubRadial": sr * TO_MPA, "hubVonMises": vm * TO_MPA}
        if L:
            args["L"] = L
            args["mu"] = mu
            exp["pushForce"] = mu * p * math.pi * (d * MM) * (L * MM)
        add("pressfit.pressFit", case, args, exp, 1e-6, "textbook formula: Lame thick-walled cylinders (Shigley 3-57)",
            "sure", "summary gives no formula",
            "Compatibility delta/2 = u_hub(b) - u_shaft(b) with plane-stress Lame: "
            "p = delta/(d[(1/Eo)((c^2+b^2)/(c^2-b^2)+vo) + (1/Ei)((b^2+a^2)/(b^2-a^2)-vi)]) = %.6g MPa; "
            "hoop = p(c^2+b^2)/(c^2-b^2) = %.6g MPa; radial -p; VM = sqrt(st^2 - st sr + sr^2) = %.6g MPa%s."
            % (p * TO_MPA, st * TO_MPA, vm * TO_MPA,
               ("; push = mu p pi d L = %.6g N" % exp["pushForce"]) if L else ""),
            "No push force expected in case 1 (null). Plane stress assumed (s_z = 0), as the summary says.")


# ===================== wear ================================================
def ex_wear():
    p, v = 1.8, 0.37
    add("wear.checkPV", "pom, pv only", {"p": p, "v": v, "material": "pom"},
        {"pv": (p * MPA) * v * TO_MPA}, 1e-6, "definition", "sure", "agrees",
        "PV = p v = 1.8 MPa * 0.37 m/s = 0.666 MPa.m/s.",
        "limit/ratio/ok not given: the PV limit is a tabulated value I am not sure of (see left-out wear.pvLimit).")

    for case, D, ch, cs, dT in [("cooling, Al hole on steel shaft", 38.0, 23.1, 11.7, -47.0),
                                ("heating, steel hole on brass shaft", 52.0, 11.5, 19.2, 65.0)]:
        dC = (D * MM) * (ch - cs) * UM_PER_M_K * dT * TO_MM
        add("wear.thermalClearanceChange", case, {"D": D, "cteHole": ch, "cteShaft": cs, "dT": dT},
            {"value": dC}, 1e-6, "derived", "sure", "agrees",
            "Hole bore grows by D alpha_h dT, shaft by D alpha_s dT (free expansion scales every length); "
            "dC = D (alpha_h - alpha_s) dT = %g mm*(%g-%g)e-6/K*%g K = %.6g mm." % (D, ch, cs, dT, dC))

    k, p, s = 4.2e-6, 3.5, 1850.0
    h = (k * MM3) * (p * MPA) * s  # mm3/(N m) * Pa * m -> m3/(N m)*N/m2*m = m
    add("wear.archardDepth", "default", {"k": k, "p": p, "s": s}, {"value": h * TO_MM}, 1e-6,
        "textbook formula: Archard wear law V = k F s", "sure", "agrees",
        "V = k F s; depth h = V/A = k (F/A) s = k p s = 4.2e-6 mm3/(N m) * 3.5 N/mm2 * 1850 m = %.6g mm." % (h * TO_MM))

    F, d, L = 2650.0, 28.0, 36.0
    pb = F / ((d * MM) * (L * MM))
    add("wear.bearingPressure", "default", {"load": F, "d": d, "L": L}, {"value": pb * TO_MPA}, 1e-6,
        "definition", "sure", "agrees",
        "Projected area d L; p = F/(d L) = 2650/(28*36) N/mm2 = %.6g MPa." % (pb * TO_MPA))

    d, rpm = 32.0, 1450.0
    v = math.pi * (d * MM) * rpm / 60.0
    add("wear.surfaceSpeed", "default", {"d": d, "rpm": rpm}, {"value": v}, 1e-6, "definition", "sure", "agrees",
        "v = omega r = (2 pi n/60)(d/2) = pi d n/60 with d in m: pi*0.032*1450/60 = %.6g m/s." % v)


# ===================== sections ============================================
def poly_props(V):
    """Independent second way: Green's theorem sums for A, Qx, Ix over the polygon edges."""
    A = Sy = Iy0 = 0.0
    n = len(V)
    for i in range(n):
        x0, y0 = V[i]
        x1, y1 = V[(i + 1) % n]
        cr = x0 * y1 - x1 * y0
        A += cr
        Sy += (y0 + y1) * cr
        Iy0 += (y0 * y0 + y0 * y1 + y1 * y1) * cr
    A /= 2
    Sy /= 6
    Iy0 /= 12
    yc = Sy / A
    return abs(A), yc, abs(Iy0 - A * yc * yc)


def ex_sections():
    b, h = 24.0, 58.0
    A = b * h
    I = b * h ** 3 / 12
    c = h / 2
    add("sections.rectangleSection", "default", {"b": b, "h": h},
        {"area": A, "I": I, "c": c, "S": I / c, "Z": b * h * h / 4}, 1e-6, "derived", "sure", "agrees",
        "I = int y^2 b dy over -h/2..h/2 = b h^3/12 = %.6g mm4; c = h/2; S = I/c = b h^2/6 = %.6g; "
        "Z = 2 (b h/2)(h/4) = b h^2/4 = %.6g mm3." % (I, I / c, b * h * h / 4))

    # L-section (clockwise order) built from two rectangles
    V = [[0, 0], [0, 60], [8, 60], [8, 8], [50, 8], [50, 0]]
    A1, y1 = 50 * 8, 4.0
    A2, y2 = 8 * 52, 34.0
    A = A1 + A2
    yc = (A1 * y1 + A2 * y2) / A
    I = 50 * 8 ** 3 / 12 + A1 * (y1 - yc) ** 2 + 8 * 52 ** 3 / 12 + A2 * (y2 - yc) ** 2
    c = max(yc, 60 - yc)
    # plastic NA: area below = A/2 = 408 -> 400 + 8 (yp - 8) = 408 -> yp = 9
    yp = 8 + (A / 2 - A1) / 8
    Z = A1 * (yp - y1) + 8 * (yp - 8) * (yp - 8) / 2 + 8 * (60 - yp) * (60 - yp) / 2
    Ac, ycc, Ic = poly_props(V)
    assert abs(Ac - A) < 1e-9 and abs(ycc - yc) < 1e-9 and abs(Ic / I - 1) < 1e-12
    add("sections.polygonSection", "L-section, clockwise", {"vertices": V},
        {"area": A, "yCentroid": yc, "I": I, "c": c, "S": I / c, "Z": Z, "shapeFactor": Z / (I / c)},
        1e-6, "derived", "sure", "agrees",
        "Two rectangles 50x8 (y 0..8) and 8x52 (y 8..60): A = 816, yc = 15744/816 = %.6g; "
        "I = sum(bh^3/12 + A d^2) = %.6g mm4; c = 60 - yc; PNA where area below = 408 -> y = 9; "
        "Z = 400*5 + 8*1*0.5 + 8*51*25.5 = %.6g mm3." % (yc, I, Z),
        "Bisection tolerance in the code may limit Z to ~1e-6 relative.")

    a = 21.0
    V = [[0, 9], [21, 30], [0, 51], [-21, 30]]
    A = 2 * a * a
    I = a ** 4 / 3
    S = a ** 3 / 3
    Z = 2 * (a * a) * (a / 3)
    add("sections.polygonSection", "diamond (square at 45 deg), counter-clockwise, offset", {"vertices": V},
        {"area": A, "yCentroid": 30.0, "I": I, "c": a, "S": S, "Z": Z, "shapeFactor": 2.0},
        1e-6, "derived", "sure", "agrees",
        "Two triangles base 2a, height a, a = 21, on the axis y = 30: I = 2*(2a)a^3/12 = a^4/3 = %.6g; "
        "c = a; S = a^3/3; Z = 2*(a^2)*(a/3) = 2a^3/3; shape factor 2 (known for a diamond)." % I)


# ===================== stress ==============================================
def principal(sx, sy, txy):
    C = (sx + sy) / 2
    R = math.hypot((sx - sy) / 2, txy)
    th = 0.5 * math.atan2(2 * txy, sx - sy) / DEG
    if th <= -90:
        th += 180
    th2 = th + 90 if th <= 0 else th - 90
    return C + R, C - R, R, th, th2


def ex_stress():
    for case, sx, sy, txy in [("sx > sy", 85.0, -32.0, 41.0), ("sy > sx, negative shear", -20.0, 60.0, -35.0)]:
        s1, s2, R, a1, a2 = principal(sx, sy, txy)
        # check the angle by transformation
        t = a1 * DEG
        sn = sx * math.cos(t) ** 2 + sy * math.sin(t) ** 2 + 2 * txy * math.sin(t) * math.cos(t)
        assert abs(sn - s1) < 1e-9
        add("stress.principalStressesPlane", case, {"sx": sx, "sy": sy, "txy": txy},
            {"s1": s1, "s2": s2, "tauMaxInPlane": R, "angle1": a1, "angle2": a2}, 1e-6, "derived", "sure", "agrees",
            "Mohr: centre (sx+sy)/2, radius sqrt(((sx-sy)/2)^2+txy^2) = %.6g; s1 = %.6g, s2 = %.6g; "
            "2 theta1 = atan2(2 txy, sx - sy) -> theta1 = %.6g deg (checked: s_n(theta1) = s1); theta2 = theta1 -+ 90 = %.6g."
            % (R, s1, s2, a1, a2),
            "angle2 assumed reported in (-90, 90] like angle1; if the code reports angle1 + 90 instead, add 180 to compare.")

    s1, s2, s3 = 140.0, -45.0, 22.0
    vm = math.sqrt(0.5 * ((s1 - s2) ** 2 + (s2 - s3) ** 2 + (s3 - s1) ** 2))
    # second way: from the deviatoric invariant J2
    m = (s1 + s2 + s3) / 3
    J2 = 0.5 * ((s1 - m) ** 2 + (s2 - m) ** 2 + (s3 - m) ** 2)
    assert abs(math.sqrt(3 * J2) - vm) < 1e-9
    add("stress.vonMisesStressPrincipal", "default", {"s1": s1, "s2": s2, "s3": s3}, {"value": vm}, 1e-6,
        "textbook formula: von Mises sqrt(3 J2)", "sure", "agrees",
        "sigma_vm = sqrt(3 J2), J2 = (1/6) sum of squared principal differences: sqrt(0.5(185^2+67^2+118^2)) = %.6g MPa." % vm)
    add("stress.trescaStressPrincipal", "default, unordered input", {"s1": s1, "s2": s2, "s3": s3},
        {"value": 185.0}, 1e-6, "definition", "sure", "agrees",
        "tau_max = (max - min)/2; Tresca equivalent = 2 tau_max = 140 - (-45) = 185 MPa (s3 = 22 is intermediate).")

    for case, sx, sy, txy in [("same-sign principals (out-of-plane zero governs)", 120.0, 55.0, 30.0),
                              ("opposite-sign principals", 70.0, -40.0, 25.0)]:
        s1, s2, R, _, _ = principal(sx, sy, txy)
        tr = max(s1, s2, 0.0) - min(s1, s2, 0.0)
        add("stress.trescaStressPlane", case, {"sx": sx, "sy": sy, "txy": txy}, {"value": tr}, 1e-6,
            "derived", "sure", "agrees",
            "In-plane principals %.6g, %.6g; third principal 0; Tresca = max - min of (s1, s2, 0) = %.6g MPa."
            % (s1, s2, tr),
            "First case would give 2R = %.6g if the out-of-plane zero were ignored." % (2 * R) if s2 > 0 else "")

    sx, sy, E, nu = 145.0, -62.0, 72000.0, 0.33
    ex = (sx - nu * sy) / E
    ey = (sy - nu * sx) / E
    add("stress.planeStressNormalStrains", "default", {"sx": sx, "sy": sy, "E": E, "nu": nu},
        {"ex": ex, "ey": ey}, 1e-6, "textbook formula: generalised Hooke's law", "sure", "agrees",
        "Superposition of uniaxial strains with Poisson contraction (sz = 0): ex = (sx - nu sy)/E = %.6g, "
        "ey = (sy - nu sx)/E = %.6g." % (ex, ey))

    # rosettes
    r = [612e-6, 287e-6, -158e-6]
    ex, ey, g = r[0], r[2], 2 * r[1] - r[0] - r[2]
    add("stress.rosetteStrains", "rectangular 0/45/90", {"anglesDeg": [0.0, 45.0, 90.0], "readings": r},
        {"ex": ex, "ey": ey, "gxy": g}, 1e-6, "derived", "sure", "agrees",
        "Strain transformation e(a) = ex cos^2 a + ey sin^2 a + gxy sin a cos a: a=0 -> ex = e0; a=90 -> ey = e90; "
        "a=45 -> e45 = (ex+ey+gxy)/2 -> gxy = 2 e45 - e0 - e90 = %.6g." % g)
    r = [455e-6, -96e-6, 238e-6]
    ex = r[0]
    ey = (2 * (r[1] + r[2]) - r[0]) / 3
    g = 2 * (r[1] - r[2]) / math.sqrt(3)
    for a, e in zip([0, 60, 120], r):
        t = a * DEG
        assert abs(ex * math.cos(t) ** 2 + ey * math.sin(t) ** 2 + g * math.sin(t) * math.cos(t) - e) < 1e-15
    add("stress.rosetteStrains", "delta 0/60/120", {"anglesDeg": [0.0, 60.0, 120.0], "readings": r},
        {"ex": ex, "ey": ey, "gxy": g}, 1e-6, "derived", "sure", "agrees",
        "Same transformation: e0 = ex; e60 + e120 = (ex + 3 ey)/2 -> ey = (2(e60+e120) - e0)/3 = %.6g; "
        "e60 - e120 = (sqrt3/2) gxy -> gxy = 2(e60 - e120)/sqrt3 = %.6g." % (ey, g))


# ===================== torsion =============================================
def rect_J(a, b, nmax=401):
    """Saint-Venant series (Timoshenko & Goodier):
    J = a b^3 [1/3 - (64/pi^5)(b/a) sum_{n odd} tanh(n pi a/(2b))/n^5], a >= b."""
    s = sum(math.tanh(n * math.pi * a / (2 * b)) / n ** 5 for n in range(1, nmax, 2))
    return a * b ** 3 * (1.0 / 3.0 - 64 / math.pi ** 5 * (b / a) * s)


def ex_torsion():
    do, di = 48.0, 31.0
    J = math.pi * ((do * MM) ** 4 - (di * MM) ** 4) / 32 * TO_MM4
    add("torsion.hollowShaftPolarMoment", "default", {"dOuter": do, "dInner": di}, {"value": J}, 1e-6,
        "derived", "sure", "agrees",
        "J = int r^2 dA = 2 pi int r^3 dr from ri to ro = pi (ro^4 - ri^4)/2 = pi (do^4 - di^4)/32 = %.6g mm4." % J)
    for case, a, b in [("40 x 15", 40.0, 15.0), ("square 20 x 20", 20.0, 20.0)]:
        Jm = rect_J(a * MM, b * MM)
        add("torsion.rectangleTorsion", case, {"a": a, "b": b}, {"J": Jm * TO_MM4}, 1e-6,
            "textbook formula: Saint-Venant series for a rectangle (Timoshenko & Goodier)", "sure",
            "summary gives no formula",
            "Prandtl stress function series: J = a b^3 [1/3 - (64/pi^5)(b/a) sum_{n odd} tanh(n pi a/2b)/n^5] = %.6g mm4 "
            "(beta = J/(a b^3) = %.6f)." % (Jm * TO_MM4, Jm / (a * MM * (b * MM) ** 3)),
            "Square check: beta = 0.1406 (table value 0.141)." if a == b else "Table beta for a/b = 2.67 lies between 0.249 (2.5) and 0.263 (3).")


# ===================== beams ===============================================
def ex_beams():
    P, L, E, I = 850.0, 420.0, 69000.0, 38500.0
    d = (P * (L * MM) ** 3) / (3 * (E * MPA) * (I * MM4)) * TO_MM
    add("beams.cantileverTipDeflection", "default", {"P": P, "L": L, "E": E, "I": I}, {"value": d}, 1e-6,
        "derived", "sure", "agrees",
        "E I v'' = M = P (L - x); v(0)=v'(0)=0 -> v(L) = P L^3/(3 E I) = %.6g mm." % d)
    w, L, E, I = 1.35, 760.0, 205000.0, 92000.0
    d = (w / MM) * (L * MM) ** 4 / (8 * (E * MPA) * (I * MM4)) * TO_MM   # N/mm -> N/m: /1e-3
    add("beams.cantileverUniformTipDeflection", "default", {"w": w, "L": L, "E": E, "I": I}, {"value": d}, 1e-6,
        "derived", "sure", "agrees",
        "M = w (L-x)^2/2; integrate twice with v(0)=v'(0)=0: v(L) = w L^4/(8 E I) = %.6g mm." % d,
        "w converted N/mm -> N/m with factor 1000.")
    P, L, E, I = 3200.0, 1250.0, 200000.0, 1.48e6
    d = P * (L * MM) ** 3 / (48 * E * MPA * I * MM4) * TO_MM
    add("beams.simplySupportedCentreLoadDeflection", "default", {"P": P, "L": L, "E": E, "I": I}, {"value": d}, 1e-6,
        "derived", "sure", "agrees",
        "Half span as a cantilever of length L/2 with tip load P/2 (symmetry, zero slope at midspan): "
        "(P/2)(L/2)^3/(3EI) = P L^3/(48 E I) = %.6g mm." % d)
    w, L, E, I = 4.6, 2300.0, 11000.0, 2.7e7
    d = 5 * (w / MM) * (L * MM) ** 4 / (384 * E * MPA * I * MM4) * TO_MM
    # second way: unit-load (virtual work) integral by Simpson
    n = 2000
    Ls = L * MM
    ws = w / MM
    EI = E * MPA * I * MM4
    hh = Ls / n
    acc = 0.0
    for i in range(n + 1):
        x = i * hh
        M = ws * x * (Ls - x) / 2
        m = x / 2 if x <= Ls / 2 else (Ls - x) / 2
        acc += (1 if i in (0, n) else (4 if i % 2 else 2)) * M * m
    assert abs(acc * hh / 3 / EI * TO_MM / d - 1) < 1e-9
    add("beams.simplySupportedUniformDeflection", "default (timber joist)", {"w": w, "L": L, "E": E, "I": I},
        {"value": d}, 1e-6, "derived", "sure", "agrees",
        "Virtual work: delta = int M m/(EI) dx with M = w x (L-x)/2, m = x/2 (to midspan) -> 5 w L^4/(384 E I) = %.6g mm." % d)
    P, L, E, I = 5400.0, 900.0, 210000.0, 2.1e5
    d = P * (L * MM) ** 3 / (192 * E * MPA * I * MM4) * TO_MM
    add("beams.fixedFixedCentreLoadDeflection", "default", {"P": P, "L": L, "E": E, "I": I}, {"value": d}, 1e-6,
        "derived", "sure", "agrees",
        "By symmetry end moments PL/8; half span is a guided cantilever length L/2 with load P/2: "
        "(P/2)(L/2)^3/(12EI) = P L^3/(192 E I) = %.6g mm." % d)
    P, x, L, E, b, h = 14.5, 23.0, 85.0, 3100.0, 12.0, 3.2
    eps = 6 * P * (L - x) * MM / ((E * MPA) * (b * MM) * (h * MM) ** 2)
    add("beams.cantileverSurfaceStrain", "default", {"P": P, "x": x, "L": L, "E": E, "b": b, "h": h},
        {"value": eps}, 1e-6, "derived", "sure", "agrees",
        "M(x) = P(L-x); s = M (h/2)/(b h^3/12) = 6 P (L-x)/(b h^2); eps = s/E = %.6g." % eps)

    # microcantilever
    E, rho, L, b, h, f, dm = 169000.0, 2330.0, 0.35, 0.04, 0.0015, 0.2427, 3.0e-14
    I = (b * MM) * (h * MM) ** 3 / 12
    k = 3 * E * MPA * I / (L * MM) ** 3
    m = rho * (L * MM) * (b * MM) * (h * MM)
    w0 = math.sqrt(k / (f * m))
    dw = -(w0 / 2) * dm / m
    # second way: Euler-Bernoulli first mode beta1 L = 1.87510407
    wEB = 1.87510407 ** 2 * math.sqrt(E * MPA * I / (rho * (b * MM) * (h * MM) * (L * MM) ** 4))
    add("beams.microcantileverResonance", "silicon microcantilever", {"E": E, "density": rho, "L": L, "b": b, "h": h,
        "effectiveMassFactor": f, "addedMass": dm},
        {"stiffness": k * N_PER_M_TO_N_PER_MM, "mass": m, "omega": w0, "deltaOmega": dw}, 1e-6,
        "derived", "sure", "agrees",
        "k = 3EI/L^3 = %.6g N/m (%.6g N/mm); m = rho L b h = %.6g kg; omega = sqrt(k/(0.2427 m)) = %.6g rad/s; "
        "added mass spread uniformly: m_eff -> f(m+dm), omega ~ omega(1 - dm/(2m)) -> d omega = %.6g rad/s."
        % (k, k * N_PER_M_TO_N_PER_MM, m, w0, dw),
        "omega is taken as the unloaded beam (without addedMass). deltaOmega is the first-order shift; the exact "
        "shift sqrt(m/(m+dm)) - 1 differs by %.1e relative. Euler-Bernoulli 1.8751^2 gives omega %.6g (rel %.1e)."
        % (abs((math.sqrt(m / (m + dm)) - 1) * w0 / dw - 1), wEB, abs(wEB / w0 - 1)))


# ===================== buckling ============================================
def ex_buckling():
    I, A = 5.36e5, 1840.0
    r = math.sqrt(I * MM4 / (A * MM2)) * TO_MM
    add("buckling.radiusOfGyration", "default", {"I": I, "A": A}, {"value": r}, 1e-6, "definition", "sure", "agrees",
        "I = A r^2 by definition -> r = sqrt(I/A) = %.6g mm." % r)
    for case, L, r, K in [("default K", 1850.0, 17.3, None), ("fixed-pinned K=0.7", 1850.0, 17.3, 0.7)]:
        Kv = K if K else 1.0
        add("buckling.slendernessRatio", case, dict({"L": L, "r": r}, **({"K": K} if K else {})),
            {"value": Kv * L / r}, 1e-6, "definition", "sure", "agrees",
            "lambda = K L / r = %g*%g/%g = %.6g." % (Kv, L, r, Kv * L / r))
    for case, E, I, L, K in [("default K", 205000.0, 8.2e4, 1650.0, None), ("fixed-free K=2", 205000.0, 8.2e4, 1650.0, 2.0)]:
        Kv = K if K else 1.0
        P = math.pi ** 2 * E * MPA * I * MM4 / (Kv * L * MM) ** 2
        add("buckling.eulerCriticalLoad", case, dict({"E": E, "I": I, "L": L}, **({"K": K} if K else {})),
            {"value": P}, 1e-6, "derived", "sure", "agrees",
            "E I v'' + P v = 0, pinned ends -> P = pi^2 E I / L^2; other ends via effective length K L: P = %.6g N." % P)
    E, lam = 71000.0, 112.0
    s = math.pi ** 2 * E / lam ** 2
    add("buckling.eulerCriticalStress", "default", {"E": E, "slenderness": lam}, {"value": s}, 1e-6, "derived",
        "sure", "agrees", "s = P/A = pi^2 E I/((KL)^2 A) = pi^2 E/(KL/r)^2 = %.6g MPa." % s)
    E, Sy = 200000.0, 350.0
    lc = math.sqrt(2 * math.pi ** 2 * E / Sy)
    assert abs(math.pi ** 2 * E / lc ** 2 - Sy / 2) < 1e-9
    add("buckling.johnsonTransitionSlenderness", "default", {"E": E, "Sy": Sy}, {"value": lc}, 1e-6, "derived",
        "sure", "agrees", "pi^2 E/lambda^2 = Sy/2 -> lambda_c = sqrt(2 pi^2 E/Sy) = %.6g." % lc)
    Sy, E, lam = 275.0, 207000.0, 68.0
    s = Sy - (Sy * lam / (2 * math.pi)) ** 2 / E
    add("buckling.johnsonCriticalStress", "default", {"Sy": Sy, "E": E, "slenderness": lam}, {"value": s}, 1e-6,
        "textbook formula: J.B. Johnson parabola", "sure", "agrees",
        "Parabola s = Sy - B lambda^2 through (0, Sy), tangent to Euler at s = Sy/2 -> B = Sy^2/(4 pi^2 E): s = %.6g MPa." % s)

    # column: Johnson case (K = 0.7) and Euler case (default K)
    for case, E, Sy, A, I, L, K in [("Johnson range, K = 0.7", 200000.0, 350.0, 1520.0, 2.9e5, 1900.0, 0.7),
                                    ("Euler range, default K", 70000.0, 240.0, 640.0, 3.4e4, 1450.0, None)]:
        Kv = K if K else 1.0
        r = math.sqrt(I / A)
        lam = Kv * L / r
        lc = math.sqrt(2 * math.pi ** 2 * E / Sy)
        if lam < lc:
            s = Sy - (Sy * lam / (2 * math.pi)) ** 2 / E
            law = "johnson"
        else:
            s = math.pi ** 2 * E / lam ** 2
            law = "euler"
        P = s * MPA * A * MM2
        add("buckling.columnCriticalLoad", case,
            dict({"E": E, "Sy": Sy, "A": A, "I": I, "L": L}, **({"K": K} if K else {})),
            {"load": P, "stress": s}, 1e-6, "derived", "sure", "agrees",
            "r = sqrt(I/A) = %.5g mm; lambda = K L/r = %.5g; lambda_c = sqrt(2 pi^2 E/Sy) = %.5g -> %s; "
            "stress = %.6g MPa; load = stress * A = %.6g N." % (r, lam, lc, law, s, P),
            "Expected law: '%s'." % law)


# ===================== thermal stress ======================================
def ex_thermal():
    E, a, dT = 200000.0, 12e-6, 55.0
    s = -E * MPA * a * dT * TO_MPA
    add("thermalstress.constrainedBarThermalStress", "heating", {"E": E, "alpha": a, "dT": dT}, {"value": s}, 1e-6,
        "derived", "sure", "agrees",
        "Total strain zero: s/E + alpha dT = 0 -> s = -E alpha dT = -200000*12e-6*55 = %.6g MPa (compression)." % s)
    E, nu, a, dT = 70000.0, 0.33, 23e-6, -35.0
    s = -E * MPA * a * dT / (1 - nu) * TO_MPA
    add("thermalstress.biaxiallyConstrainedThermalStress", "cooling", {"E": E, "nu": nu, "alpha": a, "dT": dT},
        {"value": s}, 1e-6, "derived", "sure", "agrees",
        "ex = (sx - nu sy)/E + alpha dT = 0 with sx = sy = s -> s(1-nu)/E = -alpha dT -> s = -E alpha dT/(1-nu) = %.6g MPa (tension)." % s)

    E, a, dTf, L, b, h = 70000.0, 23e-6, 18.0, 160.0, 25.0, 4.0
    kappa = a * (2 * dTf) / (h * MM)            # 1/m
    dfree = kappa * (L * MM) ** 2 / 2
    I = (b * MM) * (h * MM) ** 3 / 12
    F = 3 * E * MPA * I * dfree / (L * MM) ** 3
    sroot = (F * L * MM) * (h * MM / 2) / I
    assert abs(sroot - 1.5 * E * MPA * a * dTf) < 1e-6 * sroot
    add("thermalstress.thermalGradientCantileverTipHeld", "aluminium strip", {"E": E, "alpha": a, "dTFace": dTf,
        "L": L, "b": b, "h": h},
        {"freeTipDeflection": dfree * TO_MM, "tipForce": F, "rootStress": sroot * TO_MPA}, 1e-6, "derived", "sure",
        "agrees",
        "Linear temperature through h (faces +-dTFace): free curvature kappa = alpha (2 dTFace)/h, no self-stress; "
        "free tip deflection kappa L^2/2 = %.6g mm; restoring tip force 3EI delta/L^3 = %.6g N; root moment F L, "
        "face stress F L (h/2)/I = 1.5 E alpha dTFace = %.6g MPa." % (dfree * TO_MM, F, sroot * TO_MPA),
        "Magnitudes given; sign convention of tipForce/rootStress not stated in the interface - compare absolute values if signs differ.")

    # laminate: symmetric Al / steel / Al
    layers = [{"t": 0.6, "E": 70000.0, "nu": 0.33, "alpha": 23e-6},
              {"t": 1.4, "E": 200000.0, "nu": 0.29, "alpha": 12e-6},
              {"t": 0.6, "E": 70000.0, "nu": 0.33, "alpha": 23e-6}]
    dT = 80.0
    Ms = [l["E"] * MPA / (1 - l["nu"]) for l in layers]
    ts = [l["t"] * MM for l in layers]
    eps = sum(t * M * l["alpha"] for t, M, l in zip(ts, Ms, layers)) * dT / sum(t * M for t, M in zip(ts, Ms))
    sig = [M * (eps - l["alpha"] * dT) for M, l in zip(Ms, layers)]
    assert abs(sum(t * s for t, s in zip(ts, sig))) < 1e-6
    dth = sum(t * (l["alpha"] * dT - 2 * l["nu"] * s / (l["E"] * MPA)) for t, s, l in zip(ts, sig, layers))
    add("thermalstress.laminateUniformHeating", "symmetric Al/steel/Al", {"layers": layers, "dT": dT},
        {"strain": eps, "thicknessChange": dth * TO_MM}, 1e-6, "derived", "sure", "agrees",
        "Each layer equibiaxial plane stress: s_i = E_i/(1-nu_i)(eps - alpha_i dT); force balance sum t_i s_i = 0 -> "
        "eps = sum(t M alpha) dT/sum(t M) = %.6g; through-thickness strain ez_i = alpha_i dT - 2 nu_i s_i/E_i; "
        "dt = sum t_i ez_i = %.6g mm." % (eps, dth * TO_MM),
        "Expected stresses (MPa, input order): [%.6g, %.6g, %.6g]. thicknessChange includes the Poisson effect of the "
        "in-plane stresses (sz = 0); free expansion alone would give %.6g mm."
        % (sig[0] * TO_MPA, sig[1] * TO_MPA, sig[2] * TO_MPA, sum(t * l["alpha"] * dT for t, l in zip(ts, layers)) * TO_MM))

    E, nu, a, dT = 200000.0, 0.3, 11.5e-6, 42.0
    e = {"e11": 6.4e-4, "e22": -2.1e-4, "e33": 1.3e-4, "e12": 2.7e-4, "e13": -1.6e-4, "e23": 0.9e-4}
    G = E * MPA / (2 * (1 + nu))
    lam = E * MPA * nu / ((1 + nu) * (1 - 2 * nu))
    ekk = e["e11"] + e["e22"] + e["e33"]
    s = {}
    for k in ("11", "22", "33"):
        s["s" + k] = (2 * G * (e["e" + k] - a * dT) + lam * (ekk - 3 * a * dT)) * TO_MPA
    for k in ("12", "13", "23"):
        s["s" + k] = 2 * G * e["e" + k] * TO_MPA
    # second way: Hooke inverse: e11 - a dT = (s11 - nu(s22+s33))/E
    chk = (s["s11"] - nu * (s["s22"] + s["s33"])) / E + a * dT
    assert abs(chk - e["e11"]) < 1e-12
    args = {"E": E, "nu": nu, "alpha": a, "dT": dT}
    args.update(e)
    add("thermalstress.thermoelasticStress", "general strain state", args, s, 1e-6, "derived", "sure", "agrees",
        "Duhamel-Neumann: s_ij = 2G(e_ij - alpha dT d_ij) + lambda(e_kk - 3 alpha dT) d_ij, G = E/(2(1+nu)) = %.6g MPa, "
        "lambda = E nu/((1+nu)(1-2nu)) = %.6g MPa; shear s_ij = 2 G e_ij (tensor strain). Checked by inverting with "
        "e11 = (s11 - nu(s22+s33))/E + alpha dT." % (G * TO_MPA, lam * TO_MPA))


# ===================== plasticity / fatigue ================================
def ex_plastic():
    sy, A = 355.0, 1260.0
    add("plasticity.elasticTensionCapacity", "default", {"sigmaY": sy, "area": A},
        {"value": sy * MPA * A * MM2}, 1e-6, "definition", "sure", "agrees",
        "Uniform axial stress P/A reaches yield: P = sigma_y A = 355 N/mm2 * 1260 mm2 = %.6g N." % (sy * A))
    t0, t = 6.5, 3.8
    e = 2 / math.sqrt(3) * math.log(t0 / t)
    add("plasticity.planeStrainRollingEquivalentStrain", "default", {"t0": t0, "t": t}, {"value": e}, 1e-6, "derived",
        "sure", "agrees",
        "Plane strain: e3 = ln(t/t0), e2 = 0, incompressible e1 = -e3; von Mises e_eq = sqrt(2/3 sum e_i^2) = "
        "(2/sqrt3) ln(t0/t) = %.6g." % e, "True (logarithmic) strains.")
    sy, ep, c, n = 280.0, 0.35, 0.05, 0.22
    s = sy * (1 + ep / c) ** n
    add("plasticity.powerLawFlowStrength", "default", {"sigmaY": sy, "e": ep, "c": c, "n": n}, {"value": s}, 1e-6,
        "definition", "likely", "agrees",
        "Model as stated (Swift-type hardening, equal to sigma_y at e = 0): 280 (1 + 0.35/0.05)^0.22 = 280*8^0.22 = %.6g MPa." % s,
        "This is a model definition, not derivable; the check only fixes the arithmetic and argument roles.")
    dK1, r1, dK2, r2 = 12.0, 3.1e-6, 38.0, 2.4e-4
    m = math.log(r2 / r1) / math.log(dK2 / dK1)
    C = r1 / dK1 ** m
    assert abs(C * dK2 ** m / r2 - 1) < 1e-12
    add("fatigue.parisConstantsFromTwoPoints", "default", {"dK1": dK1, "rate1": r1, "dK2": dK2, "rate2": r2},
        {"m": m, "C": C}, 1e-6, "derived", "sure", "agrees",
        "da/dN = C dK^m -> ln r = ln C + m ln dK; two points: m = ln(r2/r1)/ln(dK2/dK1) = %.6g; C = r1/dK1^m = %.6g "
        "(also = r2/dK2^m)." % (m, C))


LEFT_OUT = [
    {"id": "snapfit.rootCompliance",
     "reason": "Empirical coefficient (1.33, O'Donnell 1960) that I can neither derive nor recall independently; an example would only re-type the summary's formula. (Its use inside analyzeSnap is exercised in one case, marked 'likely'.)"},
    {"id": "snapfit.rootKt",
     "reason": "Curve fit to a Peterson chart (D/d = 3) whose constants (0.9072, -1/3) I cannot verify from memory; a guessed chart value is worse than none."},
    {"id": "materials.permissibleStrain",
     "reason": "Values come from the library's reviewed material table (plastic grades, metal yield/E); I am not sure of the table's values or material ids."},
    {"id": "fits.nearestPreferredFit",
     "reason": "Result depends on which fits the library counts as 'preferred' and their names/uses (ISO 286-2 list, or a shorter list); not determinable independently."},
    {"id": "fits.processITGrades",
     "reason": "Library-specific process capability table (best/routine IT per process); no standard value to check against."},
    {"id": "wear.pvLimit",
     "reason": "Limiting PV values for pom/pa6/ptfe/uhmwpe/oilite vary widely between sources (by a factor of 2 or more); not sure of the reviewed table's numbers."},
    {"id": "processes.processTolerance",
     "reason": "Library-specific process table (minimum tolerance and percent of dimension); no standard to derive it from."},
]


def main():
    ex_snap_strain()
    ex_snap_thickness()
    ex_snap_minlength()
    ex_snap_force()
    ex_snap_axial()
    ex_snap_analyze()
    ex_fits()
    ex_pressfit()
    ex_wear()
    ex_sections()
    ex_stress()
    ex_torsion()
    ex_beams()
    ex_buckling()
    ex_thermal()
    ex_plastic()
    with open(os.path.join(HERE, "examples.json"), "w") as f:
        json.dump(EX, f, indent=1)
    with open(os.path.join(HERE, "left-out.json"), "w") as f:
        json.dump(LEFT_OUT, f, indent=1)

    # ---- cross-checks printed for the report ----
    print("C taper-thickness: closed %.6f, Simpson %.6f" % (C_exact("taper-thickness"), 2 * taper_J("taper-thickness")))
    print("C taper-width:     closed %.6f, Simpson %.6f" % (C_exact("taper-width"), 2 * taper_J("taper-width")))
    print("C constant:        Simpson %.6f" % (2 * taper_J("constant")))
    for (g, rng), v in IT_TAB.items():
        print("IT%d %s: table %d, 1-formula %.2f" % (g, rng, v, it_formula(g, rng)))
    print("square torsion beta %.6f; thin strip a/b=1000 beta %.6f (->1/3 - 0.21*b/a)" %
          (rect_J(1.0, 1.0), rect_J(1000.0, 1.0) / 1000.0))
    print("examples:", len(EX), "ids:", len({e['id'] for e in EX}), "left out:", len(LEFT_OUT))


if __name__ == "__main__":
    main()
