// The design review panel: material and process, what the part is for, the
// findings from the rules (no network needed), what the recogniser measured,
// and an optional second opinion from Claude.
import { useEffect, useState } from "preact/hooks";
import { MATERIALS, PROCESSES, type MaterialFamily } from "../eng";
import { seedRule, seedSource } from "../../knowledge/seed-search";
import { DIRECTIONS, USE_CASE_MAX, type DirectionId } from "../model/schema";
import { aiBusy, aiStatus, stop } from "../ai/agent";
import { asm, doc, kernelPhase, mesh, setPartProps } from "../model/store";
import { askClaude } from "../review/agent";
import {
  autoFindings,
  chooseBuild,
  chooseMaterial,
  chooseProcess,
  choosePull,
  chosen,
  directions,
  MOULDING,
  PRINTING,
  claudeConfigured,
  claudeError,
  claudeFindings,
  claudeNote,
  claudeRan,
  closeReview,
  focusedId,
  focusFinding,
  reviewFeatures,
  reviewMessage,
  reviewOpen,
  reviewPhase,
  runReview,
} from "../review/state";
import type { Feature, Finding, PartFeatures, Vec3 } from "../review/types";
import { viewport } from "../view/Viewport";
import { Icon } from "./Icon";

// Build-time constant: true only in the Claude artifact build. Claude there goes through the viewer's
// account with a different tool path, which the review does not use yet.
const ARTIFACT = import.meta.env.MODE === "artifact";

const FAMILY_LABEL: Record<MaterialFamily, string> = {
  amorphous: "Plastics, amorphous",
  semicrystalline: "Plastics, semicrystalline",
  "semicrystalline-filled": "Plastics, glass filled",
  metal: "Metals",
};

const SEV_ORDER = { error: 0, warn: 1, info: 2 } as const;
const SEV_WORD = { error: ["error", "errors"], warn: ["warning", "warnings"], info: ["note", "notes"] } as const;
const SEV_MARK = { error: "!", warn: "▲", info: "i" } as const;

const TYPE_WORD: Record<string, [string, string]> = {
  cantilever: ["snap arm", "snap arms"],
  hole: ["hole", "holes"],
  shaft: ["pin", "pins"],
  "thin-wall": ["wall", "walls"],
};

function plural(n: number, [one, many]: readonly [string, string]) {
  return `${n} ${n === 1 ? one : many}`;
}

function typeWord(type: string): [string, string] {
  const w = type.replace(/-/g, " ");
  return TYPE_WORD[type] ?? [w, `${w}s`];
}

export function summaryLine(findings: Finding[], pf: PartFeatures | null): string {
  const sev = (["error", "warn", "info"] as const).flatMap((s) => {
    const n = findings.filter((f) => f.severity === s).length;
    return n ? [plural(n, SEV_WORD[s])] : [];
  });
  const counts = new Map<string, number>();
  for (const f of pf?.features ?? []) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
  const found = [...counts].map(([t, n]) => plural(n, typeWord(t)));
  const left = sev.length ? sev.join(", ") : "No findings";
  return found.length ? `${left} · ${found.join(", ")}` : `${left} · no features recognised`;
}

const num = (v: number, d = 2) => (Number.isFinite(v) ? String(Number(v.toFixed(d))) : "∞");

/** A value with the unit its name implies; the rules name them consistently. */
export function formatValue(key: string, v: number): string {
  if (!Number.isFinite(v)) return "unlimited";
  if (/strain$/i.test(key) && !/ratio/i.test(key)) return `${num(v * 100, 2)} %`;
  if (/variation$/i.test(key)) return `${num(v * 100, 0)} %`;
  if (/ratio/i.test(key) || /^(rOverT|lOverT|Kt)$/.test(key)) return num(v, 2);
  if (/force$/i.test(key)) return `${num(v, 1)} N`;
  if (/deg$/i.test(key)) return `${num(v, 0)}°`;
  return `${num(v, 2)} mm`;
}

const label = (key: string) => {
  const words = key.replace(/Deg$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function ranRules(pf: PartFeatures | null, material: string, process: string): string {
  const types = new Set((pf?.features ?? []).map((f) => f.type));
  const parts = [];
  if (types.has("cantilever")) parts.push("snap arm strain, forces and root");
  if (types.has("hole") || types.has("shaft")) parts.push("hole and pin sizes");
  if (types.has("thin-wall")) parts.push("wall thickness");
  parts.push("overall minimum thickness");
  return `No findings. Checked ${parts.join(", ")} for ${material} made by ${process}.`;
}

// ---------------------------------------------------------------------------
// What was measured

const dims = (pairs: [string, string | number | null | undefined, string?][]) =>
  pairs
    .flatMap(([k, v, unit = "mm"]) => {
      if (v == null) return [];
      const text = typeof v === "number" ? num(v, unit === "°" ? 0 : 2) : v;
      return [`${k} ${text}${unit && typeof v === "number" ? (unit === "°" ? unit : ` ${unit}`) : ""}`];
    })
    .join(" · ");

export function describeFeature(f: Feature): { name: string; text: string } {
  switch (f.type) {
    case "cantilever":
      return {
        name: "Snap arm",
        text: dims([
          ["length", f.length],
          ["width", f.width],
          ["root t", f.thicknessRoot],
          ["tip t", f.thicknessTip],
          ["hook", f.hook ? f.hook.height : "none"],
          ["lead", f.hook?.leadAngleDeg, "°"],
          ["return", f.hook?.returnAngleDeg, "°"],
          ["root radius", f.rootRadius ?? "sharp"],
        ]) + (f.inWall ? " · cut in a wall" : " · protruding"),
      };
    case "hole":
      return { name: "Hole", text: dims([["diameter", f.diameter], ["depth", f.depth]]) + ` · ${f.through ? "through" : "blind"}` };
    case "shaft":
      return { name: "Pin", text: dims([["diameter", f.diameter], ["length", f.length]]) };
    case "thin-wall":
      return { name: "Wall", text: dims([["thickness", f.thickness], ["area", f.area, "mm²"]]) };
    default: {
      // A feature type added to the recogniser after this panel was written: show its numbers as they are.
      const rec = f as unknown as Record<string, unknown>;
      const nums = Object.entries(rec).flatMap(([k, v]) => (typeof v === "number" && k !== "id" ? [`${label(k).toLowerCase()} ${num(v, 3)}`] : []));
      return { name: String(rec.type ?? "feature").replace(/-/g, " "), text: nums.join(" · ") || "no dimensions" };
    }
  }
}

/** "+Z" for an axis direction, else the vector. */
export function directionName(v: Vec3): string {
  const i = v.findIndex((x) => Math.abs(Math.abs(x) - 1) < 1e-6);
  return i >= 0 && v.every((x, k) => k === i || Math.abs(x) < 1e-6) ? `${v[i] > 0 ? "+" : "-"}${"XYZ"[i]}` : vec(v);
}

const vec = (v: Vec3) => `(${v.map((x) => num(x, 1)).join(", ")})`;

function Measured({ pf }: { pf: PartFeatures }) {
  const size = pf.bbox.max.map((v, i) => v - pf.bbox.min[i]);
  return (
    <details class="measured">
      <summary>What was measured</summary>
      <p class="muted">Check these against the part. If the app read something wrong, the findings for it are wrong too.</p>
      <ul class="measure-list">
        <li>
          <b>Part</b>
          <span>
            {size.map((v) => num(v, 1)).join(" × ")} mm · wall minimum {num(pf.thickness.min, 2)} mm at {vec(pf.thickness.minAt)}, median {num(pf.thickness.median, 2)} mm
          </span>
        </li>
        {(pf.draft || pf.undercuts || pf.overhangs) && (
          <li>
            <b>Directions</b>
            <span>
              {[pf.draft && `mould pull ${directionName(pf.draft.pull)}`, pf.overhangs && `print build ${directionName(pf.overhangs.build)}`].filter(Boolean).join(" · ") ||
                `mould pull ${directionName(pf.undercuts!.pull)}`}
            </span>
          </li>
        )}
        {pf.features.map((f) => {
          const d = describeFeature(f);
          return (
            <li key={f.id}>
              <b>
                {d.name} <i>{f.id}</i>
              </b>
              <span>{d.text}</span>
            </li>
          );
        })}
        {!pf.features.length && (
          <li>
            <b>Features</b>
            <span>No holes, pins, snap arms or thin walls recognised.</span>
          </li>
        )}
      </ul>
    </details>
  );
}

// ---------------------------------------------------------------------------

function FindingRow({ f, mine }: { f: Finding; mine: boolean }) {
  const [open, setOpen] = useState(false);
  const focused = focusedId.value === f.id;
  const rule = f.ruleId ? seedRule(f.ruleId) : undefined;
  const source = f.source ? (seedSource(f.source)?.title ?? f.source) : null;
  const entries = Object.entries(f.values);
  return (
    <li class={`finding ${f.severity} ${mine ? "claude" : ""} ${focused ? "focused" : ""}`} data-severity={f.severity}>
      <button
        type="button"
        class="finding-head"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          focusFinding(open && focused ? null : f);
        }}
      >
        <span class={`sev ${f.severity}`} aria-label={f.severity}>
          {SEV_MARK[f.severity]}
        </span>
        <span class="finding-text">
          <strong>
            {f.title}
            {mine && (
              <span class="from-claude">
                <Icon name="sparkle" size={12} /> Claude
              </span>
            )}
          </strong>
          <span class="finding-detail">{f.detail}</span>
        </span>
      </button>
      {open && (
        <div class="finding-more">
          <p>
            <b>Fix</b> {f.fix}
          </p>
          {entries.length > 0 && (
            <dl class="values">
              {entries.map(([k, v]) => (
                <div key={k}>
                  <dt>{label(k)}</dt>
                  <dd>{formatValue(k, v)}</dd>
                </div>
              ))}
            </dl>
          )}
          {(f.ruleId || source) && (
            <p class="muted">
              {f.ruleId && <code>{f.ruleId}</code>}
              {rule && ` ${rule.title}.`} {source && `Source: ${source}`}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function DirectionPick(props: { label: string; value: DirectionId; onChange: (d: DirectionId) => void }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      <select class="review-input" value={props.value} aria-label={props.label} onChange={(e) => props.onChange(e.currentTarget.value as DirectionId)}>
        {DIRECTIONS.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>
    </label>
  );
}

function Pickers() {
  const { material, process } = chosen();
  const [text, setText] = useState(doc.value.useCase ?? "");
  useEffect(() => setText(doc.value.useCase ?? ""), [doc.value.useCase]);
  const families = [...new Set(MATERIALS.map((m) => m.family))];
  return (
    <>
      <label class="field">
        <span class="field-label">Material</span>
        <select class="review-input" value={material ?? ""} aria-label="Material" onChange={(e) => e.currentTarget.value && chooseMaterial(e.currentTarget.value)}>
          <option value="" disabled>
            Choose…
          </option>
          {families.map((fam) => (
            <optgroup key={fam} label={FAMILY_LABEL[fam]}>
              {MATERIALS.filter((m) => m.family === fam).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label class="field">
        <span class="field-label">Process</span>
        <select class="review-input" value={process ?? ""} aria-label="Process" onChange={(e) => e.currentTarget.value && chooseProcess(e.currentTarget.value)}>
          <option value="" disabled>
            Choose…
          </option>
          {PROCESSES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {process && MOULDING.includes(process) && <DirectionPick label="Mould pull" value={directions().pull} onChange={choosePull} />}
      {process && PRINTING.includes(process) && <DirectionPick label="Print build" value={directions().build} onChange={chooseBuild} />}
      <label class="field">
        <span class="field-label">Used for</span>
        <input
          class="review-input"
          type="text"
          maxLength={USE_CASE_MAX}
          value={text}
          placeholder="What is this part for?"
          aria-label="What is this part for?"
          enterkeyhint="done"
          onInput={(e) => setText(e.currentTarget.value)}
          onChange={(e) => setPartProps({ useCase: e.currentTarget.value.trim() })}
        />
      </label>
    </>
  );
}

function ReviewSheet() {
  const { material, process } = chosen();
  const { pull, build } = directions();
  const phase = reviewPhase.value;
  const pf = reviewFeatures.value;
  const loading = kernelPhase.value === "loading";
  const meshNow = mesh.value;
  const isAsm = !!asm.value;

  // The sheet covers the lower part of the screen; bring the model into the space left above it.
  useEffect(() => {
    const t = setTimeout(() => viewport()?.fit(), 150);
    return () => clearTimeout(t);
  }, []);

  // Measure again whenever the geometry, the part or the choices change.
  useEffect(() => {
    void runReview();
  }, [material, process, pull, build, meshNow, loading, isAsm]);

  const all = [...autoFindings.value.map((f) => ({ f, mine: false })), ...claudeFindings.value.map((f) => ({ f, mine: true }))].sort(
    (a, b) => SEV_ORDER[a.f.severity] - SEV_ORDER[b.f.severity],
  );
  const busy = aiBusy.value;
  const canAsk = !ARTIFACT && phase === "ready" && claudeConfigured.value === true && !busy && !!material && !!process;

  return (
    <div class="review card" role="dialog" aria-label="Design review">
      <header>
        <Icon name="review" size={18} />
        <strong>Review</strong>
        <button type="button" class="round" aria-label="Close review" onClick={closeReview}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div class="review-body">
        <Pickers />
        {phase === "measuring" && (
          <p class="review-status" role="status">
            <span class="spinner" /> Measuring…
          </p>
        )}
        {(phase === "nosolid" || phase === "error") && <p class={`review-status ${phase === "error" ? "error" : ""}`}>{reviewMessage.value}</p>}
        {phase === "ready" && pf && (
          <>
            {!material || !process ? (
              <p class="review-status">Choose a material and a process to run the checks.</p>
            ) : (
              <p class="review-summary" data-testid="review-summary">
                {summaryLine(all.map((x) => x.f), pf)}
              </p>
            )}
            {material && process && all.length === 0 && <p class="muted review-none">{ranRules(pf, MATERIALS.find((m) => m.id === material)?.name ?? material, PROCESSES.find((p) => p.id === process)?.name ?? process)}</p>}
            <ul class="findings" data-testid="findings">
              {all.map(({ f, mine }) => (
                <FindingRow key={f.id} f={f} mine={mine} />
              ))}
            </ul>
            <Measured pf={pf} />
            {!ARTIFACT && (
              <div class="ask">
                {busy ? (
                  <button type="button" class="wide" onClick={stop}>
                    <span class="spinner" /> {aiStatus.value || "Thinking…"} Stop
                  </button>
                ) : (
                  <button type="button" class="wide primary-soft" disabled={!canAsk} onClick={() => void askClaude()}>
                    <Icon name="sparkle" size={16} /> Ask Claude
                  </button>
                )}
                {claudeConfigured.value === false && <p class="muted">Claude is not connected on this server. The checks above need no connection.</p>}
                {claudeError.value && <p class="card-error">{claudeError.value}</p>}
                {claudeRan.value && claudeNote.value && <p class="claude-note">{claudeNote.value}</p>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function Review() {
  return reviewOpen.value ? <ReviewSheet /> : null;
}
