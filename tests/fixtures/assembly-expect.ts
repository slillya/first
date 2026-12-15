// Closed-form expectations for the assembly fixtures (tests/fixtures/assemblies.ts), in built coordinates.
import type { Expect, ExpFit, ExpMate, V3 } from "./assembly-checks";
import { FLANGE, GEAR, HINGE, SHAFT, flangeExpect, gearExpect, gearOverlapArea, hingeExpect, shaftExpect } from "./assemblies";

const Z: V3 = [0, 0, 1];

export function flangeExpectation(n: number): Expect {
  const e = flangeExpect(n);
  const c = (k: number): V3 => [FLANGE.boltCircle * Math.cos((2 * Math.PI * k) / n), FLANGE.boltCircle * Math.sin((2 * Math.PI * k) / n), 0];
  const mates: ExpMate[] = [{ a: "flange A", b: "flange B", type: "planar", plane: { point: [0, 0, FLANGE.t], normal: Z }, area: e.areaAB }];
  const fits: ExpFit[] = [];
  for (let k = 0; k < n; k++) {
    const bolt = `bolt ${k + 1}`, nut = `nut ${k + 1}`, axis = { point: c(k), dir: Z };
    mates.push(
      { a: "flange A", b: bolt, type: "planar", plane: { point: [0, 0, 2 * FLANGE.t], normal: Z }, area: e.areaHead },
      { a: "flange A", b: bolt, type: "coaxial", fit: "clearance", axis },
      { a: "flange B", b: bolt, type: "coaxial", fit: "clearance", axis },
      { a: "flange B", b: nut, type: "planar", plane: { point: [0, 0, 0], normal: Z }, area: e.areaNut },
      { a: bolt, b: nut, type: "coaxial", fit: "size-on-size", axis, area: e.areaNutBore },
    );
    fits.push(
      { shaft: bolt, hole: "flange A", clearance: e.boltClearance, engaged: FLANGE.t, stops: { along: Z, plus: false, minus: true } },
      { shaft: bolt, hole: "flange B", clearance: e.boltClearance, engaged: FLANGE.t, stops: { along: Z, plus: false, minus: false } },
      { shaft: bolt, hole: nut, clearance: 0, engaged: FLANGE.nutH, stops: { along: Z, plus: false, minus: false } },
    );
  }
  const all = ["flange A", "flange B", ...Array.from({ length: n }, (_, k) => [`bolt ${k + 1}`, `nut ${k + 1}`]).flat()];
  return { mates, fits, noInterference: true, groups: [all], joints: [] };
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
    groups: [["housing", "outer ring 1", "outer ring 2"], ["shaft", "inner ring 1", "inner ring 2"]],
    joints: [{ a: "housing", b: "shaft", kind: "revolute", axis }],
  };
}

export function hingeExpectation(clearance: number): Expect {
  const e = hingeExpect(clearance);
  const H = HINGE;
  const axis = { point: [0, 0, 0] as V3, dir: Z };
  const kind = clearance > 0 ? "clearance" : "interference";
  const exp: Expect = {
    mates: [
      { a: "leaf A", b: "leaf B", type: "planar", plane: { point: [0, 0, H.knuckle], normal: Z }, area: e.areaKnuckle },
      { a: "leaf A", b: "leaf B", type: "planar", plane: { point: [0, 0, 2 * H.knuckle], normal: Z }, area: e.areaKnuckle },
      { a: "leaf A", b: "pin", type: "planar", plane: { point: [0, 0, 3 * H.knuckle], normal: Z }, area: e.areaHead },
      { a: "leaf A", b: "pin", type: "coaxial", fit: kind, axis },
      { a: "leaf B", b: "pin", type: "coaxial", fit: kind, axis },
    ],
    fits: [
      { shaft: "pin", hole: "leaf A", clearance, engaged: H.knuckle, stops: { along: Z, plus: false, minus: true } },
      { shaft: "pin", hole: "leaf B", clearance, engaged: H.knuckle, stops: { along: Z, plus: false, minus: false } },
    ],
  };
  if (clearance > 0) {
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
    exp.groups = [["leaf A", "leaf B", "pin"]];
    exp.joints = [];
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
  if (short <= G.tipClearance) {
    exp.distances!.push({ a: "gear 1", b: "gear 2", value: G.tipClearance - short });
    exp.noInterference = true;
    exp.groups = [["plate", "shaft 1", "shaft 2"], ["gear 1"], ["gear 2"]];
    exp.joints = [
      { a: "plate", b: "gear 1", kind: "revolute", axis: ax(0), oneWay: [Z] },
      { a: "plate", b: "gear 2", kind: "revolute", axis: ax(C), oneWay: [Z] },
    ];
  } else {
    exp.interference = [{ a: "gear 1", b: "gear 2", volume: gearOverlapArea(C) * G.t }];
    exp.groups = [["plate", "shaft 1", "shaft 2", "gear 1", "gear 2"]];
  }
  return exp;
}
