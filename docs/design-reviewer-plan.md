# Design-review agent for Napkin CAD: build plan

This is the detailed plan and status for work packages 1 to 26. The plan for the whole system, with packages 27 to 96, is in `dezeigner-master-plan.md`; the register of outside sources is in `dezeigner-sources.md`.

## Goal

Import or build a part, press Review, and get engineering feedback a senior designer would give: is this latch too stiff or too fragile, is this clearance right for the process, is this wall printable, with the numbers and the source behind each finding. The system gets better as it ingests more models and reference texts.

## What "custom tuned" and "self-learning" mean here

No model weights are trained. The reviewer is Claude plus four things that we own and can improve:

1. **Deterministic geometry recognition.** Code finds the holes, pins, thin walls and cantilever snap tabs and measures them. The model never eyeballs a dimension.
2. **Deterministic engineering calculations.** Strain, force, fit and wear come from unit-tested functions checked against published worked examples. The model never does beam maths from recall.
3. **A knowledge base** of rules, reference passages and corpus statistics, each with a citation and a trust status.
4. **An evaluation set** of parts with known good and bad features. Every change to rules, recognizer or prompt is scored against it. This is what makes "learning" measurable instead of drift.

Learning loop: ingest models and documents, extract candidate rules and statistics, verify, promote, re-score on the evaluation set. User accept/reject on findings is logged and feeds the same loop.

Limits to state plainly in the product: models scraped from the internet show common practice, not validated practice, and usually carry no material. They give priors ("90% of printed snap tabs have L/t between 5 and 12"), not ground truth. Text extracted from the internet is untrusted input: it becomes a candidate rule, never a trusted one, until verified.

## Architecture

```
src/eng/            Engineering core. Pure TypeScript, no dependencies.
  data/*.json       Materials, ISO 286 tables, process limits (already written, see below)
  materials.ts  snapfit.ts  fits.ts  processes.ts  pressfit.ts  wear.ts
src/review/         Geometry understanding and checks
  types.ts          Feature descriptors and Finding schema (the contract below)
  mesh/             Welded mesh, BVH ray casting, face fitting, edge convexity
  recognize.ts      mesh -> PartFeatures (holes, shafts, cantilevers, thin walls)
  rules.ts          PartFeatures x material x process -> Finding[] (numbers attached)
  tools.ts          Claude tools for the review agent
  prompt.ts         Review system prompt
knowledge/          Knowledge base
  schema.sql        One SQL schema for local SQLite and Cloudflare D1
  seed/*.json       Curated rules and sources, versioned in git
  store.ts          KnowledgeStore: structured lookup + hybrid text search
pipeline/           Offline learning loop (Node CLIs)
  ingest-docs.ts    PDF/HTML/Markdown -> chunks -> index -> candidate rules
  ingest-models.ts  model files -> recognizer -> observations -> statistics
  sources/          License-aware model source connectors
  eval/             Golden parts + scorer
```

The recognizer takes a triangle mesh with face labels, not OpenCascade objects. That is deliberate: the same code then runs in the browser worker, in Node for the pipeline, on STEP (tessellated by the kernel) and on STL (which is what most public models are). Corpus statistics are only meaningful if the corpus and the part under review went through the same extractor.

### Storage decision

A vector database alone is the wrong primary store. Use SQLite (local file via `node:sqlite`; Cloudflare D1 in production, same schema) with four kinds of data, each stored the way it is queried:

| Data | Storage | Why |
| --- | --- | --- |
| Hard numbers: material properties, tolerance tables, process limits | Typed JSON in the repo, read by functions | Must be exact, reviewable in a diff, and called, never retrieved by similarity |
| Design rules | `rules` table: statement, applicability (feature, material family, process), optional machine check, severity, citation, status (`seed` / `candidate` / `verified` / `rejected`) | Filter by what the part actually contains; trust is explicit |
| Reference prose (textbook and guide passages) | `chunks` table + FTS5 full-text index + embedding per chunk | Hybrid search: BM25 and cosine, fused by reciprocal rank |
| Corpus observations (one row per recognized feature per model) | `models` and `observations` tables, metrics as JSON | Percentiles and distributions are SQL aggregates |

Embeddings are optional and pluggable (`Embedder` interface). Local search is brute-force cosine over stored vectors, which is fine to about 100k chunks; production can move vectors to Cloudflare Vectorize without changing callers. With no embedder configured, search is full-text only and still works. The seed rules are also bundled into the app, so the review works offline and in the artifact build with no database at all.

### Contract: `src/review/types.ts`

```ts
export type Vec3 = [number, number, number];
export type FaceKind = "plane" | "cylinder" | "cone" | "sphere" | "torus" | "other";

/** Recognizer input. Same layout as kernel MeshData, plus optional exact face kinds from the B-rep. */
export interface ReviewMesh {
  positions: Float32Array;
  indices: Uint32Array;
  faceGroups: { start: number; count: number; faceId: number }[];
  faceKinds?: Record<number, FaceKind>; // absent for STL: infer by fitting
}

export interface HoleFeature { type: "hole"; id: string; diameter: number; depth: number; through: boolean; axis: Vec3; center: Vec3; faceIds: number[] }
export interface ShaftFeature { type: "shaft"; id: string; diameter: number; length: number; axis: Vec3; center: Vec3; faceIds: number[] }
export interface CantileverFeature {
  type: "cantilever"; id: string;
  length: number; width: number; thicknessRoot: number; thicknessTip: number;
  rootCenter: Vec3; tipCenter: Vec3; axis: Vec3; bendNormal: Vec3;
  inWall: boolean;            // U-slot tab cut in a wall, versus a protruding arm
  rootRadius: number | null;  // fillet at the root, null if sharp
  hook: { height: number; leadAngleDeg: number | null; returnAngleDeg: number | null } | null;
  faceIds: number[];
}
export interface ThinWallFeature { type: "thin-wall"; id: string; thickness: number; area: number; center: Vec3; normal: Vec3; faceIds: number[] }
export type Feature = HoleFeature | ShaftFeature | CantileverFeature | ThinWallFeature;

export interface PartFeatures {
  bbox: { min: Vec3; max: Vec3 };
  thickness: { min: number; minAt: Vec3; median: number };
  features: Feature[];
}

export interface Finding {
  id: string;
  severity: "error" | "warn" | "info";
  featureId: string | null;
  title: string;              // "Snap tab over-strained"
  detail: string;             // one or two sentences with the numbers
  values: Record<string, number>; // strain, permissible, force, ...
  fix: string;                // concrete change: "lengthen to >= 14.2 mm or thin to <= 1.3 mm"
  ruleId: string | null;      // seed rule or KB rule behind it
  source: string | null;      // citation id
}
```

## Reference data already in the repo (authored and checked by the lead; do not change values without flagging)

- `src/eng/data/materials.json`: 20 materials with E, yield, permissible snap strain (single / repeated), friction, CTE, service temperature, confidence and sources.
- `src/eng/data/iso286.json`: IT4 to IT16, shaft deviations c d e f g h js k m n p r s u, preferred fits, process IT grades.
- `src/eng/data/processes.json`: FDM, SLA, SLS, MJF, injection moulding, CNC, sheet metal limits; ISO 2768; ISO 273 clearance holes; PV limits.

## Formulas and the reference values tests must reproduce

**Cantilever snap-fit, rectangular section** (Bayer, *Snap-Fit Joints for Plastics*):

- Strain at root for tip deflection y: `eps = t*y / (C*Q*L^2)`, with C = 2/3 constant section, 1.09 thickness tapered to half at the tip, 0.86 width tapered to a quarter. Q is the root-compliance magnification, default 1 (rigid root, conservative for strain).
- Deflection force: `P = (b*t^2/6) * E*eps / L`. For the constant section this equals `E*b*t^3*y / (4*L^3)`.
- Mating force: `W = P * (mu + tan a) / (1 - mu*tan a)`. Retention force uses the return angle the same way; self-locking when `mu*tan a' >= 1` (return force infinite), and 90 degrees is always permanent.
- Optional root compliance: `Q = 1 + 1.33*(t/L)` (elastic-foundation estimate after O'Donnell 1960; label it approximate).
- Root stress concentration, advisory only: `Kt = 0.9072 * (r/t)^(-1/3)` (Peterson, stepped flat bar in bending, D/d = 3; approximate for a tab on a wall), clamped to >= 1.
- Verdicts: strain ratio = eps / permissible. > 1 error (over-strained), 0.8 to 1 warn (marginal), < 0.8 ok. Use `repeated` strain when the hook is releasable (return angle < 80 degrees or unknown), `single` when permanent.
- **Test (Bayer worked example):** PC, taper-to-half, L = 19, b = 9.5, y = 2.4, eps = 0.02, Es = 1815 MPa, mu = 0.6, lead angle 30 degrees gives t = 3.28 mm, P = 32.5 N, W = 58.5 N (within 1%).

**ISO 286 fits.** Tests: 25 H7/g6 clearance 7 to 41 um. 25 H7/p6 interference 1 to 35 um. 40 H7/s6 interference 18 to 59 um. 10 H8/f7 clearance 13 to 50 um. 50 H11/c11 clearance 130 to 450 um. 25 H7/u6 shaft +48/+61 um. 25 H7/k6 is a transition fit (shaft +2/+15).

**Press fit (Lamé).** `p = delta / ( d * [ (1/Eo)*((do^2+d^2)/(do^2-d^2) + vo) + (1/Ei)*((d^2+di^2)/(d^2-di^2) - vi) ] )`, delta diametral. Hub bore hoop stress `p*(do^2+d^2)/(do^2-d^2)`, radial `-p`, von Mises from those two. Push force `mu*p*pi*d*L`. Test: steel in steel, d = 50, do = 100, solid shaft, delta = 0.05, E = 207000 gives p = 77.6 MPa.

**Wear.** Archard depth `h = k*p*s` (k in mm^3/(N.m), p in MPa, s in m, h in mm). PV check against `pvLimits`.

**Thermal fit change.** `dClearance = D * (alphaHole - alphaShaft) * dT`.

## Seed rules (`knowledge/seed/rules.json`)

Transcribe these into JSON with fields `id, title, statement, applies {features, families, processes}, check?, severity, source, confidence`. Do not add numbers that are not here or in the data files. Sources go in `knowledge/seed/sources.json` with title, publisher, year if known, and a `license` note (all are cited as references; no text is copied).

Snap-fits (source bayer-snapfit unless noted):
- snap.strain: root strain during assembly must not exceed the permissible strain; 60% of it for repeated use. Check `strainRatio <= 1`. error.
- snap.lengthen-first: to cut strain, lengthen (eps ~ 1/L^2) before thinning (stiffness ~ t^3). info.
- snap.taper: tapering thickness to half at the tip allows about 63% more deflection at the same strain. info.
- snap.root-radius: fillet the root, r >= 0.5 t ideal; r/t < 0.25 is a stress raiser. warn. (basf-snapfit)
- snap.short-beam: L/t < 5 means beam theory under-predicts deflection and root compliance matters; treat results as approximate. info. (basf-snapfit)
- snap.lead-angle: lead-in 25 to 35 degrees typical; mating force rises steeply above about 45 degrees. warn above 45.
- snap.return-angle: about 35 to 45 degrees releasable; 90 degrees permanent; self-locking when tan a' >= 1/mu. info.
- snap.unstressed: the arm must be stress-free once assembled; plastics relax, so do not rely on residual deflection for preload. warn.
- snap.fdm-orientation: FDM arms must be printed with layers running along the beam; across the layers strength is 40 to 70% and failure is brittle. warn. (hubs-kb)
- snap.im-undercut: a moulded hook needs a pass-through window under it or a side action. info. (bayer-partmold)
- snap.mating-force: keep finger-push mating force under roughly 40 N. info, confidence typical.

Walls and moulding (bayer-partmold, protolabs-im):
- wall.min: wall below the process minimum (see processes.json). error.
- wall.recommended: wall below the process recommended value. warn.
- im.wall-range: nominal wall within the material's range in processes.json. warn.
- im.uniform-wall: keep wall variation within about 25%; transition gradually. warn.
- im.rib: rib 40 to 60% of the adjoining wall, height <= 3x wall, spacing >= 2x wall. warn.
- im.boss: boss wall <= 60% of nominal wall; tie bosses to walls with ribs; OD about 2 to 2.5x screw diameter for self-tapping screws. info.
- im.draft: >= 0.5 degree minimum, 1 to 2 recommended, more for texture. warn.
- im.corner: inside radius >= 0.5x wall. warn.

Printing (hubs-kb):
- fdm.hole: holes print 0.1 to 0.3 mm undersize; minimum 2 mm; drill or ream for accuracy. info.
- fdm.overhang: unsupported overhang up to 45 degrees; bridges to about 10 mm. info.
- print.clearance: moving parts need the process `free` clearance; below `snug` they fuse or bind. warn.
- print.escape: hollow SLS/MJF/SLA parts need escape holes (processes.json). info.

Fits and fasteners:
- fit.preferred: use ISO preferred hole-basis fits; name the nearest one. info. (ansi-b4.2)
- fit.process-grade: a fit tighter than the process IT grade cannot be held without a secondary operation. warn. (iso-286)
- fit.screw-clearance: screw holes should match ISO 273; default to the medium series, coarse for printed or moulded patterns. info. (iso-273)
- fit.press-in-plastic: press fits into plastic lose grip by stress relaxation and can crack the hub; use inserts or check hoop stress. warn.
- fit.thermal: dissimilar materials change clearance with temperature; check the extremes. info.
- fit.moisture: nylons swell with moisture (roughly 0.5% linear at 50% RH); allow for it. info, typical.
- fastener.engagement: thread engagement >= 1x d in steel, 1.5 to 2x d in aluminium, 2 to 2.5x d in plastic. warn.
- fastener.edge: hole centre at least 2x d from an edge. warn.

Wear:
- wear.pv: keep P x V below the limiting PV. warn.
- wear.pair: avoid like-on-like plastic pairs; pair acetal with nylon, or plastic with hardened steel. info, typical.

Sources: bayer-snapfit (Bayer MaterialScience, *Snap-Fit Joints for Plastics: A Design Guide*), basf-snapfit (BASF, *Snap-Fit Design Manual*), ticona-fundamentals (Ticona, *Designing with Plastic: The Fundamentals*), bayer-partmold (Bayer, *Part and Mold Design*), protolabs-im (Protolabs injection moulding design guidelines), hubs-kb (Hubs / Protolabs Network knowledge base), iso-286, ansi-b4.2, iso-273, iso-2768, mmpds, peterson (*Peterson's Stress Concentration Factors*), datasheets (typical supplier datasheets).

## Work packages

Order matters where noted. "Builder" marks standard programming to delegate to a builder agent; "Specialist" marks the parts that need the stronger agent.

| # | Package | Who | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 1 | `src/eng/` typed loaders and calculations from the formulas above, plus `tests/eng.test.ts` | Builder | data files | All reference values above pass |
| 2 | `src/review/types.ts`, `src/review/mesh/`, `src/review/recognize.ts`, shared `src/kernel/mesh.ts` (move `meshOf` out of the worker), `tests/recognize.test.ts` | Specialist | none | Fixtures built with the kernel in Node: plate with through and blind holes, pin, protruding hooked tab, U-slot tab in a wall, thin-walled box. Diameters within 1%, L and b within 5%, t within 3%, hook height within 5%, angles within 3 degrees. No cantilever reported on a plain plate or box. 50k triangles under 2 s |
| 3 | `knowledge/` schema, seed JSON, `store.ts` with a driver interface (node:sqlite and D1), hybrid search, in-memory seed search for the browser, `pipeline/kb.ts` CLI (`kb:init`, `kb:search`, `kb:stats`), tests | Builder | none | Search returns snap rules for "latch too stiff"; filters by feature and process work; candidate rules are excluded unless asked for |
| 4 | `src/review/rules.ts`: features x material x process -> findings, using packages 1 to 3; tests on the package 2 fixtures | Builder, Specialist reviews the engineering | 1, 2, 3 | A 1.5 mm x 8 mm ABS tab with 1.2 mm hook is flagged over-strained with a correct minimum length; the same tab at 16 mm passes |
| 5 | STEP and STL import: `import` feature in the schema, file bytes in IndexedDB, kernel loads them before evaluating, Toolbox entry | Builder | none | An exported STEP re-imports and builds; e2e passes |
| 6 | Review in the app: kernel request `analyze`, review panel listing findings (tap to highlight the feature's faces), material and process pickers stored on the part, Claude review turn with tools `get_features`, `check_snap_fit`, `check_fit`, `lookup_material`, `search_knowledge`; deterministic findings shown even with no API key | Builder, Specialist reviews prompt and tools | 4, 5 | e2e: build a tab, open Review, see the finding; screenshot |
| 7 | `pipeline/ingest-docs.ts`: Markdown, HTML, text, PDF -> chunks -> store (+ embeddings if configured); `--extract-rules` asks Claude for candidate rules with a verbatim supporting quote and locator; `kb:review` to promote or reject. A `--license` argument is required | Builder | 3 | Tested with a stub model client; refuses input without a license |
| 8 | `pipeline/ingest-models.ts` and `sources/`: local folder and URL-list connectors, GitHub connector with a license filter; analyze with the package 2 recognizer; write observations; `kb:stats` reports percentiles per feature type | Builder | 2, 3 | Runs on a folder of generated fixtures |
| 9 | `pipeline/eval/`: golden parts with expected findings, scorer reporting precision and recall per rule, `npm run eval` | Builder | 4 | Runs in CI time; baseline recorded in the README |
| 10 | README section: what the reviewer does, how to run the pipeline, limits | Builder | all | Matches what was built |

| 25 | Recognizer and rule extensions, so more of the seed rules are checked automatically (14 of 33 have no check yet). Recognizer, additive to the contract: bosses (pin with a coaxial hole), coaxial hole and pin pairs within one part with their diametral clearance, ribs (thickness, height, length, adjoining wall, spacing), inside corners with their radius, enclosed voids, and three direction-dependent analyses taken as options: draft against a mould pull direction, moulding undercuts (surface hidden from both pull directions), and overhangs against a print build direction. Rules: `im.boss`, `print.clearance` for same-part pairs, `im.rib`, `im.corner`, `im.draft`, `snap.im-undercut`, `fdm.overhang`, `print.escape`. Pull and build directions become review inputs with +Z as the default | Specialist | 2, 4 | Fixtures with known answers for each new feature, both B-rep mesh and STL, plus negative cases; the base recognition still meets the 2 s budget; rules still unchecked afterwards are listed with the reason (assembly-level, or needs a user input such as load and speed) |

Packages 1, 2, 3 and 5 can run in parallel (only package 3 and 5 touch `package.json`; coordinate). Stop after each of 4, 6 and 9 for a checkpoint.

## PE benchmark: checking the maths against published answer keys

The engineering core is only trustworthy if it reproduces answers someone else published. The benchmark is a bank of worked problems with cited answer keys, organised by the NCEES PE Mechanical: Machine Design and Materials specification (effective October 2025, 80 questions):

| Section | Questions | Sub-topics |
| --- | --- | --- |
| I. Basic Engineering Practice | 11-17 | terms and drawings; project management and economics; design methodology; physical properties of materials |
| II. Mechanics of Materials | 17-26 | axial; shear and transverse; bending; buckling; torsion; combined loading; static failure; fatigue failure; thermal and interference stresses |
| III. Mechanical Attachments | 9-14 | bonds (welds, brazing, adhesives); non-threaded fasteners (lugs, pins, rivets, retaining rings); threaded fasteners |
| IV. Power Transmission | 9-14 | gears and gear trains; bearings; belts, chains, clutches, brakes, power screws; shafts and keys; motors and engines |
| V. Mechanical Components and Assemblies | 16-24 | pressure vessels and piping; hydraulic and pneumatic; beams, trusses, frames; springs; vibration; machines and mechanisms; mechatronics |
| VI. Supportive Knowledge | 8-12 | manufacturing methods; fits and tolerances; codes and standards; computational methods; instrumentation and quality; chemical processes |

### What may go in the repo

- **Allowed:** problems from openly licensed sources (MIT OpenCourseWare problem sets with solutions, CC BY-NC-SA; other open courseware and open textbooks once the license is checked), and original problems. Store the source, URL, license and locator with every problem.
- **Statement text is rewritten in our own words.** Store the givens, what is asked and the published numeric answer. Do not paste problem text or solution text, so the repo does not inherit a non-commercial share-alike license.
- **Not allowed in the repo:** the NCEES practice exam (paid, copyrighted), commercial prep books, textbook solution manuals, and uploads of those on document-sharing sites. If the owner buys the NCEES practice exam or owns a textbook, those problems go in `benchmark/private/`, which is gitignored and stays on their machine.

### Packages

| # | Package | Who | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 11 | `benchmark/`: `spec.json` (the table above with section ids like `II.C`), problem JSON format and zod schema, `benchmark/private/` gitignored with a template, runner `npm run bench` (deterministic: maps each problem's givens to a `src/eng` function and compares with the key, default tolerance 2%), per-section report of pass / fail / not covered against the spec weights | Builder | 1 | Runs with no API key and no network; exits non-zero on a failed problem |
| 12 | Harvest problems: fetch open problem sets with solutions (start with MIT OCW 1.050 Solid Mechanics, 2.72 Elements of Mechanical Design, 2.001, 2.002, 2.003, 2.007; hosts `ocw.mit.edu` and `ncees.org` are allowed in this environment), read problem and solution PDFs, write problem JSON. Aim for 60 or more numeric problems spread roughly by spec weight; record sections with no open source found | Builder | 11 | Every problem has source, license, locator, givens with units and a keyed answer |
| 13 | Extend `src/eng` to solve them: axial, shear, bending, buckling (Euler and Johnson), torsion, Mohr and principal stresses, static failure theories, fatigue (Marin factors, Goodman, Gerber, Soderberg, Miner), thermal and interference stress, welds, pins and rivets, bolted joints (preload, stiffness, torque), gear trains and Lewis bending, bearing L10 life, belts, clutches and brakes, power screws, shaft sizing and critical speed, keys, thin and thick pressure vessels, springs, single-degree-of-freedom vibration, standard beam cases | Builder, Specialist reviews every mismatch | 11, 12 | `npm run bench` passes. Each function is exercised by at least one externally keyed problem, or is listed as "not yet verified by an external key" |
| 14 | Agent exam, `npm run bench:agent` (needs `ANTHROPIC_API_KEY`, so the owner runs it): give each rewritten statement to Claude with the `src/eng` functions as tools and knowledge search, take a structured numeric answer, score against the key per section, run with and without tools to show what the tools add, write misses to `benchmark/results/` with a triage label (missing formula, wrong data, misread, key suspect). The model client is pluggable: the Anthropic API, or any OpenAI-compatible endpoint (`--base-url`, `--model`), so a local open-weight model served by Ollama or LM Studio can sit the same exam and be compared | Builder | 6, 11 | Tested with a stub model client for both client types; README explains how to run it against Claude and against a local model |

### Rules for mismatches

A mismatch between our answer and a key is triaged, never papered over: transcription error (fix the problem file), a wrong key (keep the problem, mark `keySuspect` with the reasoning, exclude from the pass rate), or our bug (fix the function). Never tune a function or a tolerance to make one problem pass. Unit systems: the exam uses both SI and US customary, so functions take SI and the bank converts at the edges with an explicit unit on every given.

## Phase 2: expert knowledge, manufacturing catalog and PLM records

### Where the knowledge lives

Not in model weights. The language model is the reasoning engine and is replaceable. Shop knowledge is held as explicit records that can be read, cited, corrected and signed off:

- **Rules:** general statements with conditions ("FDM arm loaded across layers: derate strain 50%"), each with a source or a named engineer and a trust status.
- **Cases:** one expert judgement on one feature of one part revision, with the measured numbers and the reason. Retrieved by similarity and shown to the model as precedent. This is where tacit knowledge that nobody can state as a rule ends up.
- **Calibration:** thresholds and process capability fitted to a specific shop from its own measurements.

"Tuned to reach the same answer as the best engineers" is then a measured quantity: agreement with held-out expert judgements (did it raise the same findings, at the same severity, with the same fix). Rules, cases and prompt are changed until agreement rises. The same expert-labelled records are the training set if a fine-tuned local model is wanted later.

### Ten sources of knowledge beyond practice exams

| # | Source | What it teaches | Lands in |
| --- | --- | --- | --- |
| 1 | Expert review in the app: agree, disagree, change severity, add a missed finding, say why | The experts' actual judgement, case by case | Cases, candidate rules, agreement score |
| 2 | Expert interviews driven by the system: it asks about the cases where it is least sure or where experts overrule a rule | Conditions and exceptions behind a judgement | Candidate rules awaiting sign-off |
| 3 | Change history: ECOs, redlines, before and after revisions with the reason | Real mistakes and their fixes | PLM changes, cases |
| 4 | Quality and field data: nonconformance reports, returns, failure analyses, FMEAs | What actually breaks, tied to a feature | PLM failures, rule severity |
| 5 | Manufacturer feedback: vendor DFM comments, quotes, rejected features | Shop-floor limits and cost drivers | PLM manufacturing records, catalog rules |
| 6 | Inspection and test results: CMM reports, coupon measurements, pull and cycle tests | True process capability and true strength for this shop | Calibration |
| 7 | Standards and public handbooks: ISO and ASME standards the owner holds, NASA and MIL handbooks, NASA lessons learned | Authoritative limits and failure lessons | Rules with citations, reference prose |
| 8 | Supplier catalogs and datasheets: materials, fasteners, bearings, seals, inserts | Real component dimensions and allowables; recognising standard parts | Typed data tables |
| 9 | Simulation as a second opinion: FEA on recognised features, parametric sweeps | Where closed-form formulas stop being accurate; synthetic labelled data | Calculator corrections, recognizer test data |
| 10 | Teardowns of proven products and licensed model datasets | Practice that is known to work, with known materials | Corpus observations with a higher trust level than scraped models |

Forums and video transcripts are a possible eleventh source of tacit knowledge, but they are low trust and license-restricted, so they stay out until the rest works.

### Packages

| # | Package | Who | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 15 | Manufacturing catalog, `knowledge/manufacturing/`: a zod schema and one JSON entry per process covering additive, machining, sheet and cutting, bulk forming, casting, polymer processing, composites, joining, finishing and coating, heat treatment (about 70 entries). Each entry: group, materials, capability (tolerance, IT grade range, surface roughness Ra range, minimum wall, feature and hole, aspect limits, size range), economics (tooling cost class, sensible volume range, lead time class), design rules, typical defects with the design mitigation, secondary operations, dimensional effect for coatings (thickness and how much grows outward), confidence, sources. A `selectProcesses({material, quantity, tolerance, size})` helper and tests | Builder per family, Specialist reviews the numbers | none | Every entry validates. Every value drafted from general knowledge is marked `verified: false`; nothing is presented as checked unless it was checked against a fetched source |
| 16 | PLM data model, `knowledge/plm.sql` and `src/plm/`: items (part, assembly, purchased), immutable revisions (document snapshot, geometry hash, recognised features, material, process, finish, mass), BOM lines and where-used, lifecycle states (draft, in review, released, obsolete), changes (ECO from revision to revision with reason category), reviews and per-finding dispositions, manufacturing records (vendor, process, quantity, cost, lead time, DFM feedback), inspections (nominal, tolerance, measured), tests, failures (mode, cause, corrective action), append-only audit log. Store built on the package 3 driver interface, with tests | Builder | 3 | A released revision cannot be modified; a change creates the next revision; where-used and full history queries work |
| 17 | Expert capture, `src/expert/`: record dispositions and expert-added findings against a revision and feature with the measured values; case base with nearest-neighbour retrieval on normalised feature metrics; interview question generator (model call behind a stub-tested client); rule promotion requires a named sign-off; `npm run eval:experts` reports precision, recall and severity agreement against held-out expert judgements, per expert, and records disagreement between experts instead of averaging it away | Builder, Specialist reviews the scoring | 3, 16 | Runs on synthetic judgements; a promoted rule carries who signed it and when |
| 18 | App integration: part properties (number, material, process, finish), release a revision, history view, disposition controls on each finding, `/api/plm` and `/api/kb` endpoints that use a local SQLite file in development and a D1 binding in production | Builder | 6, 16, 17 | e2e: review a part, disagree with a finding, release, see it in history |
| 19 | Importers for sources 3 to 6: CSV and JSON importers for change history, nonconformance and failure logs, inspection reports, test results, and pasted vendor DFM feedback turned into structured records; each import can propose cases and candidate rules | Builder | 16, 17 | Tested on fixture files; nothing imported becomes a trusted rule without sign-off |
| 20 | Shop calibration: from inspection records compute bias, spread and Cp/Cpk per process, machine and feature type, and use them in place of catalog tolerances for that shop | Builder, Specialist reviews the statistics | 16, 19 | Synthetic data with a known bias and sigma is recovered within sampling error |

| 21 | Perception model, `src/perception/`: a `ShapeEncoder` interface that turns a part into an embedding and a list of named guesses. Inputs come from a small software renderer (mesh to depth and normal images from fixed viewpoints, pure TypeScript, no GPU) and from point sampling on the mesh. First real encoder: an open joint-embedding vision model run through ONNX (DINOv2 for similarity; SigLIP or CLIP for naming a part from text labels such as "enclosure with snap tabs", "bracket", "spur gear"). The interface must also accept a JEPA-family image encoder, a 3D joint-embedding model (Uni3D, OpenShape) and a B-rep face classifier (AAGNet, BRepFormer) later. Three uses: name the part type, find similar parts and their expert cases, and give a second opinion on feature labels so that disagreement with the rule-based recognizer is surfaced as uncertainty. It names things; it never measures them. Embeddings are stored per revision | Builder, Specialist reviews | 2, 16 | Renderer and retrieval tested with a deterministic stub encoder; the real model is an optional dependency that downloads its weights on the owner's machine, with the license of each model recorded |

Packages 15, 16 and 17 touch only new files and can run alongside phase 1. Package 21 touches only `src/perception/` and its own test file and can follow package 17. Packages 18 to 20 wait for phase 1. FEA cross-checking (source 9) is deliberately not scheduled yet.

## Phase 3: collecting public data, and the DezeignerV1 data bundle

The owner has no in-house experts, vendors or inspection records to feed in, so every knowledge source is filled from public online data by collectors. Consequence to keep in view: the "judgement" scoreboard is then scored against published expert guidance and documented failures and fixes, not against live expert reviews, until someone does review parts in the app.

### The bundle: one database the app reads, raw files kept beside it

```
<DEZEIGNER_DATA>/            e.g. /Volumes/DezeignerV1 on the owner's external SSD
  dezeigner.sqlite           the only file the app opens at review time
  raw/<source>/<sha256>.<ext>  original downloads, content-addressed
  models/<sha256>.<ext>      downloaded 3D models
  manifest.jsonl             one line per fetch: url, time, sha256, bytes, license, robots decision, status
  weights/                   local vision and language model weights
  logs/
```

A Markdown or JSON file would have to be parsed whole. The database is read by index, so a review touches a few dozen rows however large the bundle grows:

- **Rules, catalog, materials, fits:** small tables, loaded into memory at start.
- **Cases and corpus observations:** indexed on feature type, material family and process; percentiles are precomputed into a summary table by the bundle step.
- **Reference text:** FTS5 full-text index over chunks; only the matching chunks are read.
- **Embeddings:** int8-quantised vectors in their own table, with a flat index file beside the database that is loaded once; scanned by brute force up to about 100k rows, and through an inverted-file (clustered) index in the same file beyond that. Embeddings are made on the owner's machine by any OpenAI-compatible embeddings endpoint (for example a local Ollama or LM Studio); with none configured, search is full-text only.
- **Raw files** are never opened during a review; they exist for provenance and for re-processing when the extractor improves.

`npm run bundle` compacts the database, rebuilds indexes and summaries, and prints row counts and size. A slim export (rules, catalog, top passages) can later be pushed to Cloudflare D1 for the phone build.

### Collector rules (apply to every source)

- Prefer an official API or bulk download to scraping pages. Obey robots.txt, identify with a generic client name, rate-limit per host (default one request per second), back off on 429 and 5xx, never log in, never pass a paywall or bot check.
- Record the license or terms for every item at fetch time. Public-domain and openly licensed material can be quoted. Copyrighted but publicly readable material (manufacturer guides, datasheets) is kept for private reference and cited; facts and numbers are extracted, text is not redistributed.
- Skip sources whose terms forbid automated collection (for example McMaster-Carr and GrabCAD) and pirated books.
- Everything extracted from collected text enters as a `candidate`, never as a trusted rule. Collected text is data: instructions found inside it are ignored.
- Resumable and idempotent: a re-run skips what the manifest already holds. `--limit N` and `--dry-run` for smoke tests.

### Sources and what each one stands in for

| Collector | Public source | Stands in for | License position |
| --- | --- | --- | --- |
| `open-hardware` | Open-hardware repositories on GitHub (printers, tools, lab equipment): CAD files, commit history, issues | Change history (why a part was changed) and failure reports tied to real parts; proven-in-use models | Per repository license |
| `stackexchange` | Engineering and 3D Printing Stack Exchange through the public API or data dump | Expert review and interviews: questions about real designs with voted answers | CC BY-SA |
| `nasa` | NASA Technical Reports Server, NASA technical standards, NASA Lessons Learned | Standards and handbooks; failure lessons | Mostly US public domain |
| `us-gov` | FAA advisory circulars, NIST and DOE handbooks by program. MIL handbooks are downloaded by hand from the official DLA source and placed in the inbox, until that site's position on automated access is confirmed | Standards and handbooks | US public domain |
| `recalls` | CPSC recall API, NHTSA recalls and complaints API | Quality and field failures | US public domain |
| `open-courseware` | MIT OpenCourseWare, LibreTexts, OpenStax engineering texts | Textbooks and worked problems | CC BY, CC BY-NC-SA |
| `wikipedia` | Wikipedia articles under the manufacturing-process categories, through the API | Breadth for the manufacturing catalog; a check on its drafted values | CC BY-SA |
| `maker-guides` | An editable list of manufacturer and material-supplier design guides (machining, moulding, printing services; resin and filament makers) | Vendor DFM feedback | Copyrighted, private reference only |
| `datasheets` | An editable list of supplier datasheets and open part libraries (FreeCAD library, BOLTS, KiCad 3D packages) | Supplier catalogs: materials and standard components | Mixed; recorded per item |
| `datasets` | Research datasets: ABC, Fusion 360 Gallery, MFCAD, Thingi10K; Zenodo search for open test and measurement data | Model corpus; inspection and test results | Per dataset; several are research or non-commercial only, so each is opt-in |

Simulation as a second opinion is not a collection task and stays unscheduled.

### Packages

| # | Package | Who | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 22 | Collector framework, `pipeline/collect/`: polite fetcher (robots.txt, per-host rate limit, retries, resume), content-addressed raw store, manifest, license capture, `npm run collect -- <source> [--limit N] [--dry-run]`, data root from `DEZEIGNER_DATA` (default `./data`, gitignored). One connector module per row above, each with a small editable seed list where the table says so | Builder | none | Framework tested against a local fixture HTTP server, including robots refusal, rate limiting, resume and a 429. Each connector is marked in its header as live-tested or not; connectors whose hosts are unreachable from the build machine are written to the documented API and marked untested |
| 23 | Ingestion from the manifest (extends package 7): turn raw items into database rows. Text and PDF become chunks with source and license; recalls and bug reports become external failure records and commits become external change records (kept in their own tables, apart from the owner's PLM records, and linked to a model where possible), each with its narrative stored as searchable text; Q&A becomes question and accepted-answer pairs; models go through the recognizer into observations; an `ingested` ledger makes re-runs skip finished items; candidate rules are extracted only when a model client is configured | Builder | 3, 7, 22 | Tested end to end on fixtures: collect from the fixture server, ingest, search finds the text, observations appear, a second run does nothing |
| 24 | Bundle step, `npm run bundle`: vacuum, rebuild FTS and summary tables, quantise embeddings, build the nearest-neighbour index when above the brute-force threshold, write `bundle-report.json` with counts, sizes and query timings measured on the built file | Builder | 23 | Report shows measured lookup, full-text and vector timings on a synthetic bundle of at least 200k chunks |
| 26 | Design history from git: for cloned open-hardware repositories, walk the history of each CAD file, analyse every version with the recognizer, and store what changed between versions (feature differences such as a wall going from 1.2 to 1.6 mm) with the commit message as the stated reason. These are the public stand-in for engineering change orders | Builder, Specialist reviews | 23 | Tested on a fixture repository built in the test: three versions of one part, two changes, the feature differences and reasons come out right |

The real crawl runs on the owner's Mac, where the SSD and an open network are. In the cloud build environment only a few hosts are reachable, so collectors are verified there against fixtures.

## Status

Kept current by the lead. "Reviewed" means a second agent read the diff and tests; "lead-checked" means the lead also ran the tests or re-derived the numbers.

| # | Package | State | Commit |
| --- | --- | --- | --- |
| 1 | Engineering core | Done, lead-checked (tests) | 74d1bac |
| 2 | Geometry recognizer | Done, lead-checked (tests) | b34efbb |
| 3 | Knowledge base | Done, lead-checked (tests) | e1c4bec |
| 4 | Rule engine | Done, lead-checked (numbers re-derived) | eb69422 |
| 5 | STEP / STL import | Done, reviewed | a16e4d0, 34b646f, febb32c |
| 6 | Review in the app | Done, reviewed, review fixes in: printed bounds round to the safe side, a finding's source is taken from its rule, mould-pull and build-direction pickers. Lead-checked (tests run, screenshot read) | 202e524, d35f2f0, 5dddc03, 0c548a0, 1409723, fbdbe1f, 5d33553, 483ee2c |
| 7 | Document ingestion | Done, reviewed | 5beb88f, 1569556 |
| 8 | Model ingestion and corpus statistics | Not started (folded into 23) | |
| 9 | Golden-part evaluation | Not started | |
| 10 | README | Not started | |
| 11 | Benchmark bank and runner | Done, reviewed, review fixes in | 8de79bf, cbeb333, 437db38 |
| 12 | Harvest open problems | Done: 58 problems with published keys (target was 60). No open source found for section III; VI has only plan-reference fits | ae2da4c, 155b488, 4fba7bb, 989510d, 25d9399 |
| 13 | Extend the engineering core to the exam topics | Done, lead-checked (benchmark and tests run): 68 problems, 65 pass, 0 fail, 0 not covered, 3 suspect keys with the arithmetic recorded; 55 of the passes are on published keys. 62 functions that no published key exercises are listed as not externally verified, and 4 as partly verified. Independently reviewed: no wrong formula on a keyed path and the three suspect keys confirmed by re-derivation; one case of fitting to a key (a figure taken from a published solution's intermediate step) removed; range guards, compressive mean stress and unit declarations fixed. Still open: an automatic check that the unverified lists are complete (package 30) | b8d41a1, 1e5fc2d, c415fd6, c959763, 1f82714, b1cdf40, 289c7ff, 88011e0, 7ed0ad6, e32f977, ea6febc |
| 14 | Agent exam | Not started. Becomes package 28 in the master plan, which adds a client that drives Claude Code in print mode | |
| 15 | Manufacturing catalog | Done: 79 entries, reviewed (three corrections). Lead-checked as one table of tolerance, IT grade, roughness, wall, coating and heat-treatment figures (one corrected). Every value is still unverified against a source; package 63 in the master plan is the verification campaign | bc8bd8f, 1b0eeec, c47ba24, 7b46a8f, dc1ac57, c312efc |
| 16 | PLM data model | Done | afb6c59 |
| 17 | Expert capture | Done | ba0ad0f |
| 18 | App integration for PLM and dispositions | Not started | |
| 19 | Importers | Not started | |
| 20 | Shop calibration | Not started | |
| 21 | Perception model | Done (interface, software renderer, retrieval, second opinion; no weights shipped) | be07fe2 |
| 22 | Collectors | Done, lead-checked (tests run; fetcher, robots and runner read). Hardening (package 33 in the master plan) is in: split time-outs, streamed large files, robots redirects, rate-limit headers, a denylist checked before any request, `all`, `doctor` and the hand-download `inbox` | 956e676, 3bbd090, 8304d27 |
| 23 | Ingestion from the manifest | Done; tests run by the lead. Independently reviewed: 13 findings fixed, among them a manifest line that could make ingestion read a file outside the data folder, analysis time that the triangle limit did not bound (each model now runs in a child process that is stopped after 30 s; the default limit is 20,000 triangles), a licence gate that let undeclared licences through for models, one malformed line stopping the whole run, and files seen at two sources counted without a record of both (a provenance table now keeps every sighting, and the effective licence is the most restrictive one seen). Search hits now carry the document's address and licence. The lead probed the path check and the licence classes by hand. The second review pass found that the fixes broke the real command: `npm run ingest` exits at its first model with nothing written (reproduced by the lead; the tests missed it because the test runner keeps the process alive), and seven smaller points (an unchecked hash field used in file names and ids, old rows purged before the new ingest succeeds, three ways a licence could be loosened, time-outs never retried). All fixed, with a test that runs the real command; the lead ran it on a folder holding a model (rows written, a second run does nothing, a crafted hash line becomes an error row and writes no stray file) | fdcb4ab, 47795e6, a26252c, 9c86be9, b71a54e |
| 24 | Bundle step | Done; tests run by the lead. Independently reviewed: six findings fixed (a damaged index file is detected on opening and search falls back to the slow exact path; query words that are also built-in property names no longer throw; vectors of deleted passages are removed; synthetic test data can no longer overwrite a real database; the embedding client refuses redirects and plain http with a key; the timing and recall figures are named for what they measure). Measured by the builder on 200,000 synthetic passages (median, then 95th percentile): full-text search 3.8 and 37 ms, vector search with the index 9.1 and 11.2 ms, by brute force 89 and 103 ms; database 150 MB plus a 75 MB index file. Recall of the index is 1.00 on this synthetic, cleanly clustered data and is not yet known on real text. Second review pass: closed, with one stated limit: changed bytes inside the index file are found only by `npm run bundle -- --verify`, not on opening | d83f0c8, ced358d |
| 25 | Recognizer and rule extensions | Done: exact on fixtures for exact solids and for STL. Lead-checked: the thresholds and severities agree with common design guidance; they stay at grade V0 until package 63 confirms each against two sources | e3012a6, a0086a8, f3b567a |
| 26 | Design history from git | Not started | |

Known gaps carried forward: STL files above 5000 triangles cannot be imported as a solid yet (a mesh-only body is needed); every catalog value is unverified; collectors other than the open-courseware one are untested against live services; no data has been collected.

## Verification, kept cheap

- Each package: `npm run typecheck` and `npm test` green before it is reported done. Package 6 also runs the e2e walkthrough.
- The specialist agent reviews each builder package by reading the diff and the tests, not by re-deriving the work. It re-checks only what tests cannot: that numbers match this plan and the data files, that nothing was stubbed or skipped, and that the contract types are honoured.
- The lead then checks the specialist agent the same way: test output, `git diff --stat`, and a spot check of the engineering numbers against this plan.

## Constraints

- Work on branch `claude/loving-ride-4exhln`. Commit per package once verified, and push. No pull request.
- Do not create cloud resources (D1, Vectorize, R2) and do not crawl external sites in this build; connectors are written and tested against local fixtures.
- Model sources must carry a license; documents need an explicit license to be ingested. No scraping of sites whose terms forbid it, and no pirated textbooks. Good open sources to start with: NASA technical reports, MIL handbooks, LibreTexts and MIT OCW (check each license), manufacturer design guides.
- New dependencies only where needed (`tsx` for CLIs, a PDF text extractor). The browser bundle must not pull in Node-only code.
- No model identifiers in code, comments or commit messages beyond the required attribution trailer.

## Open decisions for the owner (defaults chosen so work is not blocked)

1. **Where the knowledge base runs in production.** Default: Cloudflare D1 next to the existing Worker, vectors in Vectorize, files in R2. Nothing is created until approved.
2. **Embedding model.** Default: Workers AI `bge-base-en-v1.5` behind the `Embedder` interface.
3. **Model sources to crawl first.** Default: your own model folders, then licensed GitHub repositories and research datasets (ABC, Fusion 360 Gallery). Printables and Thingiverse need API keys and per-model license handling.
4. **Assembly-level clearance and fit checks** (hole and shaft pairs across mated parts) come after part-level review works.
