// Closed-form expectations for the assembly fixtures (tests/fixtures/assemblies.ts), in built coordinates.
import type { Expect, ExpFit, ExpJoint, ExpMate, V3 } from "./assembly-checks";
import { FLANGE, GEAR, HINGE, SHAFT, flangeExpect, gearExpect, gearOverlapArea, hingeExpect, shaftExpect } from "./assemblies";

const Z: V3 = [0, 0, 1];

/**
 * Joint reading (the default, ruling RA2). The bolts sit in 1 mm diametral clearance: above the largest clearance of
 * H11/c11 at 10 to 11 mm (315 um at nominal 11 mm, band over 10 up to 18), so they pass through and locate nothing
 * (ruling RA3): no coaxial mate between a flange and a bolt. The nut on the bolt is size on size: an undecided
 * cylindrical mate. Mobility: flange B on A planar (3); each bolt planar on A (3) less its idle spin (2); each hex
 * nut turns on its bolt (1, a nut is not round): 3 + 3 n. In the fastened reading every nut holds and the stack is one
 * rigid body.
 */
export function flangeExpectation(n: number): Expect {
  const e = flangeExpect(n);
  const c = (k: number): V3 => [FLANGE.boltCircle * Math.cos((2 * Math.PI * k) / n), FLANGE.boltCircle * Math.sin((2 * Math.PI * k) / n), 0];
  const mates: ExpMate[] = [{ a: "flange A", b: "flange B", type: "planar", plane: { point: [0, 0, FLANGE.t], normal: Z }, area: e.areaAB }];
  const fits: ExpFit[] = [];
  const joints: ExpJoint[] = [{ a: "flange A", b: "flange B", kind: "planar", oneWay: [[0, 0, -1]] }];
  for (let k = 0; k < n; k++) {
    const bolt = `bolt ${k + 1}`, nut = `nut ${k + 1}`, axis = { point: c(k), dir: Z };
    mates.push(
      { a: "flange A", b: bolt, type: "planar", plane: { point: [0, 0, 2 * FLANGE.t], normal: Z }, area: e.areaHead },
      { a: "flange B", b: nut, type: "planar", plane: { point: [0, 0, 0], normal: Z }, area: e.areaNut },
      { a: bolt, b: nut, type: "coaxial", fit: "size-on-size", axis, area: e.areaNutBore },
    );
    fits.push(
      { shaft: bolt, hole: "flange A", clearance: e.boltClearance, engaged: FLANGE.t, stops: { along: Z, plus: false, minus: true }, passThrough: true },
      { shaft: bolt, hole: "flange B", clearance: e.boltClearance, engaged: FLANGE.t, stops: { along: Z, plus: false, minus: false }, passThrough: true },
      { shaft: bolt, hole: nut, clearance: 0, engaged: FLANGE.nutH, stops: { along: Z, plus: false, minus: false } },
    );
    joints.push(
      // the bolt lifts off flange A; the nut drops off flange B; the nut turns on the bolt and can leave it downward only
      { a: "flange A", b: bolt, kind: "planar", oneWay: [Z] },
      { a: "flange B", b: nut, kind: "planar", oneWay: [[0, 0, -1]] },
      { a: bolt, b: nut, kind: "revolute", axis, oneWay: [[0, 0, -1]] },
    );
  }
  const all = ["flange A", "flange B", ...Array.from({ length: n }, (_, k) => [`bolt ${k + 1}`, `nut ${k + 1}`]).flat()];
  return { mates, fits, noInterference: true, groups: all.map((p) => [p]), joints, mobility: 3 + 3 * n, otherGroups: [all] };
}

export function shaftExpectation(): Expect {
  const e = shaftExpect();
  const S = SHAFT;
  const axis = { point: [0, 0, 0] as V3, dir: Z };
  const z1 = S.lip, z2 = S.length - S.lip;
  return {
    mates: [
      { a: "housing", b: "outer ring 1", type: "planar", plane: { point: [0, 0, z1], normal: Z }, area: e.areaLip },
      { a: "housing", b: "outer ring 1", type: "coaxial", fit: "size-on-size", axis, area: e.areaBore },
      { a: "housing", b: "outer ring 2", type: "planar", plane: { point: [0, 0, z2], normal: Z }, area: e.areaLip },
      { a: "housing", b: "outer ring 2", type: "coaxial", fit: "size-on-size", axis, area: e.areaBore },
      { a: "shaft", b: "inner ring 1", type: "planar", plane: { point: [0, 0, z1 + S.ringW], normal: Z }, area: e.areaShoulder },
      { a: "shaft", b: "inner ring 1", type: "coaxial", fit: "size-on-size", axis, area: e.areaSeat },
      { a: "shaft", b: "inner ring 2", type: "planar", plane: { point: [0, 0, z2 - S.ringW], normal: Z }, area: e.areaShoulder },
      { a: "shaft", b: "inner ring 2", type: "coaxial", fit: "size-on-size", axis, area: e.areaSeat },
      { a: "inner ring 1", b: "outer ring 1", type: "bearing", axis },
      { a: "inner ring 2", b: "outer ring 2", type: "bearing", axis },
    ],
    fits: [
      { shaft: "outer ring 1", hole: "housing", clearance: 0, engaged: S.ringW, stops: { along: Z, plus: false, minus: true } },
      { shaft: "outer ring 2", hole: "housing", clearance: 0, engaged: S.ringW, stops: { along: Z, plus: true, minus: false } },
      { shaft: "shaft", hole: "inner ring 1", clearance: 0, engaged: S.ringW, stops: { along: Z, plus: false, minus: true } },
      { shaft: "shaft", hole: "inner ring 2", clearance: 0, engaged: S.ringW, stops: { along: Z, plus: true, minus: false } },
      { shaft: "inner ring 1", hole: "outer ring 1", clearance: 2 * (S.outerIn - S.innerOut), engaged: S.ringW },
    ],
    noInterference: true,
    // joint reading (ruling RA2): the four size-on-size ring seats are undecided cylindrical mates, so every part is its
    // own group; each ring is held axially between a lip or shoulder and its bearing, so each joint is a revolute.
    // All six parts are round about the one axis: every turn is idle, nothing else moves, mobility 0 (RA7).
    groups: [["housing"], ["outer ring 1"], ["outer ring 2"], ["shaft"], ["inner ring 1"], ["inner ring 2"]],
    joints: [
      { a: "housing", b: "outer ring 1", kind: "revolute", axis },
      { a: "housing", b: "outer ring 2", kind: "revolute", axis },
      { a: "shaft", b: "inner ring 1", kind: "revolute", axis },
      { a: "shaft", b: "inner ring 2", kind: "revolute", axis },
      { a: "outer ring 1", b: "inner ring 1", kind: "revolute", axis },
      { a: "outer ring 2", b: "inner ring 2", kind: "revolute", axis },
    ],
    mobility: 0,
    // fastened reading: the seats hold, giving the two groups of round 1
    otherGroups: [["housing", "outer ring 1", "outer ring 2"], ["shaft", "inner ring 1", "inner ring 2"]],
  };
}

export function hingeExpectation(clearance: number): Expect {
  const e = hingeExpect(clearance);
  const H = HINGE;
  const axis = { point: [0, 0, 0] as V3, dir: Z };
  const kind = clearance > 0 ? "clearance" : "interference";
  // H11/c11 at 6 mm (band over 3 up to 6): hole 0 to +75 um, shaft -70 to -145 um: largest clearance 220 um. A pin
  // with more play passes through and locates nothing (ruling RA3).
  const passThrough = clearance * 1000 > 220;
  const exp: Expect = {
    mates: [
      { a: "leaf A", b: "leaf B", type: "planar", plane: { point: [0, 0, H.knuckle], normal: Z }, area: e.areaKnuckle },
      { a: "leaf A", b: "leaf B", type: "planar", plane: { point: [0, 0, 2 * H.knuckle], normal: Z }, area: e.areaKnuckle },
      { a: "leaf A", b: "pin", type: "planar", plane: { point: [0, 0, 3 * H.knuckle], normal: Z }, area: e.areaHead },
      ...(passThrough ? [] : ([{ a: "leaf A", b: "pin", type: "coaxial", fit: kind, axis }, { a: "leaf B", b: "pin", type: "coaxial", fit: kind, axis }] as ExpMate[])),
    ],
    fits: [
      { shaft: "pin", hole: "leaf A", clearance, engaged: H.knuckle, stops: { along: Z, plus: false, minus: true }, passThrough },
      { shaft: "pin", hole: "leaf B", clearance, engaged: H.knuckle, stops: { along: Z, plus: false, minus: false }, passThrough },
    ],
    otherGroups: null,
  };
  if (passThrough) {
    // the leaves slide on each other between the knuckle faces (both ways), the pin rests on leaf A by its head:
    // leaf B on A planar (3), pin on A planar (3) less its idle spin: mobility 5
    exp.distances = [{ a: "leaf B", b: "pin", value: clearance / 2 }];
    exp.noInterference = true;
    exp.groups = [["leaf A"], ["leaf B"], ["pin"]];
    exp.joints = [
      { a: "leaf A", b: "leaf B", kind: "planar" },
      { a: "leaf A", b: "pin", kind: "planar", oneWay: [Z] },
    ];
    exp.mobility = 5;
  } else if (clearance > 0) {
    exp.distances = [{ a: "leaf B", b: "pin", value: clearance / 2 }];
    exp.noInterference = true;
    exp.groups = [["leaf A"], ["leaf B"], ["pin"]];
    exp.joints = [
      { a: "leaf A", b: "leaf B", kind: "revolute", axis },
      { a: "leaf A", b: "pin", kind: "revolute", axis, oneWay: [Z] },
      { a: "leaf B", b: "pin", kind: "revolute", axis, oneWay: [Z] },
    ];
  } else {
    exp.interference = [{ a: "leaf A", b: "pin", volume: e.interferenceA }, { a: "leaf B", b: "pin", volume: e.interferenceB }];
    // 30 um is within the largest interference of the preferred fits at 6 to 10 mm (H7/u6, 37 um): press fit as
    // modelled, fixed (ruling RA2)
    exp.groups = [["leaf A", "leaf B", "pin"]];
    exp.joints = [];
    exp.mobility = 0;
  }
  return exp;
}

export function gearExpectation(short: number): Expect {
  const e = gearExpect();
  const G = GEAR;
  const C = G.rt + G.rr + G.tipClearance - short;
  const ax = (x: number) => ({ point: [x, 0, 0] as V3, dir: Z });
  const exp: Expect = {
    mates: [
      { a: "plate", b: "shaft 1", type: "coaxial", fit: "size-on-size", axis: ax(0), area: e.areaShaftBore },
      { a: "plate", b: "shaft 2", type: "coaxial", fit: "size-on-size", axis: ax(C), area: e.areaShaftBore },
      { a: "shaft 1", b: "gear 1", type: "coaxial", fit: "clearance", axis: ax(0) },
      { a: "shaft 2", b: "gear 2", type: "coaxial", fit: "clearance", axis: ax(C) },
      { a: "plate", b: "gear 1", type: "planar", plane: { point: [0, 0, 0], normal: Z }, area: e.areaGearFace },
      { a: "plate", b: "gear 2", type: "planar", plane: { point: [0, 0, 0], normal: Z }, area: e.areaGearFace },
    ],
    fits: [
      { shaft: "shaft 1", hole: "gear 1", clearance: e.gearClearance, engaged: G.t, stops: { along: Z, plus: false, minus: false } },
      { shaft: "shaft 2", hole: "gear 2", clearance: e.gearClearance, engaged: G.t, stops: { along: Z, plus: false, minus: false } },
      { shaft: "shaft 1", hole: "plate", clearance: 0, engaged: G.plate },
      { shaft: "shaft 2", hole: "plate", clearance: 0, engaged: G.plate },
    ],
    distances: [{ a: "shaft 1", b: "gear 1", value: e.gearClearance / 2 }, { a: "shaft 2", b: "gear 2", value: e.gearClearance / 2 }],
  };
  // joint reading (ruling RA2): the shafts are size on size in the plate, undecided cylindrical mates: five groups.
  // Each shaft slides (its spin is idle) and each gear turns on the plate: mobility 4. Fastened: plate and shafts hold.
  exp.groups = [["plate"], ["shaft 1"], ["shaft 2"], ["gear 1"], ["gear 2"]];
  exp.joints = [
    { a: "plate", b: "shaft 1", kind: "cylindrical", axis: ax(0) },
    { a: "plate", b: "shaft 2", kind: "cylindrical", axis: ax(C) },
    { a: "plate", b: "gear 1", kind: "revolute", axis: ax(0), oneWay: [Z] },
    { a: "plate", b: "gear 2", kind: "revolute", axis: ax(C), oneWay: [Z] },
    { a: "shaft 1", b: "gear 1", kind: "cylindrical", axis: ax(0) },
    { a: "shaft 2", b: "gear 2", kind: "cylindrical", axis: ax(C) },
  ];
  exp.mobility = 4;
  exp.otherGroups = [["plate", "shaft 1", "shaft 2"], ["gear 1"], ["gear 2"]];
  if (short <= G.tipClearance) {
    exp.distances!.push({ a: "gear 1", b: "gear 2", value: G.tipClearance - short });
    exp.noInterference = true;
  } else {
    // the teeth overlap with no reading: the gears' joint is not determined (rulings RA4, RA12), not a rigid group.
    // Ruling A7: an open pair lies between free and rigid. Free: mobility 4 as above. Rigid (the gears held together on
    // two parallel axes): neither gear turns, the shafts still slide (their spins idle): mobility 2. So the range [2, 4]
    // and no single number; each gear's joint to the plate is revolute if the pair is free but held (resting) if rigid:
    // not determined. Plate-shaft and shaft-gear stay cylindrical either way (the shaft slides and spins in the gear).
    exp.interference = [{ a: "gear 1", b: "gear 2", volume: gearOverlapArea(C) * G.t }];
    exp.joints = exp.joints.map((j) => (j.a === "plate" && j.b.startsWith("gear") ? { a: j.a, b: j.b, kind: "undetermined" } : j));
    exp.joints.push({ a: "gear 1", b: "gear 2", kind: "undetermined" });
    delete exp.mobility;
    exp.mobilityRange = [2, 4];
  }
  return exp;
}
