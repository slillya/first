// RC17: advice must point the right way. For every arm of the pose fixture set (exact meshes), in every plastic of
// the materials table (so that arms fall in each band: within the limit, marginal and over-strained), no advice
// names a length below the measured one or a thickness or hook above the measured one; and for a marginal arm the
// length, thickness and hook it names leave the marginal band (strainVerdict "ok"), for an over-strained one they
// meet the limit.
import { beforeAll, describe, expect, it } from "vitest";
import { recognize } from "../src/review/recognize";
import { MARGINAL_FROM, snapFindings } from "../src/review/rules";
import { getProcess, MATERIALS } from "../src/eng";
import { strainVerdict } from "../src/eng/snapfit";
import type { CantileverFeature } from "../src/review/types";
import { initKernel, meshOfShape } from "./fixtures/parts";
import { NEGATIVES, POSITIVES } from "./fixtures/recognize-poses";

beforeAll(() => initKernel(), 60_000);

const PLASTICS = MATERIALS.filter((m) => !/^(al|steel|ss|brass|ti)-/.test(m.id));
const IM = getProcess("im");
const nums = (re: RegExp, s: string) => [...s.matchAll(re)].map((m) => Number(m[1]));

describe("RC17: advice for every arm of the fixture set", () => {
  it("the marginal band starts where strainVerdict starts it", () => {
    expect(strainVerdict(MARGINAL_FROM)).toBe("marginal");
    expect(strainVerdict(MARGINAL_FROM * (1 - 1e-12))).toBe("ok");
  });
  it("no length below the measured one, no thickness or hook above; marginal arms leave the band, over-strained ones meet the limit", () => {
    const arms: CantileverFeature[] = [];
    for (const f of [...POSITIVES, ...NEGATIVES]) for (const c of recognize(meshOfShape(f.make())).features) if (c.type === "cantilever") arms.push(c);
    const bands: Record<string, number> = {};
    const bad: string[] = [];
    let advice = 0;
    for (const c of arms)
      for (const mat of PLASTICS) {
        const fs = snapFindings(c, mat, IM, undefined, undefined);
        const strain = fs.find((f) => f.ruleId === "snap.strain");
        if (!strain || !c.hook) continue;
        const v = strain.values;
        const ratio = v.strainRatio;
        const band = strainVerdict(ratio);
        bands[band] = (bands[band] ?? 0) + 1;
        const L = c.length, t = c.thicknessRoot, y = c.hook.height;
        const at = `${c.id} L ${L} t ${t} y ${y} ${mat.id} ratio ${ratio.toFixed(4)}`;
        if (!(v.minLength >= L)) bad.push(`${at}: minLength ${v.minLength}`);
        if (!(v.maxThickness <= t)) bad.push(`${at}: maxThickness ${v.maxThickness}`);
        if (!(v.maxDeflection <= y)) bad.push(`${at}: maxDeflection ${v.maxDeflection}`);
        for (const f of fs) {
          const text = `${f.detail} ${f.fix}`;
          const lengths = [...nums(/[Ll]engthen(?: the arm)? to >= ([\d.]+) mm/g, text), ...nums(/lengthening to ([\d.]+) mm/g, text)];
          const thick = nums(/thin (?:the root|it) to <= ([\d.]+) mm/g, text);
          const hooks = nums(/(?:cut the hook|lower the lip) to <= ([\d.]+) mm/g, text);
          advice += lengths.length + thick.length + hooks.length;
          for (const x of lengths) {
            if (x < L) bad.push(`${at}: ${f.ruleId} names a length ${x} below ${L}`);
            // The named length, at this shape (strain with 1/L^2), leaves the band the arm is in.
            const r = (ratio * L * L) / (x * x);
            if (band === "marginal" && strainVerdict(r) !== "ok") bad.push(`${at}: ${f.ruleId} length ${x} leaves ratio ${r}`);
            if (band === "over-strained" && r > 1) bad.push(`${at}: ${f.ruleId} length ${x} leaves ratio ${r}`);
          }
          for (const x of thick) {
            if (x > t) bad.push(`${at}: ${f.ruleId} names a thickness ${x} above ${t}`);
            const r = (ratio * x) / t;
            if ((band === "marginal" && strainVerdict(r) !== "ok") || (band === "over-strained" && r > 1)) bad.push(`${at}: ${f.ruleId} thickness ${x} leaves ratio ${r}`);
          }
          for (const x of hooks) {
            if (x > y) bad.push(`${at}: ${f.ruleId} names a hook ${x} above ${y}`);
            const r = (ratio * x) / y;
            if ((band === "marginal" && strainVerdict(r) !== "ok") || (band === "over-strained" && r > 1)) bad.push(`${at}: ${f.ruleId} hook ${x} leaves ratio ${r}`);
          }
        }
      }
    process.stdout.write(`RC17: ${arms.length} arms x ${PLASTICS.length} plastics; bands ${JSON.stringify(bands)}; ${advice} lengths, thicknesses and hooks named\n`);
    expect(bands.marginal, "some arm is marginal in some plastic").toBeGreaterThan(5);
    expect(bands["over-strained"]).toBeGreaterThan(5);
    expect(bad).toEqual([]);
  }, 300_000);
});
