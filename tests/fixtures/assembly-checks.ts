// Expected results of the assembly fixtures and one checker, so the same expectations run on the built assembly,
// on a rigidly moved copy and on a STEP copy. M maps the built coordinates to the copy's.
import { expect } from "vitest";
import type { AssemblyReport, FitKind, FreedomKind, MateType, PairReport } from "../../src/assembly/analysis";

export type V3 = [number, number, number];
export interface Map3 {
  point(p: V3): V3;
  dir(d: V3): V3;
}
export const IDENTITY_MAP: Map3 = { point: (p) => p, dir: (d) => d };

export interface ExpMate {
  a: string;
  b: string;
  type: MateType;
  fit?: FitKind;
  axis?: { point: V3; dir: V3 };
  plane?: { point: V3; normal: V3 };
  area?: number;
}
export interface ExpFit {
  shaft: string;
  hole: string;
  clearance: number;
  engaged?: number;
  /** blocked along +dir / -dir of the given direction (built coordinates) */
  stops?: { along: V3; plus: boolean; minus: boolean };
  /** a clearance too wide to locate (ruling RA3): reported as a fit, makes no mate */
  passThrough?: boolean;
}
export interface ExpJoint {
  a: string;
  b: string;
  kind: FreedomKind;
  axis?: { point: V3; dir: V3 };
  /** translations possible one way only (built coordinates) */
  oneWay?: V3[];
}
export interface Expect {
  mates: ExpMate[];
  fits?: ExpFit[];
  distances?: { a: string; b: string; value: number }[];
  interference?: { a: string; b: string; volume: number }[];
  noInterference?: boolean;
  groups?: string[][];
  joints?: ExpJoint[];
  /** mobility of the one connected set (ruling RA7) */
  mobility?: number;
  /** with open pairs: the set states no single mobility, only this range (open pairs rigid, open pairs free; ruling A7) */
  mobilityRange?: [number, number];
  /** rigid groups of the other reading, when undecided fits exist (ruling RA2); null: no other reading */
  otherGroups?: string[][] | null;
}

export interface Errors {
  clearance: number;
  volume: number;
  area: number;
  mates: string;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(...a);

export function sameLine(p: V3, d: V3, q: V3, e: V3, ctx: string) {
  expect(len(cross(d, e)), `${ctx}: axis direction`).toBeLessThan(1e-6);
  const w = sub(q, p);
  expect(len(sub(w, d.map((x) => x * dot(w, d)) as V3)), `${ctx}: axis position`).toBeLessThan(1e-4);
}

function pairOf(r: AssemblyReport, a: string, b: string): PairReport | undefined {
  const ia = r.parts.findIndex((p) => p.name === a), ib = r.parts.findIndex((p) => p.name === b);
  return r.pairs.find((p) => (p.a === ia && p.b === ib) || (p.a === ib && p.b === ia));
}

export function check(r: AssemblyReport, exp: Expect, M: Map3 = IDENTITY_MAP): Errors {
  const name = (i: number) => r.parts[i].name;
  const err: Errors = { clearance: 0, volume: 0, area: 0, mates: "" };
  // mates: every expected one found with its type and geometry, and no others
  const used = new Set<number>();
  for (const m of exp.mates) {
    const ctx = `${m.type} ${m.a} / ${m.b}`;
    const idx = r.mates.findIndex((x, i) => {
      if (used.has(i) || x.type !== m.type || (m.fit && x.fit !== m.fit)) return false;
      const na = name(x.a), nb = name(x.b);
      if (!((na === m.a && nb === m.b) || (na === m.b && nb === m.a))) return false;
      if (m.plane && x.normal) {
        const n = M.dir(m.plane.normal);
        if (Math.abs(Math.abs(dot(n, x.normal)) - 1) > 1e-6) return false;
        if (Math.abs(dot(n, sub(x.point!, M.point(m.plane.point)))) > 1e-4) return false;
      }
      return true;
    });
    expect(idx, `${ctx}: mate found`).toBeGreaterThanOrEqual(0);
    used.add(idx);
    const x = r.mates[idx];
    if (m.axis) sameLine(x.axis!.point, x.axis!.direction, M.point(m.axis.point), M.dir(m.axis.dir), ctx);
    if (m.area !== undefined) {
      const e = Math.abs(x.area! - m.area) / m.area;
      err.area = Math.max(err.area, e);
      expect(e, `${ctx}: area ${x.area} vs ${m.area}`).toBeLessThan(0.01);
    }
  }
  const extra = r.mates.filter((_, i) => !used.has(i)).map((x) => x.text);
  expect(extra, "mates not expected").toEqual([]);
  err.mates = `${used.size}/${exp.mates.length}`;
  for (const f of exp.fits ?? []) {
    const ctx = `fit ${f.shaft} in ${f.hole}`;
    const xs = r.pairs.flatMap((p) => p.fits).filter((x) => name(x.shaftPart) === f.shaft && name(x.holePart) === f.hole && (x.role === "pass-through") === !!f.passThrough);
    expect(xs.length, `${ctx}: found`).toBeGreaterThan(0);
    for (const x of xs) {
      const e = Math.abs(x.diametralClearance - f.clearance);
      err.clearance = Math.max(err.clearance, e);
      expect(e, `${ctx}: clearance ${x.diametralClearance} vs ${f.clearance}`).toBeLessThanOrEqual(0.001);
      expect(Math.abs(x.radialClearance - f.clearance / 2)).toBeLessThanOrEqual(0.0005);
      if (f.engaged !== undefined) expect(Math.abs(x.engagedLength - f.engaged), `${ctx}: engaged length`).toBeLessThan(1e-4);
      if (f.stops) {
        const s = dot(M.dir(f.stops.along), x.axis.direction) > 0;
        expect(x.stop, `${ctx}: stops`).toEqual(s ? { plus: f.stops.plus, minus: f.stops.minus } : { plus: f.stops.minus, minus: f.stops.plus });
      }
    }
  }
  for (const d of exp.distances ?? []) {
    const p = pairOf(r, d.a, d.b);
    expect(p?.distance, `distance ${d.a} / ${d.b}`).toBeTruthy();
    const e = Math.abs(p!.distance!.value - d.value);
    err.clearance = Math.max(err.clearance, e);
    expect(e, `distance ${d.a} / ${d.b}: ${p!.distance!.value} vs ${d.value}`).toBeLessThanOrEqual(0.001);
    expect(p!.interference).toBeNull();
  }
  for (const v of exp.interference ?? []) {
    const p = pairOf(r, v.a, v.b);
    expect(p?.interference, `interference ${v.a} / ${v.b}`).toBeTruthy();
    const e = Math.abs(p!.interference!.volume - v.volume) / v.volume;
    err.volume = Math.max(err.volume, e);
    expect(e, `interference ${v.a} / ${v.b}: ${p!.interference!.volume} vs ${v.volume}`).toBeLessThan(0.01);
  }
  if (exp.noInterference) expect(r.pairs.filter((p) => p.interference).map((p) => `${name(p.a)} / ${name(p.b)}`)).toEqual([]);
  if (exp.groups) {
    const got = r.kinematics.rigidGroups.map((g) => g.parts.map(name).sort().join(" + ")).sort();
    expect(got).toEqual(exp.groups.map((g) => [...g].sort().join(" + ")).sort());
  }
  if (exp.mobility !== undefined) expect(r.kinematics.sets.map((x) => x.mobility), "mobility").toEqual([exp.mobility]);
  if (exp.mobilityRange !== undefined) {
    expect(r.kinematics.sets.map((x) => x.mobility), "no single mobility over open pairs").toEqual([null]);
    expect(r.kinematics.sets.map((x) => x.mobilityRange), "mobility range").toEqual([exp.mobilityRange]);
  }
  if (exp.otherGroups !== undefined) {
    const o = r.kinematics.otherReading;
    if (exp.otherGroups === null) expect(o).toBeNull();
    else expect(o!.rigidGroups.map((g) => g.map(name).sort().join(" + ")).sort()).toEqual(exp.otherGroups.map((g) => [...g].sort().join(" + ")).sort());
  }
  if (exp.joints) expect(r.kinematics.joints.map((j) => j.freedom.text).length, "joints between rigid groups").toBe(exp.joints.length);
  for (const j of exp.joints ?? []) {
    const ga = r.kinematics.rigidGroups.find((g) => g.parts.some((p) => name(p) === j.a))!;
    const gb = r.kinematics.rigidGroups.find((g) => g.parts.some((p) => name(p) === j.b))!;
    const jt = r.kinematics.joints.find((x) => (x.groupA === ga.index && x.groupB === gb.index) || (x.groupA === gb.index && x.groupB === ga.index));
    const ctx = `joint ${j.a} / ${j.b}`;
    expect(jt, ctx).toBeTruthy();
    expect(jt!.freedom.kind, `${ctx}: ${jt!.freedom.text}`).toBe(j.kind);
    if (j.axis) sameLine(jt!.freedom.axis!.point, jt!.freedom.axis!.direction, M.point(j.axis.point), M.dir(j.axis.dir), ctx);
    const ways = jt!.freedom.oneSided.filter((o) => o.kind === "translation");
    const want = (j.oneWay ?? []).map((d) => M.dir(d));
    // directions are of b relative to a; the joint may be stored the other way round
    const flip = jt!.groupA === gb.index ? -1 : 1;
    expect(ways.length, `${ctx}: one-way motions ${jt!.freedom.text}`).toBe(want.length);
    for (const w of want) expect(ways.some((o) => dot(o.direction, w) * flip > 1 - 1e-6), `${ctx}: one way along ${w}`).toBe(true);
  }
  return err;
}

/** Results of two analyses of the same assembly (built and moved or read back) agree within the tolerances. */
export function sameResults(a: AssemblyReport, b: AssemblyReport) {
  expect(b.parts.length).toBe(a.parts.length);
  for (let i = 0; i < a.parts.length; i++) expect(Math.abs(b.parts[i].volume - a.parts[i].volume) / a.parts[i].volume).toBeLessThan(1e-6);
  const key = (r: AssemblyReport) => r.pairs.filter((p) => p.status !== "clearance" || p.fits.length || p.mates.length).map((p) => `${p.a}-${p.b} ${p.status} ${p.mates.map((m) => m.type + (m.fit ?? "")).sort().join(",")} ${p.freedom.kind}`).sort();
  expect(key(b)).toEqual(key(a));
  expect(b.instances.map((g) => g.parts)).toEqual(a.instances.map((g) => g.parts));
  expect(b.kinematics.rigidGroups.map((g) => g.parts)).toEqual(a.kinematics.rigidGroups.map((g) => g.parts));
  expect(b.kinematics.joints.map((j) => `${j.groupA}-${j.groupB} ${j.freedom.kind} ${j.freedom.oneSided.length}`)).toEqual(a.kinematics.joints.map((j) => `${j.groupA}-${j.groupB} ${j.freedom.kind} ${j.freedom.oneSided.length}`));
}
