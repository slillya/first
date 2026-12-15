"""Independent worked examples (second author, set B).

Run:  python3 -I derive.py   -> writes examples.json and left-out.json next to this file.
Everything computed in SI base units, converted explicitly to the interface units.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# explicit unit conversions
MPA = 1.0e6          # Pa per MPa
MM = 1.0e-3          # m per mm
NMM_PER_NM = 1.0e3   # N.mm per N.m
DEG = math.pi / 180  # rad per degree
SEC_PER_H = 3600.0
SEC_PER_MIN = 60.0
G0 = 9.80665         # m/s2 standard gravity

EX = []


def add(id_, case, args, expect, derivation, tol=1e-6, basis="derived",
        confidence="sure", summary="agrees", note=""):
    EX.append({"id": id_, "case": case, "args": args, "expect": expect,
               "tolerance": tol, "basis": basis, "confidence": confidence,
               "summaryCheck": summary, "derivation": derivation, "note": note})


# ---------------------------------------------------------------- endurance
def ex_unmodified():
    """Shigley eq. 6-8: Se' = 0.5 Sut for Sut <= 1400 MPa, 700 MPa above."""
    for case, sut in (("below knee", 620.0), ("above knee", 1650.0)):
        se = 0.5 * sut if sut <= 1400 else 700.0
        add("endurance.unmodifiedEnduranceLimit", case, {"Sut": sut}, {"value": se},
            "Steel rotating-beam data (Shigley eq. 6-8): Se' = 0.5 Sut up to Sut = 1400 MPa, "
            f"then constant 700 MPa. Sut = {sut} MPa -> Se' = {se} MPa.",
            basis="textbook formula: Shigley eq. 6-8 (steel)")


SURF10 = {"ground": (1.58, -0.085), "machined": (4.51, -0.265),
          "hot-rolled": (57.7, -0.718), "as-forged": (272.0, -0.995)}
SURF11 = {"ground": (1.21, -0.067), "machined": (3.04, -0.217),
          "hot-rolled": (38.6, -0.650), "as-forged": (54.9, -0.758)}


def ex_surface():
    """Marin ka = a Sut^b, Sut in MPa; constants of Shigley 9th/10th ed. Table 6-2 (SI)."""
    for finish, sut in (("machined", 620.0), ("ground", 1240.0),
                        ("hot-rolled", 440.0), ("as-forged", 760.0)):
        a, b = SURF10[finish]
        ka = a * sut ** b
        a11, b11 = SURF11[finish]
        alt = a11 * sut ** b11
        add("endurance.surfaceFactor", finish, {"Sut": sut, "finish": finish}, {"value": ka},
            f"ka = a Sut^b with (a, b) = ({a}, {b}) for {finish} (Shigley 9th/10th ed. Table 6-2, SI). "
            f"Sut = {sut} MPa -> ka = {ka:.5f}.",
            tol=2e-3, basis="standard table (recalled): Shigley 9th/10th ed. Table 6-2 SI constants",
            confidence="likely",
            note=f"Tolerance covers rounding of 3-figure constants only. Shigley 11th ed. revised the table "
                 f"(a, b) = ({a11}, {b11}) which gives ka = {alt:.4f} here; Norton's constants differ again. "
                 "If the first author used the 11th ed. table this case will differ by more than the tolerance; "
                 "that is an edition choice, not necessarily an error.")


def ex_size():
    """Shigley eq. 6-20: kb = (d/7.62)^-0.107 = 1.24 d^-0.107 for 2.79<=d<=51 mm; 1.51 d^-0.157 for 51<d<=254 mm."""
    d = 32.0
    kb = 1.24 * d ** -0.107
    add("endurance.sizeFactor", "small range", {"d": d}, {"value": kb},
        "Shigley eq. 6-20 (rotating round bar, bending/torsion): kb = 1.24 d^-0.107 for 2.79 <= d <= 51 mm. "
        f"d = 32 mm -> kb = {kb:.5f}. (Exact form (d/7.62)^-0.107 = {(d/7.62)**-0.107:.5f}.)",
        tol=1e-6, basis="textbook formula: Shigley eq. 6-20")
    d = 120.0
    kb = 1.51 * d ** -0.157
    add("endurance.sizeFactor", "large range", {"d": d}, {"value": kb},
        f"Shigley eq. 6-20: kb = 1.51 d^-0.157 for 51 < d <= 254 mm. d = 120 mm -> kb = {kb:.5f}.",
        tol=1e-6, basis="textbook formula: Shigley eq. 6-20")
    add("endurance.sizeFactor", "below 2.79 mm", {"d": 2.2}, {"value": 1.0},
        "Below 2.79 mm Shigley gives no fit; the interface states kb = 1 there.",
        basis="definition", confidence="likely",
        note="Value follows the interface's stated convention (kb = 1 below 2.79 mm), not an independent law.")


def ex_load():
    """Shigley eq. 6-26: kc = 1 bending, 0.85 axial, 0.59 torsion."""
    for k, v, why in (("bending", 1.0, "reference loading"),
                      ("axial", 0.85, "Shigley empirical axial factor"),
                      ("torsion", 0.59, "distortion energy 1/sqrt(3) = 0.577, Shigley uses 0.59")):
        add("endurance.loadFactor", k, {"kind": k}, {"value": v},
            f"Shigley eq. 6-26: kc({k}) = {v} ({why}).",
            basis="standard table (recalled): Shigley eq. 6-26", confidence="sure",
            note="Norton uses axial 0.70 and torsion 1.0 (applied with shear strength); other sources differ." if k != "bending" else "")


def ex_reliability():
    """Shigley Table 6-5: ke = 1 - 0.08 za."""
    za = {95.0: 1.645, 99.9: 3.091}
    tab = {95.0: 0.868, 99.9: 0.753}
    for p in (95.0, 99.9):
        add("endurance.reliabilityFactor", f"{p} percent", {"percent": p}, {"value": tab[p]},
            f"ke = 1 - 0.08 za (Shigley Table 6-5, 8 % std. dev. of endurance limit); za({p} %) = {za[p]} "
            f"-> ke = {1-0.08*za[p]:.4f}, tabulated {tab[p]}.",
            tol=1e-3, basis="standard table (recalled): Shigley Table 6-5", confidence="sure",
            note="Table gives 3 figures; 1 - 0.08 za gives 0.8684 / 0.7527; tolerance covers both.")


def ex_marin():
    """Se = ka kb kc kd ke kf Se' (definition)."""
    a = {"SePrime": 310.0, "ka": 0.8155, "kb": 0.8563, "ke": 0.868}
    se = a["SePrime"] * a["ka"] * a["kb"] * a["ke"]
    add("endurance.marinEnduranceLimit", "default (kc, kd, kf omitted)", a, {"value": se},
        f"Se = ka kb kc kd ke kf Se' with omitted factors 1: 310 * 0.8155 * 0.8563 * 0.868 = {se:.4f} MPa.",
        basis="definition")
    a = {"SePrime": 285.0, "ka": 0.78, "kb": 0.91, "kc": 0.85, "kd": 0.94, "ke": 0.814, "kf": 0.97}
    se = 285.0 * 0.78 * 0.91 * 0.85 * 0.94 * 0.814 * 0.97
    add("endurance.marinEnduranceLimit", "all factors set", a, {"value": se},
        f"Product of all six factors and Se' = {se:.4f} MPa.", basis="definition")


def ex_goodman():
    """Modified Goodman line sa/Se + sm/Sut = 1/n (load line through origin)."""
    sa, sm, se, sut = 135.0, 210.0, 240.0, 690.0
    n = 1 / (sa / se + sm / sut)
    add("endurance.goodmanSafetyFactor", "tensile mean", {"sa": sa, "sm": sm, "Se": se, "Sut": sut},
        {"value": n},
        "Goodman line Sa/Se + Sm/Sut = 1; scale (sa, sm) by n along the radial load line: n sa/Se + n sm/Sut = 1 "
        f"-> n = 1/(135/240 + 210/690) = {n:.6f}.",
        note="Only sm >= 0 tested; for compressive sm Shigley uses n = Se/sa (or yield), the interface does not say which.")


def ex_soderberg():
    sa, sm, se, sy = 95.0, 160.0, 210.0, 470.0
    n = 1 / (sa / se + sm / sy)
    add("endurance.soderbergSafetyFactor", "tensile mean", {"sa": sa, "sm": sm, "Se": se, "Sy": sy},
        {"value": n},
        f"Soderberg line Sa/Se + Sm/Sy = 1 with radial load line: n = 1/(95/210 + 160/470) = {n:.6f}.",
        note="Only sm >= 0 tested (compressive mean behaviour unspecified).")


def ex_gerber():
    """Gerber parabola n sa/Se + (n sm/Sut)^2 = 1, positive root."""
    sa, sm, se, sut = 135.0, 210.0, 240.0, 690.0
    # quadratic (sm/Sut)^2 n^2 + (sa/Se) n - 1 = 0
    A, B = (sm / sut) ** 2, sa / se
    n = (-B + math.sqrt(B * B + 4 * A)) / (2 * A)
    # Shigley form
    n2 = 0.5 * (sut / sm) ** 2 * (sa / se) * (-1 + math.sqrt(1 + (2 * sm * se / (sut * sa)) ** 2))
    assert abs(n - n2) < 1e-12 * n
    add("endurance.gerberSafetyFactor", "tensile mean", {"sa": sa, "sm": sm, "Se": se, "Sut": sut},
        {"value": n},
        "Gerber parabola Sa/Se + (Sm/Sut)^2 = 1 with Sa = n sa, Sm = n sm: (sm/Sut)^2 n^2 + (sa/Se) n - 1 = 0, "
        f"positive root n = {n:.6f} (same as Shigley eq. 6-47).",
        note="Same stresses as the Goodman case; Gerber must exceed Goodman (1.153605).")
    sa, sm, se, sut = 135.0, 0.0, 240.0, 690.0
    add("endurance.gerberSafetyFactor", "zero mean", {"sa": sa, "sm": sm, "Se": se, "Sut": sut},
        {"value": se / sa}, "sm = 0: quadratic degenerates to n sa/Se = 1, n = 240/135.")


def ex_miner():
    cyc = [12000.0, 45000.0, 230000.0]
    lives = [38000.0, 210000.0, 1.6e6]
    D = sum(c / l for c, l in zip(cyc, lives))
    add("endurance.minerDamage", "three blocks", {"cycles": cyc, "lives": lives}, {"value": D},
        f"Palmgren-Miner linear damage: D = sum n_i/N_i = 12000/38000 + 45000/210000 + 230000/1.6e6 = {D:.6f}.",
        basis="textbook formula: Palmgren-Miner rule")


# ---------------------------------------------------------------- gears
def ex_gears():
    d1, n1, n2 = 54.0, 18, 47
    d2 = d1 * n2 / n1
    add("gears.spurGearMatingPitchDiameter", "default", {"pitchDiameter1": d1, "teeth1": n1, "teeth2": n2},
        {"value": d2},
        f"Same module m = d1/N1 = 3 mm for both gears (meshing condition), so d2 = m N2 = 54*47/18 = {d2} mm.")
    m, z = 2.5, 37
    add("gears.spurGearPitchDiameterFromModule", "default", {"module": m, "teeth": z}, {"value": m * z},
        "Module is pitch diameter per tooth: d = m z = 2.5 * 37 = 92.5 mm.", basis="definition")
    for phi, wt in ((20.0, 3150.0), (25.0, 3150.0)):
        wn = wt / math.cos(phi * DEG)
        add("gears.spurGearNormalToothForce", f"phi {phi:g} deg", {"tangentialForce": wt, "pressureAngleDeg": phi},
            {"value": wn},
            f"Tooth force acts along the line of action, inclined phi to the pitch-line tangent; its tangential "
            f"component is Wt: Wn = Wt/cos(phi) = 3150/cos({phi:g} deg) = {wn:.4f} N.")


# ---------------------------------------------------------------- drives
def ex_drives():
    T, w = 47.5, 157.0
    add("drives.powerFromTorqueAndSpeed", "default", {"torque": T, "angularSpeed": w}, {"value": T * w},
        f"Power = rate of work of a torque: P = T w = 47.5 N.m * 157 rad/s = {T*w} W "
        "(157 rad/s = 1499 rpm; using rpm would give a 9.55x error).", basis="definition")
    P, w = 7500.0, 152.0
    add("drives.torqueFromPowerAndSpeed", "default", {"power": P, "angularSpeed": w}, {"value": P / w},
        f"T = P / w = 7500/152 = {P/w:.6f} N.m.", basis="definition")
    mu, th = 0.32, 2.85
    add("drives.capstanTensionRatio", "default", {"mu": mu, "wrapAngleRad": th}, {"value": math.exp(mu * th)},
        "Belt element equilibrium at impending slip: dT = mu T dtheta (normal force T dtheta) -> T1/T2 = exp(mu theta) "
        f"= exp(0.32*2.85) = {math.exp(mu*th):.6f}.",
        basis="textbook formula: capstan (Euler-Eytelwein) equation")
    t1, t2, r = 1420.0, 385.0, 112.5
    T = (t1 - t2) * r
    add("drives.beltDriveTorque", "default", {"tightTension": t1, "slackTension": t2, "pulleyRadius": r},
        {"value": T},
        f"Moment of belt tensions about pulley axis: T = (T1 - T2) r = (1420-385) N * 112.5 mm = {T} N.mm "
        f"(= {T/NMM_PER_NM} N.m).")


# ---------------------------------------------------------------- motors
def ex_motors():
    V, R, Kt = 24.0, 1.85, 0.062
    i = V / R
    add("motors.dcMotorStallTorque", "default", {"voltage": V, "resistance": R, "torqueConstant": Kt},
        {"value": Kt * i},
        "V = i R + Ke w; at stall w = 0 so i = V/R = 12.973 A; T = Kt i = 0.062*24/1.85 "
        f"= {Kt*i:.6f} N.m.")
    V, Kt = 24.0, 0.062
    add("motors.dcMotorNoLoadSpeed", "default", {"voltage": V, "torqueConstant": Kt}, {"value": V / Kt},
        f"No load, no friction: T = Kt i = 0 -> i = 0, V = Ke w0, Ke = Kt in SI: w0 = 24/0.062 = {V/Kt:.5f} rad/s "
        f"(= {V/Kt*SEC_PER_MIN/(2*math.pi):.1f} rpm).")
    n, L, r, B = 84, 0.045, 0.0175, 0.62
    kt = 2 * n * L * r * B
    add("motors.dcMotorTorqueConstantFromGeometry", "default",
        {"turns": n, "stackLength": L, "armatureRadius": r, "fluxDensity": B}, {"value": kt},
        "Each turn has two active sides of length L at radius r carrying i in a radial field B; force per side "
        "B i L, torque per turn 2 B i L r (ideal commutation, all sides under flux). "
        f"Kt = T/i = 2 n L r B = 2*84*0.045*0.0175*0.62 = {kt:.7f} N.m/A.",
        note="Assumes 'turns' counts turns (two conductors each), all active under the full B. If 'turns' meant "
             "conductors the result would be half.")
    Ts, w0 = 0.80, 387.0
    add("motors.dcMotorMaximumPower", "default", {"stallTorque": Ts, "noLoadSpeed": w0}, {"value": Ts * w0 / 4},
        "Linear line T = Ts(1 - w/w0); P = T w = Ts w (1 - w/w0); dP/dw = 0 at w = w0/2, T = Ts/2 -> "
        f"Pmax = Ts w0/4 = 0.8*387/4 = {Ts*w0/4} W.")


# ---------------------------------------------------------------- mechanisms
def ramp(W, L, f, h, tdeg):
    t = tdeg * DEG
    a = f * L * MM
    Lm, hm = L * MM, h * MM
    nf = W * (a * math.cos(t) - hm * math.sin(t)) / Lm
    nr = W * math.cos(t) - nf
    return nf, nr, W * math.sin(t)


def ex_mechanisms():
    args = {"weight": 1850.0, "wheelbase": 420.0, "cgFractionFromRear": 0.37, "cgHeight": 135.0, "rampDeg": 17.0}
    nf, nr, ft = ramp(1850.0, 420.0, 0.37, 135.0, 17.0)
    add("mechanisms.vehicleRampWheelLoads", "17 deg climb", args,
        {"frontNormal": nf, "rearNormal": nr, "tangential": ft},
        "Moments about the rear contact point (traction acts at ground, no moment): gravity at (a, h) in slope axes "
        "has components (-W sin t, -W cos t): Nf L = W (a cos t - h sin t). Normal sum: Nr = W cos t - Nf. "
        "Along slope, constant speed: traction = W sin t. "
        f"a = 155.4 mm -> Nf = {nf:.4f} N, Nr = {nr:.4f} N, F = {ft:.4f} N.")
    args = dict(args, rampDeg=0.0)
    nf, nr, ft = ramp(1850.0, 420.0, 0.37, 135.0, 0.0)
    add("mechanisms.vehicleRampWheelLoads", "level", args, {"frontNormal": nf, "rearNormal": nr, "tangential": ft},
        "Level ground: Nf = f W = 684.5 N, Nr = (1-f) W = 1165.5 N, no traction; cg height drops out.")
    add("mechanisms.minimumFrictionCoefficient", "default",
        {"tractionForce": 540.89, "drivenWheelNormalForce": 1185.3}, {"value": 540.89 / 1185.3},
        "No slip requires F <= mu N (Coulomb); the least mu is F/N = 540.89/1185.3.", basis="definition")
    W, tdeg, r, n, Ts, w0 = 24.5, 12.0, 0.034, 3, 0.42, 6.3
    T = W * math.sin(tdeg * DEG) * r / n
    w = w0 * (1 - T / Ts)
    add("mechanisms.servoVehicleClimb", "default",
        {"weight": W, "rampDeg": tdeg, "wheelRadius": r, "servoCount": n, "stallTorque": Ts, "noLoadSpeed": w0},
        {"torquePerServo": T, "shaftSpeed": w, "vehicleSpeed": w * r},
        "Steady climb: total traction W sin t shared by n driven wheels, each torque F r: T = W sin t r/n. "
        "Linear servo line w = w0 (1 - T/Ts); rolling without slip v = w r. "
        f"T = {T:.6f} N.m, w = {w:.6f} rad/s, v = {w*r:.6f} m/s.",
        note="Rolling resistance and drivetrain losses neglected; the n servos share the load equally.")


# ---------------------------------------------------------------- machine elements
def ex_bearing():
    C, P = 30700.0, 4250.0
    add("machineelements.bearingL10Life", "ball", {"dynamicRating": C, "equivalentLoad": P, "kind": "ball"},
        {"value": (C / P) ** 3},
        "Basic rating life (ISO 281 / Lundberg-Palmgren): L10 = (C/P)^p million rev, p = 3 for ball: "
        f"(30700/4250)^3 = {(C/P)**3:.5f}.", basis="textbook formula: ISO 281 basic rating life")
    C, P = 58500.0, 9100.0
    add("machineelements.bearingL10Life", "roller", {"dynamicRating": C, "equivalentLoad": P, "kind": "roller"},
        {"value": (C / P) ** (10 / 3)},
        f"p = 10/3 for roller bearings: (58500/9100)^(10/3) = {(C/P)**(10/3):.5f} million rev.",
        basis="textbook formula: ISO 281 basic rating life",
        note="Interface does not state the default when 'kind' is omitted (ball is the usual default); both cases set it.")
    L10, rpm = 376.8, 1450.0
    # rev / (rev/min) = min; min * 60 s/min / 3600 s/h = h
    h = L10 * 1e6 / rpm * SEC_PER_MIN / SEC_PER_H
    add("machineelements.bearingL10Hours", "default", {"l10MillionRev": L10, "rpm": rpm}, {"value": h},
        f"Revolutions / speed = time: 376.8e6 rev / 1450 rev/min = {L10*1e6/rpm:.2f} min; / 60 min/h = {h:.5f} h.",
        basis="definition")


def ex_belt_tight():
    t2, mu, wd = 310.0, 0.28, 165.0
    t1 = t2 * math.exp(mu * wd * DEG)
    add("machineelements.beltTightTension", "default", {"slackTension": t2, "mu": mu, "wrapDeg": wd},
        {"value": t1},
        "Capstan equation T1 = T2 exp(mu theta), theta in rad: 165 deg = 2.87979 rad; "
        f"T1 = 310 exp(0.28*2.87979) = {t1:.5f} N. (Using degrees directly would give exp(46.2).)",
        basis="textbook formula: capstan (Euler-Eytelwein) equation")


def screw_raise(W, dm, l, mu):
    return W * dm / 2 * (l + math.pi * mu * dm) / (math.pi * dm - mu * l)


def screw_lower(W, dm, l, mu):
    return W * dm / 2 * (math.pi * mu * dm - l) / (math.pi * dm + mu * l)


def ex_screws():
    W, dm, l, mu = 6400.0, 28.5, 7.0, 0.13
    T = screw_raise(W, dm, l, mu)
    add("machineelements.powerScrewRaiseTorque", "default", {"load": W, "meanDiameter": dm, "lead": l, "mu": mu},
        {"value": T},
        "Unroll one lead: incline of rise l over base pi dm (tan lambda = l/(pi dm)). Raising, horizontal push P "
        "with friction mu N opposing motion: P = W(sin l + mu cos l)/(cos l - mu sin l) = W(l + pi mu dm)/(pi dm - mu l). "
        f"T = P dm/2 = {T:.4f} N.mm.", basis="textbook formula: square-thread power screw (Shigley eq. 8-1)")
    T = screw_lower(W, dm, l, mu)
    add("machineelements.powerScrewLowerTorque", "self-locking", {"load": W, "meanDiameter": dm, "lead": l, "mu": mu},
        {"value": T},
        "Lowering: friction reverses: P = W(mu cos l - sin l)/(cos l + mu sin l) = W(pi mu dm - l)/(pi dm + mu l); "
        f"T = P dm/2 = {T:.4f} N.mm (positive: mu > tan lambda = 0.0782, self-locking).",
        basis="textbook formula: square-thread power screw (Shigley eq. 8-2)")
    W2, dm2, l2, mu2 = 6400.0, 28.5, 24.0, 0.08
    T = screw_lower(W2, dm2, l2, mu2)
    add("machineelements.powerScrewLowerTorque", "overhauling", {"load": W2, "meanDiameter": dm2, "lead": l2, "mu": mu2},
        {"value": T},
        f"Lead 24 mm: tan lambda = 0.268 > mu = 0.08, load drives screw down: T = {T:.4f} N.mm (negative = must be "
        "held back).", basis="textbook formula: square-thread power screw (Shigley eq. 8-2)")
    for case, m in (("with friction", mu), ("frictionless", 0.0)):
        e = W * l / (2 * math.pi * screw_raise(W, dm, l, m))
        add("machineelements.powerScrewEfficiency", case, {"load": W, "meanDiameter": dm, "lead": l, "mu": m},
            {"value": e},
            "Per revolution, output work W l, input work 2 pi T_raise: e = W l/(2 pi T) "
            f"= {e:.6f} (independent of W).",
            note="")


def ex_critical():
    m = [14.5, 8.2, 21.0]
    y = [0.084, 0.121, 0.057]
    g = 9806.65
    smy = sum(a * b for a, b in zip(m, y))
    smy2 = sum(a * b * b for a, b in zip(m, y))
    w = math.sqrt(g * smy / smy2)
    add("machineelements.shaftCriticalSpeedRayleigh", "default gravity", {"masses": m, "deflections": y},
        {"value": w},
        "Rayleigh with static deflection shape: max strain energy = 1/2 sum m_i g y_i, max kinetic energy = "
        "1/2 w^2 sum m_i y_i^2; equate: w^2 = g sum m y / sum m y^2. mm and mm/s2 cancel to 1/s2. "
        f"w = {w:.5f} rad/s.", basis="textbook formula: Rayleigh-Ritz (Shigley eq. 7-23)")
    g2 = 3721.0
    w2 = math.sqrt(g2 * smy / smy2)
    add("machineelements.shaftCriticalSpeedRayleigh", "gravity given", {"masses": m, "deflections": y, "gravity": g2},
        {"value": w2},
        f"Same formula with g = 3721 mm/s2 (Mars); deflections taken as measured under that g: w = {w2:.5f} rad/s.",
        basis="textbook formula: Rayleigh-Ritz",
        note="Tests that the optional gravity is used and is in mm/s2.")
    k, mm_ = 2.35e6, 18.4
    add("machineelements.shaftCriticalSpeedSingleMass", "default", {"stiffness": k, "mass": mm_},
        {"value": math.sqrt(k / mm_)},
        f"Whirl at the natural frequency of the mass-spring: m x'' + k x = 0 -> w = sqrt(k/m) = {math.sqrt(k/mm_):.5f} rad/s.")


def ex_keys():
    T, d, b, L, h = 385000.0, 42.0, 12.0, 56.0, 8.0
    F = 2 * T / d
    add("machineelements.keyShearStress", "default", {"torque": T, "shaftDiameter": d, "keyWidth": b, "keyLength": L},
        {"value": F / (b * L)},
        f"Force at shaft surface F = T/(d/2) = 2*385000/42 = {F:.4f} N; sheared area b L = 672 mm2: "
        f"tau = {F/(b*L):.5f} MPa (N/mm2).")
    add("machineelements.keyBearingStress", "default", {"torque": T, "shaftDiameter": d, "keyHeight": h, "keyLength": L},
        {"value": F / (h / 2 * L)},
        f"Same F = {F:.4f} N bears on half the key height: area (h/2) L = 224 mm2 -> sigma = 2F/(hL) "
        f"= {F/(h/2*L):.5f} MPa.")


def wahl(C):
    return (4 * C - 1) / (4 * C - 4) + 0.615 / C


def ex_springs():
    C = 7.3
    add("machineelements.wahlFactor", "default", {"springIndex": C}, {"value": wahl(C)},
        f"Wahl factor (curvature + direct shear): Kw = (4C-1)/(4C-4) + 0.615/C = {wahl(C):.6f} for C = 7.3.",
        basis="textbook formula: Wahl factor")
    G, d, D, Na = 79300.0, 3.2, 24.0, 8.5
    k = G * d ** 4 / (8 * D ** 3 * Na)
    add("machineelements.helicalSpringRate", "default",
        {"shearModulus": G, "wireDiameter": d, "meanCoilDiameter": D, "activeCoils": Na}, {"value": k},
        "Wire in torsion T = F D/2 over length pi D Na: strain energy U = T^2 l/(2 G J), J = pi d^4/32; "
        "Castigliano delta = dU/dF = 8 F D^3 Na/(G d^4) -> k = G d^4/(8 D^3 Na) "
        f"= {k:.6f} N/mm (MPa*mm4/mm3).", note="Transverse shear term neglected (as in summary).")
    F, d, D = 185.0, 3.2, 24.0
    C = D / d
    tau = wahl(C) * 8 * F * D / (math.pi * d ** 3)
    add("machineelements.helicalSpringWahlStress", "default", {"force": F, "wireDiameter": d, "meanCoilDiameter": D},
        {"value": tau},
        "Torsion of wire T = F D/2: tau = 16 T/(pi d^3) = 8 F D/(pi d^3), times Kw(C = D/d = 7.5) = "
        f"{wahl(C):.6f}: tau = {tau:.5f} MPa.")


# ---------------------------------------------------------------- vibration
def free_resp(m, k, z, x0, v0):
    wn = math.sqrt(k / m)
    wd = wn * math.sqrt(1 - z * z)
    s = (v0 + z * wn * x0) / wd
    return wn, wd, math.hypot(x0, s), math.atan2(s, x0)


def ex_vibration():
    w = 377.0
    add("vibration.radPerSecToHertz", "default", {"omega": w}, {"value": w / (2 * math.pi)},
        f"One cycle = 2 pi rad: f = w/(2 pi) = {w/(2*math.pi):.6f} Hz.", basis="definition")

    for case, (m, k, z, x0, v0) in (("x0>0, v0>0", (3.6, 14200.0, 0.045, 0.0085, 0.31)),
                                    ("x0<0, v0>0 (phase in 2nd quadrant)", (3.6, 14200.0, 0.12, -0.0062, 0.27)),
                                    ("undamped, phase in 3rd quadrant", (3.6, 14200.0, 0.0, -0.0062, -0.27))):
        wn, wd, A, ph = free_resp(m, k, z, x0, v0)
        add("vibration.sdofFreeResponseFromInitialConditions", case,
            {"mass": m, "stiffness": k, "dampingRatio": z, "x0": x0, "v0": v0},
            {"naturalFrequency": wn, "dampedFrequency": wd, "amplitude": A, "phase": ph},
            "m x'' + c x' + k x = 0, wn = sqrt(k/m), wd = wn sqrt(1-z^2); x = e^(-z wn t)(C1 cos wd t + C2 sin wd t), "
            "x(0) = x0 -> C1 = x0; x'(0) = v0 -> C2 = (v0 + z wn x0)/wd. A cos(wd t - phi) expands to "
            "A cos phi cos + A sin phi sin: A cos phi = x0, A sin phi = C2, phi = atan2(C2, x0). "
            f"wn = {wn:.5f}, wd = {wd:.5f} rad/s, A = {A:.6e} m, phi = {ph:.6f} rad.")

    for case, (xs, z, r) in (("below resonance", (0.0042, 0.08, 0.63)),
                             ("above resonance", (0.0042, 0.08, 1.85))):
        M = 1 / math.sqrt((1 - r * r) ** 2 + (2 * z * r) ** 2)
        ph = math.atan2(2 * z * r, 1 - r * r)
        add("vibration.sdofForcedResponse", case,
            {"staticDeflectionAmount": xs, "dampingRatio": z, "frequencyRatio": r},
            {"amplitude": xs * M, "phaseLag": ph, "magnification": M},
            "Trial x = X cos(wt - phi) in m x'' + c x' + k x = F0 cos wt; divide by k: "
            "X[(1-r^2) cos + 2 z r sin] -> X = (F0/k)/sqrt((1-r^2)^2 + (2zr)^2), tan phi = 2zr/(1-r^2). "
            f"M = {M:.6f}, X = {xs*M:.6e} m, phi = {ph:.6f} rad.",
            note="Above resonance phi > pi/2 (atan2, not atan).")

    for case, (fd, fn, z) in (("amplifying (r < sqrt 2)", (19.5, 14.2, 0.07)),
                              ("isolating (r > sqrt 2)", (48.0, 14.2, 0.07))):
        r = fd / fn
        T = math.sqrt((1 + (2 * z * r) ** 2) / ((1 - r * r) ** 2 + (2 * z * r) ** 2))
        add("vibration.baseMotionIsolation", case,
            {"driveFrequency": fd, "naturalFrequency": fn, "dampingRatio": z},
            {"frequencyRatio": r, "transmissibility": T, "responseFrequency": fd},
            "m x'' + c(x' - y') + k(x - y) = 0, y = Y e^(iwt): X/Y = (k + i c w)/(k - m w^2 + i c w) -> "
            "|X/Y| = sqrt((1 + (2zr)^2)/((1-r^2)^2 + (2zr)^2)), r = fd/fn (Hz/Hz). Linear: response at drive "
            f"frequency. r = {r:.6f}, T = {T:.6f}.",
            summary="agrees (r and response frequency); summary gives no transmissibility formula",
            note="Transmissibility taken as absolute displacement of mass over support displacement (as described).")

    F0, k, z = 145.0, 86000.0, 0.035
    add("vibration.resonantAmplitude", "default", {"forceAmplitude": F0, "stiffness": k, "dampingRatio": z},
        {"value": F0 / (2 * z * k)},
        "At w = wn inertia and stiffness cancel; damping force c wn X = F0, c wn = 2 z k: X = F0/(2 z k) "
        f"= {F0/(2*z*k):.6e} m.")

    for case, (m, M, k, z, mu, g) in (("earth gravity", (2.4, 11.5, 52000.0, 0.06, 0.35, 9.81)),
                                      ("other gravity", (2.4, 11.5, 52000.0, 0.06, 0.35, 3.71))):
        a = mu * g
        wn = math.sqrt(k / (m + M))
        X = a / wn ** 2
        F = 2 * z * k * X
        add("vibration.slipLimitedResonantDrive", case,
            {"upperMass": m, "lowerMass": M, "stiffness": k, "dampingRatio": z, "frictionCoefficient": mu, "gravity": g},
            {"maxAccelerationInG": a / g, "accelerationAmplitude": a, "forceAmplitude": F},
            "Upper body moves with lower only while m a <= mu m g: a_max = mu g. Bodies move together, wn = sqrt(k/(m+M)); "
            "harmonic motion a = wn^2 X -> X = a/wn^2; at resonance X = F0/(2 z k) -> F0 = 2 z k X = 2 z mu g (m+M). "
            f"a = {a:.6f} m/s2, X = {X:.6e} m, F0 = {F:.6f} N.",
            note="maxAccelerationInG taken as a/gravity (the given gravity) = mu. If the code divides by standard "
                 "9.80665 m/s2 instead, the 'other gravity' case shows it (0.1324 vs 0.35).")

    for d in (0.47, 1.9):
        z = d / math.sqrt(4 * math.pi ** 2 + d * d)
        add("vibration.dampingRatioFromLogarithmicDecrement", f"delta {d}", {"delta": d}, {"value": z},
            "delta = ln(x_k/x_k+1) = zeta wn Td = 2 pi zeta/sqrt(1-zeta^2); solve: zeta = delta/sqrt(4pi^2 + delta^2) "
            f"= {z:.6f}.")


# ---------------------------------------------------------------- cross checks
def cross_checks():
    out = []
    # 1 power screw raise: via lead-angle trig
    W, dm, l, mu = 6400.0, 28.5, 7.0, 0.13
    lam = math.atan(l / (math.pi * dm))
    P = W * (math.sin(lam) + mu * math.cos(lam)) / (math.cos(lam) - mu * math.sin(lam))
    out.append(("powerScrewRaiseTorque via lead-angle force polygon", P * dm / 2, screw_raise(W, dm, l, mu)))
    # efficiency via tan form e = tan(lam)(1 - mu tan lam)/(tan lam + mu)
    t = math.tan(lam)
    out.append(("powerScrewEfficiency via tan-lambda form", t * (1 - mu * t) / (t + mu),
                W * l / (2 * math.pi * screw_raise(W, dm, l, mu))))
    # 3 ramp: moments about the front contact point give Nr directly
    Wv, L, f, h, td = 1850.0, 0.420, 0.37, 0.135, 17.0 * DEG
    nr_direct = Wv * ((1 - f) * L * math.cos(td) + h * math.sin(td)) / L
    out.append(("vehicleRampWheelLoads rear load by moments about front contact", nr_direct,
                ramp(1850.0, 420.0, 0.37, 135.0, 17.0)[1]))
    # 4 free response: RK4 integration vs closed form at t = 0.037 s
    m, k, z, x0, v0 = 3.6, 14200.0, 0.12, -0.0062, 0.27
    wn, wd, A, ph = free_resp(m, k, z, x0, v0)
    c = 2 * z * math.sqrt(k * m)
    x, v, dt, T = x0, v0, 1e-6, 0.037
    def acc(x, v): return -(c * v + k * x) / m
    for _ in range(int(round(T / dt))):
        k1x, k1v = v, acc(x, v)
        k2x, k2v = v + dt / 2 * k1v, acc(x + dt / 2 * k1x, v + dt / 2 * k1v)
        k3x, k3v = v + dt / 2 * k2v, acc(x + dt / 2 * k2x, v + dt / 2 * k2v)
        k4x, k4v = v + dt * k3v, acc(x + dt * k3x, v + dt * k3v)
        x += dt / 6 * (k1x + 2 * k2x + 2 * k3x + k4x)
        v += dt / 6 * (k1v + 2 * k2v + 2 * k3v + k4v)
    out.append(("sdofFreeResponse closed form vs RK4 at t=0.037 s", x,
                A * math.exp(-z * wn * T) * math.cos(wd * T - ph)))
    # 5 resonant amplitude equals forced response at r = 1
    F0, kk, zz = 145.0, 86000.0, 0.035
    out.append(("resonantAmplitude vs forced response at r=1",
                (F0 / kk) / math.sqrt(0 + (2 * zz) ** 2), F0 / (2 * zz * kk)))
    # 6 Rayleigh single mass reduces to sqrt(k/m) with y = m g/k
    kk, mm_ = 2.35e6, 18.4
    y_mm = mm_ * G0 / kk / MM
    out.append(("Rayleigh single mass == sqrt(k/m)", math.sqrt(9806.65 * mm_ * y_mm / (mm_ * y_mm ** 2)),
                math.sqrt(kk / mm_)))
    # 7 log decrement round trip
    d = 1.9
    zz = d / math.sqrt(4 * math.pi ** 2 + d * d)
    out.append(("log decrement round trip", 2 * math.pi * zz / math.sqrt(1 - zz * zz), d))
    # 8 Max power by brute-force scan of the line
    Ts, w0 = 0.80, 387.0
    best = max(Ts * (1 - w / w0) * w for w in [w0 * i / 200000 for i in range(200001)])
    out.append(("dcMotorMaximumPower by scan", best, Ts * w0 / 4))
    return out


LEFT_OUT = []


def main():
    for fn in (ex_unmodified, ex_surface, ex_size, ex_load, ex_reliability, ex_marin, ex_goodman,
               ex_soderberg, ex_gerber, ex_miner, ex_gears, ex_drives, ex_motors, ex_mechanisms,
               ex_bearing, ex_belt_tight, ex_screws, ex_critical, ex_keys, ex_springs, ex_vibration):
        fn()
    with open(os.path.join(HERE, "examples.json"), "w") as f:
        json.dump(EX, f, indent=1)
    with open(os.path.join(HERE, "left-out.json"), "w") as f:
        json.dump(LEFT_OUT, f, indent=1)
    for name, a, b in cross_checks():
        print(f"{'OK ' if abs(a-b) <= 1e-6*abs(b) else 'BAD'} {name}: {a:.10g} vs {b:.10g}")
    print(len(EX), "cases,", len({e['id'] for e in EX}), "ids")


if __name__ == "__main__":
    main()
