"""Second-author worked examples for the CNC-router milling model (cutting.*).

Run: python3 -I derive.py
Writes examples.json and left-out.json next to this file (deterministic bytes)
and prints the cross-checks to stdout.

All computation is in SI base units (m, s, N, Pa, W, rad/s); conversions to and
from the interface units are written out as named constants below.
"""
import json
import math
import os

PI = math.pi

# ---- unit conversion constants (exact) ----
MM = 1.0e-3            # m per mm
MM2 = MM * MM          # m^2 per mm^2
MM3 = MM * MM * MM     # m^3 per mm^3
MIN = 60.0             # s per min
RPM = 2.0 * PI / MIN   # rad/s per rev/min
REV_PER_S_PER_RPM = 1.0 / MIN
M_PER_MIN = 1.0 / MIN  # m/s per m/min
MM_PER_MIN = MM / MIN  # m/s per mm/min
MM3_PER_MIN = MM3 / MIN  # m^3/s per mm^3/min
N_PER_MM2 = 1.0 / MM2  # Pa per N/mm^2 (= 1e6)
KPA = 1.0e3            # Pa per kPa
KW = 1.0e3             # W per kW

TOL = 1e-9
EXAMPLES = []
LEFT_OUT = []


def add(id_, case, args, expect, derivation, summary_check="agrees",
        basis="derived", confidence="sure", note="", tolerance=TOL):
    EXAMPLES.append({
        "id": id_,
        "case": case,
        "args": args,
        "expect": expect,
        "tolerance": tolerance,
        "basis": basis,
        "confidence": confidence,
        "summaryCheck": summary_check,
        "derivation": derivation,
        "note": note,
    })


# ======================= core physics (SI) =======================

def surface_speed_si(D_m, n_rpm):
    """Edge speed v = omega r = (2 pi n/60)(D/2) = pi D n / 60  [m/s]."""
    return (n_rpm * RPM) * (D_m / 2.0)


def engagement_angle(ae, D):
    """Side cut against one side of the cutter (the reading of the summaries).

    Tooth at angle phi from the point where its path is tangent to the feed
    direction sits at a distance R(1 - cos phi) from the cut's outer edge line,
    so the arc covering width ae is 0..phi_e with cos phi_e = 1 - 2 ae/D.
    """
    return math.acos(1.0 - 2.0 * ae / D)


def h_max_si(fz, ae, D):
    """h(phi) = fz sin(phi) (displaced-circle model, first order in fz/R).
    Largest on [0, phi_e]: fz sin(phi_e) if phi_e <= 90 deg (ae <= D/2) else fz.
    sin(phi_e) = sqrt(1 - (1-2a)^2) = 2 sqrt(a(1-a)), a = ae/D."""
    phi = engagement_angle(ae, D)
    return fz if phi >= PI / 2 else fz * math.sin(phi)


def h_mean_si(fz, ae, D):
    """Arc mean: (1/phi_e) int_0^phi_e fz sin(phi) dphi = fz (1 - cos phi_e)/phi_e."""
    phi = engagement_angle(ae, D)
    return fz * (1.0 - math.cos(phi)) / phi


def kc_law(kc1_nmm2, mc, h_mm):
    """Empirical law as stated: kc = kc1 * h^-mc, h in mm, kc in N/mm^2."""
    return kc1_nmm2 * h_mm ** (-mc)


# ======================= individual entries =======================

def ex_cutting_speed():
    """Vc: v = omega * D/2, omega = 2 pi n / 60. In m/min: v/M_PER_MIN = pi D[mm] n / 1000."""
    for case, D, n in [("1/4 in tool, 18000 rpm", 6.35, 18000.0),
                       ("1/8 in tool, 23500 rpm", 3.175, 23500.0)]:
        v = surface_speed_si(D * MM, n)
        Vc = v / M_PER_MIN
        add("cutting.cuttingSpeed", case, {"D": D, "n": n}, {"value": Vc},
            "Edge speed v = omega r = (2 pi n/60 rad/s)(D/2). "
            f"v = 2pi*{n}/60 * {D}e-3/2 = {v:.6g} m/s = {Vc:.6g} m/min. "
            "In interface units Vc = pi D[mm] n[rpm]/1000.")


def ex_speed_for_surface_speed():
    """n = v / (pi D) rev/s, *60 for rev/min; = 1000 Vc / (pi D) with Vc in m/min, D in mm."""
    for case, Vc, D in [("aluminium, 8 mm", 420.0, 8.0),
                        ("plywood, 12 mm", 310.0, 12.0)]:
        v = Vc * M_PER_MIN
        n_rev_s = v / (PI * D * MM)
        n = n_rev_s / REV_PER_S_PER_RPM
        add("cutting.speedForSurfaceSpeed", case, {"Vc": Vc, "D": D}, {"value": n},
            "Invert v = pi D n_s (n_s in rev/s): n_s = v/(pi D); rpm = 60 n_s. "
            f"v = {Vc}/60 m/s, D = {D} mm -> n = {n:.6g} rpm (= 1000 Vc/(pi D)).")


def ex_feed_rate():
    """Each tooth advances fz per tooth pass; z passes per rev; n rev/min -> vf = fz z n."""
    for case, fz, z, n in [("three flutes", 0.13, 3, 17500.0),
                           ("single flute", 0.09, 1, 19700.0)]:
        vf_si = (fz * MM) * z * (n * REV_PER_S_PER_RPM)
        vf = vf_si / MM_PER_MIN
        add("cutting.feedRate", case, {"fz": fz, "z": z, "n": n}, {"value": vf},
            "Table advances fz for every tooth pass; z passes per revolution, n/60 rev/s. "
            f"vf = {fz} mm * {z} * {n}/60 1/s = {vf_si:.6g} m/s = {vf:.6g} mm/min.")


CHIP_MODEL = ("Chip model: successive tooth paths are circles of radius R=D/2 displaced by fz; "
              "radial gap between them at angle phi from the tangent-to-feed point is "
              "fz sin(phi) + O(fz^2/R) (exact gap = R + fz sin phi - sqrt(R^2 - fz^2 cos^2 phi)).")


def ex_max_chip():
    cases = [("narrow side cut (ae < D/2)", 0.11, 1.3, 8.0),
             ("exactly half the diameter", 0.11, 4.0, 8.0),
             ("wide side cut (D/2 < ae < D)", 0.11, 6.1, 8.0),
             ("full slot", 0.11, 8.0, 8.0)]
    for case, fz, ae, D in cases:
        h = h_max_si(fz * MM, ae * MM, D * MM) / MM
        phi = engagement_angle(ae, D)
        alt = fz
        add("cutting.maxChipThickness", case, {"fz": fz, "ae": ae, "D": D}, {"value": h},
            f"h(phi) = fz sin phi; side cut covers 0..phi_e, cos phi_e = 1 - 2ae/D = {1-2*ae/D:.6g}, "
            f"phi_e = {math.degrees(phi):.6g} deg. "
            + ("phi_e < 90 deg so h_max = fz sin phi_e = 2 fz sqrt((ae/D)(1-ae/D))"
               if phi < PI / 2 else "arc reaches 90 deg so h_max = fz")
            + f" = {h:.6g} mm.",
            note=CHIP_MODEL + " Reading: cut lies against one side of the cutter (as the summary's formula implies). "
                 "If the cut were centred on the cutter axis the arc would straddle phi = 90 deg and h_max = fz "
                 f"= {alt} mm for every ae.")


def ex_feed_for_chip():
    cases = [("narrow side cut (ae < D/2)", 0.07, 0.9, 6.0),
             ("exactly half the diameter", 0.07, 3.0, 6.0),
             ("wide side cut (D/2 < ae < D)", 0.07, 4.7, 6.0),
             ("full slot", 0.07, 6.0, 6.0)]
    for case, h, ae, D in cases:
        phi = engagement_angle(ae, D)
        factor = 1.0 if phi >= PI / 2 else math.sin(phi)
        fz = h / factor
        add("cutting.feedPerToothForChipThickness", case, {"h": h, "ae": ae, "D": D}, {"value": fz},
            f"Invert h_max = fz * s with s = sin(phi_e) for ae < D/2, s = 1 otherwise; "
            f"cos phi_e = 1 - 2ae/D, s = {factor:.6g}; fz = h/s = {fz:.6g} mm.",
            note=CHIP_MODEL + " Side-cut reading; a centred cut would give fz = h for every ae.")


def ex_mean_chip():
    cases = [("narrow side cut (ae < D/2)", 0.12, 1.7, 10.0),
             ("exactly half the diameter", 0.085, 5.0, 10.0),
             ("wide side cut (D/2 < ae < D)", 0.12, 7.6, 10.0),
             ("full slot", 0.145, 10.0, 10.0)]
    for case, fz, ae, D in cases:
        hm = h_mean_si(fz * MM, ae * MM, D * MM) / MM
        phi = engagement_angle(ae, D)
        # centred-cut alternative: arc from arccos(ae/D) to pi - arccos(ae/D)
        p1 = math.acos(ae / D)
        alt = fz * (2 * ae / D) / (PI - 2 * p1)
        add("cutting.meanChipThickness", case, {"fz": fz, "ae": ae, "D": D}, {"value": hm},
            f"h_m = (1/phi_e) int_0^phi_e fz sin phi dphi = fz(1 - cos phi_e)/phi_e, cos phi_e = 1 - 2ae/D. "
            f"phi_e = {phi:.6g} rad -> h_m = {hm:.6g} mm. Same as removed area per tooth ae*fz over arc length R phi_e.",
            note=CHIP_MODEL + " Mean is the arithmetic mean over the angle of the engaged arc (not over time "
                 f"or over a revolution). Side-cut reading; a centred cut would give {alt:.6g} mm.")


def ex_removal_rate():
    for case, ae, ap, vf in [("side cut", 4.2, 7.5, 3150.0),
                             ("slot, shallow", 6.35, 3.2, 1840.0)]:
        Q_si = (ae * MM) * (ap * MM) * (vf * MM_PER_MIN)
        Q = Q_si / MM3_PER_MIN
        add("cutting.removalRate", case, {"ae": ae, "ap": ap, "vf": vf}, {"value": Q},
            "Volume swept per unit time = cross-section of the cut (ae x ap) times the feed speed. "
            f"Q = {ae}e-3 * {ap}e-3 * {vf}e-3/60 = {Q_si:.6g} m^3/s = {Q:.6g} mm^3/min.")


def ex_kc():
    for case, kc1, mc, h in [("aluminium-like data", 700.0, 0.25, 0.083),
                             ("plywood-like data", 48.0, 0.37, 0.17),
                             ("mc = 0 limit (kc = kc1)", 820.0, 0.0, 0.06)]:
        kc = kc_law(kc1, mc, h)
        add("cutting.specificCuttingForce", case, {"kc1": kc1, "mc": mc, "h": h}, {"value": kc},
            f"kc = kc1 * (h/1 mm)^-mc = {kc1} * {h}^-{mc} = {kc:.6g} N/mm^2. "
            "Checks: h = 1 mm gives kc1; mc = 0 gives kc1; h < 1 mm raises kc for mc > 0.",
            basis="empirical law as stated: Kienzle kc = kc1 h^-mc",
            note="Law cannot be derived; applied exactly as stated with h in mm.")


def ex_cutting_power():
    for case, kc, Q in [("aluminium", 1350.0, 24800.0),
                        ("plywood", 95.0, 612000.0)]:
        P = (kc * N_PER_MM2) * (Q * MM3_PER_MIN)  # J/m^3 * m^3/s = W
        Pk = P / KW
        add("cutting.cuttingPower", case, {"kc": kc, "Q": Q}, {"value": Pk},
            "kc is force per chip area = energy per removed volume (N/m^2 = J/m^3). "
            f"P = kc Q = {kc}e6 Pa * {Q}e-9/60 m^3/s = {P:.6g} W = {Pk:.6g} kW. "
            "Interface units: P[kW] = kc * 1e6 * Q * 1e-9 / 60 / 1e3 = kc Q / 6e7.")


def ex_spindle_needed():
    for case, Pc, eta in [("typical drive", 0.73, 0.83),
                          ("lossless limit", 1.37, 1.0)]:
        P = Pc * KW / eta / KW
        add("cutting.spindlePowerNeeded", case, {"cuttingPowerKw": Pc, "efficiency": eta}, {"value": P},
            f"Efficiency = power reaching the cut / power the spindle delivers, so P_spindle = Pc/eta = {P:.6g} kW.",
            basis="definition")


def ex_spindle_available():
    for case, Pr, n, nr in [("2.2 kW / 24000 rpm at 17300", 2.2, 17300.0, 24000.0),
                            ("3.7 kW / 18000 rpm at 9400", 3.7, 9400.0, 18000.0),
                            ("at rated speed", 1.5, 24000.0, 24000.0)]:
        T = Pr * KW / (nr * RPM)
        P = T * (n * RPM) / KW
        add("cutting.spindlePowerAvailable", case, {"ratedPowerKw": Pr, "n": n, "ratedSpeedRpm": nr},
            {"value": P},
            f"Constant torque T = P_r/omega_r = {T:.6g} N.m below rated speed; P = T omega = P_r n/n_r = {P:.6g} kW.",
            basis="empirical law as stated: constant-torque spindle model")


def ex_torque():
    exact = 60000.0 / (2 * PI)
    for case, P, n in [("1.65 kW at 14300 rpm", 1.65, 14300.0),
                       ("0.42 kW at 21800 rpm", 0.42, 21800.0)]:
        T = P * KW / (n * RPM)
        rel = (9549.0 - exact) / exact
        add("cutting.spindleTorque", case, {"powerKw": P, "n": n}, {"value": T},
            f"P = T omega, omega = 2 pi n/60 -> T = 60000 P[kW]/(2 pi n) = {exact:.7f} P/n = {T:.8g} N.m.",
            summary_check=f"differs: rounded constant (9549 vs 60000/(2 pi) = {exact:.6f}; summary is {rel:.3e} relative, i.e. about 3.1e-5 low)",
            note="Expected value uses the exact constant; an implementation using 9549 will be low by 3.1e-5 relative, "
                 "which exceeds tolerance 1e-9.")


def ex_tangential():
    for case, Pc, Vc in [("aluminium", 0.87, 377.0),
                         ("plywood", 2.31, 512.0)]:
        F = (Pc * KW) / (Vc * M_PER_MIN)
        add("cutting.tangentialForce", case, {"cuttingPowerKw": Pc, "Vc": Vc}, {"value": F},
            f"P = F v -> F = P/v = {Pc}e3 W / ({Vc}/60 m/s) = {F:.6g} N (= 60000 Pc/Vc).",
            note="This is the power-equivalent tangential force at the tool periphery: the time-mean of the sum over "
                 "teeth in cut, not the peak force on one tooth (peak on one tooth would be kc ap h_max).")


def ex_deflection():
    cases = [("1/4 in carbide, default core ratio", 63.0, 28.0, 600000.0, 6.35, None),
             ("1/8 in carbide, core ratio 0.73", 17.0, 19.0, 580000.0, 3.175, 0.73),
             ("6 mm, core ratio given as 0.8 explicitly", 41.0, 33.0, 620000.0, 6.0, 0.8)]
    for case, F, L, E, D, cr in cases:
        r = 0.8 if cr is None else cr
        d = r * D * MM
        I = PI * d ** 4 / 64.0
        delta = (F * (L * MM) ** 3) / (3 * (E * N_PER_MM2) * I) / MM
        args = {"force": F, "overhang": L, "elasticModulus": E, "diameter": D}
        if cr is not None:
            args["coreRatio"] = cr
        add("cutting.toolDeflection", case, args, {"value": delta},
            "Cantilever, end load: EI y'' = F(L - x) -> tip deflection F L^3/(3 E I); round section I = pi d^4/64, "
            f"d = {r} * {D} mm. delta = {delta:.6g} mm.",
            basis="textbook formula: end-loaded cantilever (Euler-Bernoulli)",
            note="Core ratio default 0.8 is a convention as stated, applied uniformly over the whole overhang "
                 "(shank between collet and flutes also taken at the core diameter). If the load acted at the centre "
                 "of an axial engagement ap instead of the tip, deflection at the load point would be F a^3/(3EI) with "
                 "a = L - ap/2. Shear deformation and collet compliance ignored.")


def ex_vac_slide():
    cases = [("large sheet, holds", 0.37, 63.0, 240000.0, 1.8, 140.0),
             ("small part, slides", 0.42, 54.0, 10200.0, 2.5, 115.0)]
    for case, mu, p, A, S, F in cases:
        N = (p * KPA) * (A * MM2)
        cap = mu * N / S
        add("cutting.vacuumSlidingHoldDown", case,
            {"friction": mu, "effectiveVacuumKpa": p, "sealedAreaMm2": A, "safetyFactor": S, "lateralForce": F},
            {"capacity": cap, "ratio": cap / F},
            f"Clamp force N = dp A = {p}e3 Pa * {A}e-6 m^2 = {N:.6g} N; Coulomb limit mu N; "
            f"capacity = mu N / S = {cap:.6g} N; ratio = capacity/F = {cap/F:.6g}.",
            note="Part weight neglected (normal force from vacuum only), as the summary implies.")


def ex_vac_lift():
    cases = [("small part, up-cut", 58.0, 10200.0, 2.3, 47.0),
             ("strip part, marginal", 41.0, 3600.0, 1.6, 88.0)]
    for case, p, A, S, Fa in cases:
        cap = (p * KPA) * (A * MM2) / S
        add("cutting.vacuumLiftingHoldDown", case,
            {"effectiveVacuumKpa": p, "sealedAreaMm2": A, "safetyFactor": S, "axialPull": Fa},
            {"capacity": cap, "ratio": cap / Fa},
            f"Pressure x area: dp A = {p}e3 Pa * {A}e-6 m^2; /S -> capacity {cap:.6g} N; ratio {cap/Fa:.6g}.",
            note="Part weight neglected.")


def milling_cut(D, z, n, fz, ae, ap, eta, kc=None, kc1=None, mc=None, Pr=None, nr=None):
    """Everything in SI from the inputs alone."""
    Dm, fzm, aem, apm = D * MM, fz * MM, ae * MM, ap * MM
    omega = n * RPM
    v = omega * Dm / 2.0
    vf = fzm * z * n * REV_PER_S_PER_RPM
    hmax = h_max_si(fzm, aem, Dm)
    hm = h_mean_si(fzm, aem, Dm)
    Q = aem * apm * vf
    kc_used = kc if kc is not None else kc_law(kc1, mc, hm / MM)
    P = kc_used * N_PER_MM2 * Q
    Ps = P / eta
    Ft = P / v
    T = P / omega
    out = {
        "surfaceSpeed": v / M_PER_MIN,
        "feedRate": vf / MM_PER_MIN,
        "maxChipThickness": hmax / MM,
        "meanChipThickness": hm / MM,
        "removalRate": Q / MM3_PER_MIN,
        "specificCuttingForce": kc_used,
        "cuttingPower": P / KW,
        "spindlePowerNeeded": Ps / KW,
        "tangentialForce": Ft,
        "toolTorque": T,
    }
    if Pr is not None:
        Pav = Pr * KW * n / nr
        out["powerAvailable"] = Pav / KW
        out["availableToNeededRatio"] = Pav / Ps
    return out


def ex_milling_cut():
    cases = [
        ("aluminium narrow side cut, kc given, rating given",
         dict(D=6.0, z=3, n=18000.0, fz=0.035, ae=1.2, ap=4.5, efficiency=0.81, kc=820.0,
              ratedPowerKw=2.2, ratedSpeedRpm=24000.0)),
        ("plywood full slot, kc1 and mc given, no rating",
         dict(D=9.525, z=3, n=16500.0, fz=0.21, ae=9.525, ap=6.8, efficiency=0.78, kc1=52.0, mc=0.34)),
        ("MDF wide side cut, kc1 and mc given, rating given",
         dict(D=12.0, z=3, n=14200.0, fz=0.17, ae=8.3, ap=11.5, efficiency=0.86, kc1=61.0, mc=0.29,
              ratedPowerKw=3.7, ratedSpeedRpm=18000.0)),
        ("acrylic exactly half diameter, kc given, rating given",
         dict(D=4.0, z=1, n=21500.0, fz=0.08, ae=2.0, ap=3.4, efficiency=0.74, kc=145.0,
              ratedPowerKw=1.5, ratedSpeedRpm=24000.0)),
    ]
    for case, a in cases:
        r = milling_cut(a["D"], a["z"], a["n"], a["fz"], a["ae"], a["ap"], a["efficiency"],
                        kc=a.get("kc"), kc1=a.get("kc1"), mc=a.get("mc"),
                        Pr=a.get("ratedPowerKw"), nr=a.get("ratedSpeedRpm"))
        notes = ["Side-cut reading of the engagement arc (cos phi_e = 1 - 2ae/D).",
                 "tangentialForce = Pc/v (time-mean, power-equivalent force at the periphery); "
                 "toolTorque = Pc/omega with exact 60/(2 pi) (= Ft D/2), not 9549 and not spindle power over speed."]
        if "kc1" in a:
            kc_alt = kc_law(a["kc1"], a["mc"], r["maxChipThickness"])
            notes.append(f"kc taken at the MEAN chip thickness as the summary says; at the max chip thickness it would be "
                         f"{kc_alt:.6g} N/mm^2 (and power, force, torque scale by {kc_alt/r['specificCuttingForce']:.6g}).")
        if "ratedPowerKw" not in a:
            notes.append("No spindle rating: powerAvailable and availableToNeededRatio are null and left out of expect.")
        else:
            notes.append("availableToNeededRatio = available / spindlePowerNeeded (efficiency included).")
        add("cutting.millingCut", case, a, r,
            "Vc = omega D/2; vf = fz z n; h_max = fz sin(phi_e) or fz; h_m = fz(1 - cos phi_e)/phi_e; "
            "Q = ae ap vf; kc given or kc1 h_m^-mc; Pc = kc Q (energy per volume); P_sp = Pc/eta; "
            "Ft = Pc/v; T = Pc/omega; P_av = P_r n/n_r; ratio = P_av/P_sp.",
            basis="derived",
            summary_check="summary gives no formula",
            confidence="likely",
            note=" ".join(notes))


# ======================= cross-checks =======================

def simpson(f, a, b, n=2000):
    hstep = (b - a) / n
    s = f(a) + f(b)
    for i in range(1, n):
        s += (4 if i % 2 else 2) * f(a + i * hstep)
    return s * hstep / 3


def cross_checks():
    lines = []
    # 1 mean chip by numerical integration
    fz, ae, D = 0.12, 1.7, 10.0
    phi = engagement_angle(ae, D)
    num = simpson(lambda p: fz * math.sin(p), 0.0, phi) / phi
    lines.append(("meanChipThickness by Simpson integration of fz sin phi", num, h_mean_si(fz, ae, D)))
    # 2 max chip: exact displaced-circle gap vs first-order model
    fz, ae, D = 0.11, 1.3, 8.0
    R = D / 2
    pe = engagement_angle(ae, D)
    exact = R + fz * math.sin(pe) - math.sqrt(R * R - (fz * math.cos(pe)) ** 2)
    lines.append(("maxChipThickness: exact displaced-circle gap vs fz sin phi_e (differs by O(fz^2/R))",
                  exact, h_max_si(fz, ae, D)))
    # 3 cutting power: force x speed with teeth-in-cut average vs kc Q
    D, z, n, fz, ae, ap, kc = 6.0, 3, 18000.0, 0.035, 1.2, 4.5, 820.0
    r = milling_cut(D, z, n, fz, ae, ap, 0.81, kc=kc)
    phi = engagement_angle(ae, D)
    hm = h_mean_si(fz, ae, D)
    F_tooth_mean = kc * N_PER_MM2 * (ap * MM) * (hm * MM)         # N, mean over the arc
    teeth_in_cut = z * phi / (2 * PI)                             # time-average
    P_fv = F_tooth_mean * teeth_in_cut * surface_speed_si(D * MM, n)
    lines.append(("cuttingPower via mean tooth force x teeth in cut x speed vs kc Q", P_fv / KW, r["cuttingPower"]))
    # 4 torque: Ft x R vs P/omega
    lines.append(("millingCut toolTorque via Ft x D/2 vs Pc/omega", r["tangentialForce"] * D * MM / 2, r["toolTorque"]))
    # 5 deflection by unit-load (virtual work) integration
    F, L, E, Dd = 63.0, 28.0 * MM, 600000.0 * N_PER_MM2, 6.35 * MM
    I = PI * (0.8 * Dd) ** 4 / 64
    vw = simpson(lambda x: F * (L - x) * (L - x) / (E * I), 0.0, L)
    lines.append(("toolDeflection by virtual work int M m/(EI) dx vs F L^3/(3EI)", vw / MM,
                  F * L ** 3 / (3 * E * I) / MM))
    for name, a, b in lines:
        print(f"{name}: {a:.12g} vs {b:.12g}  rel diff {abs(a-b)/abs(b):.2e}")


def main():
    ex_cutting_speed()
    ex_speed_for_surface_speed()
    ex_feed_rate()
    ex_max_chip()
    ex_feed_for_chip()
    ex_mean_chip()
    ex_removal_rate()
    ex_kc()
    ex_cutting_power()
    ex_spindle_needed()
    ex_spindle_available()
    ex_torque()
    ex_tangential()
    ex_deflection()
    ex_vac_slide()
    ex_vac_lift()
    ex_milling_cut()
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "examples.json"), "w", encoding="utf-8") as f:
        json.dump(EXAMPLES, f, indent=1, ensure_ascii=True, allow_nan=False)
        f.write("\n")
    with open(os.path.join(here, "left-out.json"), "w", encoding="utf-8") as f:
        json.dump(LEFT_OUT, f, indent=1, allow_nan=False)
        f.write("\n")
    cross_checks()


if __name__ == "__main__":
    main()
