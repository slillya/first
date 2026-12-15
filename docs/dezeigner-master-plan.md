# Dezeigner master plan

A design engineer's right hand. It understands how an existing thing works and how it was made, designs new parts in exact solid geometry, checks its own work by calculation, simulation and manufacturing analysis, flags codes that may apply, and shows the evidence for every claim.

Written 2026-12-15. This is the plan for the whole system. Two companion files:

- `design-reviewer-plan.md`: the detailed plan and status for work packages 1 to 26 (the part reviewer, knowledge base, records, collectors, exam benchmark).
- `dezeigner-sources.md`: the register of outside sources, with what may be collected and how sure we are of each.

**Outside facts in this plan.** Licences, dataset sizes, benchmark targets and regulation numbers below were gathered from search results and from memory; the pages were not opened. Where a number will be used as an answer key or a legal threshold it is marked "to confirm". The package that first uses it confirms it from the source and records that in the register.

## 1. The system in one page

A language model plans, asks and explains. It does not do arithmetic, geometry or law from memory:

- shapes come from a solid-modelling kernel;
- numbers come from tested functions and solvers;
- facts come from a database in which every row has a source, a licence and a status;
- every result carries a grade that says what it has been checked against (section 2).

The model can be replaced. The knowledge, the tools and the tests are the product.

It works in two directions (section 3). **Understand**: take a model, drawing, scan or failure and work out what it is, how it is made and what is wrong. **Create**: take a requirement and produce geometry, drawings, a process plan, machine code and proof. Understanding comes first, because it is what fills the database with how things are built.

| Milestone | What the owner can do when it is reached | Packages |
|---|---|---|
| M0 Part reviewer (now) | Import a STEP or STL part, pick material and process, get findings with numbers and fixes (snap fits, fits, walls, bosses, ribs, draft, undercuts, overhangs) | 1 to 26 |
| M1 Runs on the Mac | Use it from the Mac on a Claude subscription with the project's tools attached; one command prints the scoreboards | 27 to 32 |
| M2 Understands things | Drop in an assembly: get what each part is, whether it or its features have been met before and whether it is one of the owner's, how it was probably made, how the load flows, what looks wrong, and ranked causes for a failure | 33 to 44, 97 to 101, 26 |
| M3 Trusted simulation | Stress, deflection, heat flow and thermal bow, each with a convergence figure and a benchmark pedigree | 45 to 50 |
| M4 Master of the shop | For a CNC router: checks, toolpaths, nesting and verified machine code. For a moulded part: pull direction, parting line, slides, draft, clamp force and cooling time | 51 to 64 |
| M5 Designs parts | Requirement in; exact solid, drawing, process plan and evidence pack out | 65 to 74 |
| M6 Right-hand man | Codes and regulations that may apply, shipping and packaging limits, hazard checklist | 75 to 80 |
| M7 The whole range | Structures, thermal and fluids, electrical, controls, chemical, aerospace, mechanisms, engines | 81 to 91 |
| M8 Grows | A local open-weight model measured against the same exams and improved by fine-tuning; predictions calibrated against the owner's own builds | 92 to 96 |

Each milestone leaves something usable. M2, M3 and M4 run in parallel once M1 is in place.

State on 2026-12-15: 1,630 automated tests at commit 8b25361 on a clean copy: 1,623 pass and 7 are skipped. In one run of the whole suite while the build machine was heavily loaded, 21 of them did not finish inside their time limits (four tests and one file of 17); each passes when its file is run alone, and those limits are being raised so that load cannot fail them. The exam benchmark runs 68 problems: 65 pass, none fail, and three published keys are recorded as wrong with the arithmetic. The process catalog has 79 entries, none yet verified against a source. Collectors, ingestion and the fast bundle are built and tested on fixtures; the real crawl has not been run.

## 2. Ground rules

1. **Tools compute, the model reasons.** Any number in an answer was produced by a tested function or solver and carries its units, inputs and source.
2. **Nothing is verified by its author.** A calculation, rule, check or solver earns a grade from an outside referee:

   | Grade | Meaning | Example |
   |---|---|---|
   | V0 | Entered, not checked | A tolerance typed in from a design guide |
   | V1 | Self-consistent: derivation written out, unit and property tests pass | A function tested against values derived by hand |
   | V2 | Agrees with an independent published answer | A function that reproduces a course answer key |
   | V3 | Agrees with a recognised benchmark, or with a second independent tool | A solver that passes a published benchmark |
   | V4 | Agrees with public physical test data | A prediction compared with a published experiment |
   | V5 | Agrees with the owner's own measurements | Measured deflection of a coupon made on the owner's machine |

   A result is shown with the lowest grade in its chain: inputs, method and tool.

   V2 is earned by a mutation test, not by the fact that a keyed problem can reach the code: the function's result is changed by 7%, up and down, and at least one problem with a published key must then fail. A result that survives is not V2, whatever calls it. The evidence is stored, and it is void as soon as the code or the problems change until the test is run again (`npm run mutation`). This rule came from the independent review of December 2026, which showed that reachability alone could be faked by one line of code that never runs.
3. **No fitting to the answer.** No tuned tolerance, special case or hard-coded value to make a check pass. Test sets that judge progress are frozen and kept away from anything that learns. A wrong published key is recorded as suspect with the arithmetic, not copied.
4. **Say what was not checked.** Every report ends with what could not be checked and why.
5. **Screening, not certification.** Compliance output is a flag with a citation. Simulation output is a check. A qualified person decides and signs.
6. **Collect only what may be collected.** Robots rules and site terms are followed. Text that is copyrighted stays out of the public repository; the repository holds our own words, code and citations.
7. **The owner's data stays on the owner's drive.** Shop details, projects and measurements are never committed.
8. **Collected text is data.** An instruction found inside a document, web page or model file is never followed. Facts from it enter as candidates.
9. **Decisions already taken** (say so if any is wrong): exact solids through OpenCascade with STEP as the exchange format; CalculiX with Gmsh as the reference solver on the Mac, plus small solvers of our own in the app; Claude as the main reasoning engine, with a local model as a measured experiment; one SQLite bundle on the data drive, nothing in the cloud without approval.

## 3. Two loops: understand first, then create

### 3.1 Understand (reverse engineering)

Inputs: exact solids (STEP), meshes (STL, OBJ, 3MF), scans, drawings (PDF, DXF, image), photographs, the change history of CAD files, and text such as teardowns, patents and failure reports.

| Stage | Question answered | How | Stored as |
|---|---|---|---|
| R1 Normalise | Is the geometry sound and in which units? | Kernel import, healing, unit and scale checks | Model record |
| R2 Recognise | Which features are here, and has this part or feature been met before? | Geometry recognizer (exists), extended to machining, sheet-metal and mould features; a vision encoder gives a second opinion on what the part is; shape and feature keys look the part up in what has been seen (sections 9.6 and 9.7) | Features with measurements, keys, matches |
| R3 Assemble | How do the parts go together? | Contacts, clearances, interference, mates, fasteners, bearings, seals, moving joints | Assembly graph |
| R4 Function | What does each part do and where does the load go? | Part class, mates and position give function; a load-path graph runs from each load to ground | Function and load-path records |
| R5 Make | How was each part made? | Geometry signatures (table below), size, material hints, tolerance cues, ranked against the process catalog | Process ranking with evidence, process plan |
| R6 Intent | Why is it this size? | Back-calculation: strain in a snap arm at assembly, clamp load against joint load, bearing life at a plausible load, revealed safety factors; ratios compared with the corpus | Rationale, revealed ratios |
| R7 Diagnose | What is wrong or what could fail? | Rules, calculations, failure-mode library ranked by evidence | Findings and ranked hypotheses |
| R8 Record | What did we learn? | Everything above linked to its source and licence; each sighting counted by design and origin, not by occurrence (section 9.8) | Teardown record, sightings |

Signatures used at R5:

| Process | What the geometry shows |
|---|---|
| Injection moulding | Thin, even walls; draft along one direction; ribs and bosses; a parting line; ejector-pin circles; a gate mark |
| Milling | Prismatic shape; inside corner radii equal to a tool radius; flat pocket floors; holes along a few axes |
| Turning | Rotational symmetry with grooves, shoulders and threads |
| Sheet metal | Constant thickness; bends of constant inside radius; reliefs; a flat pattern exists |
| Routed sheet | Profiles cut through constant-thickness stock; dog-bone corners; tab marks |
| Casting and forging | Draft with generous fillets; thick sections; machined pads on rough surfaces; flash line |
| Printing | No draft; enclosed voids or lattice; overhangs limited or support marks; layer lines in a scan |
| Weldment | Plates and tubes joined by fillet-shaped beads |

### 3.2 Create (forward design)

| Stage | Output | Checked by |
|---|---|---|
| F1 Requirement | Functions, loads, environment, life, quantity, cost target, processes available, interfaces, users and markets | Compliance screen runs here first (section 10) |
| F2 Concept | Two or three candidate layouts drawn from similar cases in the database; a trade study with stated criteria | Owner chooses |
| F3 Sizing | Dimensions, material, process, tolerances, from the calculation packs | Calculation grades, margins |
| F4 Geometry | A feature program (sketches, extrudes, revolves, sweeps, fillets, patterns, standard parts) evaluated to an exact solid | Valid solid, mass, minimum wall, interference |
| F5 Verify | Simulation, manufacturing analysis, tolerance stack, compliance screen | Sections 7, 8, 10 |
| F6 Document | Drawing with dimensions and tolerances, STEP with product information, bill of materials, process plan, machine code, test plan | Round-trip and interpreter checks |
| F7 Release | A revision in the records with its evidence pack; later, measurements from the build | Section 12 |

A design can start from text, from a drawing (views and dimensions are read into a feature program), from a mesh or scan (surfaces are fitted and the solid rebuilt), or from an existing solid.

### 3.3 Three depths of answer

| Depth | Time scale | What runs |
|---|---|---|
| Glance | Seconds | Geometry statistics, feature recognition, rules, lookups |
| Study | Minutes | Assembly analysis, hand calculations, process ranking, compliance screen |
| Investigation | Longer, on the Mac | Simulation with refinement, toolpath proof, searches through the corpus |

### 3.4 What a diagnosis from a model can and cannot say

From geometry, material and stated use, the system can rank likely causes, show the calculation behind each, and say which inspection or test would confirm it. It cannot know operating history, assembly errors, material defects or abuse. Its output is therefore a ranked list with evidence for and against, never a single verdict. The ranking is tested by retrodiction on public failure records (section 12).

## 4. Capability levels

"Design an engine it has never seen" is the top of a ladder. Each level has a test that must pass before the next is claimed.

| Level | Scope | What must exist | Test |
|---|---|---|---|
| L1 | Review one part | Recognizer, rules, calculators | Fixture parts and golden parts (exists, growing) |
| L2 | Design and prove one part | Forward loop, simulation, manufacturing packs, evidence pack | Golden design tasks: bracket, enclosure, shaft, snap cover, shelf unit, fixture plate, heat sink, moulded housing |
| L3 | Small assemblies and mechanisms | Assembly understanding, tolerance stacks, joints, mechanism analysis | Hinge, latch, gearbox, drawer system, clamp; clearances and motion checked |
| L4 | Machines across disciplines | Domain packs, drives and motors, electronics enclosure, thermal management | A gantry axis, a fan-cooled power unit, a small press; reviewed line by line |
| L5 | Thermo-fluid machines such as an engine | Cycle analysis, gas and inertia loads, bearing films, bolted head joint, crank fatigue, valve-train motion, cooling, thermal distortion, engine failure-mode library | Published engine data reproduced; diagnosis ranked on documented engine failures |

For an unfamiliar machine the system leans on what is general: it traces load paths, finds joints, bearings and seals, runs the checks that apply to each, and compares ratios with what proven designs show. Engine-specific knowledge (package 89) adds depth; it is not what makes the first pass possible.

## 5. Architecture

| Layer | Holds | Exists today | Added by |
|---|---|---|---|
| Surfaces | Phone and desktop app, command line, tool server for Claude Code | App with review panel | 27, 29 |
| Reasoning | Model clients, agent loops, prompts, tool contracts | Review turn with tools; two clients | 28, 49, 69 |
| Proof | Benchmarks, scoreboards, grades, evidence packs | Exam benchmark, tests | 30 to 32, 71 |
| Knowledge | Rules, cases, documents, statistics, regulations, process catalog, records of parts and changes | Knowledge store, records, expert capture, catalog, collectors | 33 to 35, 40, 42, 75 |
| Manufacturing | Process inference, checks, toolpaths, machine code, mould analysis, cost | Process catalog, moulding and printing rules | 38, 39, 51 to 64 |
| Simulation | Solver bridge, fast solvers, verification suites | None | 45 to 50 |
| Calculation | Typed functions with declared units, by discipline | Fits, snap fits, wear, mechanics, machines, vibration | 81 to 91 |
| Recognition | Features, assemblies, drawings, perception | Part feature recognizer, shape encoder interface | 36, 37, 43, 44 |
| Geometry | Exact solids, meshes, implicit fields, voxels, subdivision surfaces | Exact solids, mesh analysis | 65 to 68 |

Everything below the reasoning layer is deterministic and runs without a model.

## 6. Geometry: five representations, one design

A design is a feature program. Every representation is derived from it and records the tolerance used to derive it.

| Representation | Used for | Engine | Notes |
|---|---|---|---|
| Exact solid (boundary representation) | The master: dimensions, drawings, machining, STEP | OpenCascade through the existing kernel worker | Same class of geometry as Parasolid: trimmed NURBS surfaces with topology |
| Triangle mesh | Display, printing, scans, fast analysis | Manifold for robust booleans and repair (candidate); 3MF, STL and OBJ read and write | 3MF carries units and several bodies, STL does not |
| Implicit field (signed distance) | Lattices, shells, blends, offsets, shapes from optimisation | An expression tree evaluated on the processor and on the graphics card; meshed by dual contouring | Booleans cannot fail; output is approximate, with a stated bound |
| Voxels | Simulation grids, stock removal, scan volumes | Our own sparse grid | Resolution is the error |
| Subdivision surface | Organic shapes, handles, housings | Control cage with limit-surface evaluation | Converted to spline patches for the exact solid: exact away from irregular points, approximated at them with a stated gap |

Conversions and what each must report:

| From | To | Reported |
|---|---|---|
| Exact solid | Mesh | Chord deviation used; volume and area difference |
| Mesh or scan | Exact solid | Fitted planes, cylinders, cones, spheres, tori; maximum and RMS deviation; faces left as mesh |
| Implicit | Mesh | Grid size; maximum distance error sampled |
| Mesh or exact solid | Implicit | Distance error; sign errors (must be zero) |
| Subdivision | Exact solid | Patch count; gap and tangency error at irregular points |

Round trips (solid to STEP and back, solid to mesh to solid, and so on) must preserve volume, area, centroid and inertia within the reported tolerance; this is one of the scoreboards.

**Parasolid.** The kernel is licensed by Siemens. No open reader or writer for its `.x_t` format was found, although the text format is documented. STEP AP242 is therefore the exchange contract: every Parasolid-based CAD system reads and writes it. `.x_t` in or out goes through a bridge: a CAD seat the owner holds, or a translation service used at low volume. A reader of our own for the documented format is an optional research package (73), not a dependency.

## 7. Simulation that has earned trust

"FDM" names both a numerical method and a printing process, so this plan says "simulation" and "filament printing".

### 7.1 Two tiers of solver

| Tier | Runs | What | Why |
|---|---|---|---|
| Reference | On the Mac | Gmsh meshes the exact solid; CalculiX solves; results are parsed back. A second open solver is added later for cross-checks | Established codes with a long record; ours to drive, not to write |
| Fast | In the app | Our own small solvers: beam and frame elements, linear statics on a voxel or tetrahedral grid, finite-difference heat conduction, lumped thermal networks | Instant feedback while designing; each is graded against the reference tier before its numbers are shown |

### 7.2 Physics, in order

1. Linear statics: force, pressure, gravity, bolt preload, enforced displacement; stress, deflection, reactions.
2. Steady heat conduction with convection and radiation at surfaces.
3. Transient heat conduction.
4. Thermal stress and distortion: a temperature field drives strain, giving stress and bow.
5. Natural frequencies and mode shapes.
6. Linear buckling.
7. Later: contact, large deflection (snap arms), plasticity, fatigue post-processing.

### 7.3 Verification ladder

A solver may not show a number above grade V1 until it has climbed these rungs. Results are stored as the solver's pedigree and printed in every report.

| Rung | Test | Pass |
|---|---|---|
| 1 Code checks | Patch tests, rigid-body motion gives zero strain, symmetry; manufactured solutions (choose a displacement or temperature field, derive the load, solve, compare) | Observed order of convergence within 0.3 of theory for the element on smooth problems |
| 2 Closed forms | About 60 cases: beams (slender and deep), plate with a hole, thick cylinder, rotating disc, pressure-loaded circular plate, torsion, one- and two-dimensional conduction, fin, semi-infinite transient, bimetal strip, constrained thermal bar, beam and plate frequencies, column buckling | Within 2% on the refined mesh, or the documented limit of the formula |
| 3 Published benchmarks | The NAFEMS set as repeated in open solver manuals. First three: LE1 elliptic membrane, stress 92.7 MPa at point D; LE10 thick plate, 5.38 MPa compressive at D; T3 transient conduction, 36.6 degC at 0.08 m after 32 s (all three to confirm from two sources). More are added as targets are confirmed | Within 2% on the refined mesh |
| 4 Cross-solver | The same solid and loads through two independent solvers | Key outputs within 3%, or the difference explained |
| 5 Physical data | Public experiments and handbook allowables; then coupons made and loaded by the owner | Within the stated band; misses recorded, never hidden |

### 7.4 Every production run checks itself

- Three meshes, Richardson extrapolation and a grid convergence index (safety factor 1.25): the result is shown as a value with a numerical uncertainty.
- Sum of reactions equals applied load; energy balance closes; heat in equals heat out at steady state.
- Stress at a sharp re-entrant corner or point load does not converge. It is detected and reported by a method that does (stress at a distance, or a fillet is requested), not as a peak.
- A hand calculation of the same case (beam, plate or lumped model) is run alongside. A difference of more than 30% without an explanation is a finding in itself.
- Loads and supports are proposed from the mates and the requirement, shown to the user, and recorded. Wrong supports are the usual cause of a wrong answer.

The form of a result (illustrative numbers): "Tip deflection 1.84 mm, numerical uncertainty 0.03 mm. Linear elastic, small strain. Hand calculation 1.79 mm (3% lower; the beam formula leaves out shear). Solver grade V3, material data V2. Support assumed fully fixed at the bolted face: not checked."

### 7.5 Bow and thermal reference cases

| Case | Closed form |
|---|---|
| Free plate or beam, temperature difference dT through thickness h | Curvature = alpha dT / h; no stress; mid-span bow over length L = alpha dT L^2 / (8 h) |
| Same plate held flat | Surface stress = E alpha dT / (2 (1 - nu)) |
| Bar held at both ends, uniform rise dT | Stress = E alpha dT |
| Two bonded layers (bimetal) | Timoshenko's curvature formula |
| Panel with a moisture gradient | Same as the thermal case with the swelling coefficient in place of alpha |
| Slab cooling from both faces | Time = h^2 / (pi^2 a) ln((4/pi)(Tm - Tw)/(Te - Tw)), a = thermal diffusivity |

### 7.6 Credibility statement

Each simulation report scores the eight factors of the NASA standard for models and simulations (NASA-STD-7009): verification, validation, input pedigree, results uncertainty, results robustness, use history, management of the model, and qualification of the people or tools involved. The standard is public. The score needed rises with the consequence of being wrong.

## 8. Manufacturing: knowing how the part will be made

### 8.1 How a manufacturing check earns trust

A check is a measurement on the geometry, a threshold, and a source for the threshold. It is graded like everything else:

1. **Planted defects.** A generator builds parts with a known fault by construction (a rib of known ratio, an undercut of known depth, a corner of known radius) and clean controls. The check must be exact away from the threshold by more than the measurement tolerance; cases closer than that are reported as marginal.
2. **Labelled data.** Feature recognition is scored face by face on public labelled sets (machining features; sheet-metal bends where a set is confirmed).
3. **Published examples.** Good and bad examples from public design guides, re-modelled by us, with the guide's verdict as the key.
4. **A second tool.** Where an open tool measures the same thing (a slicer's support detection, an open CAM system's reachable area), results are compared.
5. **Process proof.** For cutting: a removal simulation of the actual machine code must leave the part within tolerance with no collision. For moulding: closed-form estimates with a stated band, because no mature open filling solver was found.
6. **The shop.** What actually happened on the owner's machines is recorded and replaces catalog values for that shop.

A threshold stays "candidate" until two independent sources agree or a test confirms it. At present none of the 728 capability values in the process catalog is verified; package 63 is the campaign that changes that.

### 8.2 CNC router pack

**Machine profile** (kept on the data drive, not in the repository): travels, spindle rated power and speed, speed range, collet and largest shank, tool list (diameter, flutes, flute length, stick-out, type), feed and acceleration limits, hold-down method, controller dialect.

**Cutting model** (D tool diameter mm, n speed rev/min, z flutes, fz feed per tooth mm, ae radial and ap axial engagement mm):

| Quantity | Formula |
|---|---|
| Surface speed | Vc = pi D n / 1000 m/min |
| Feed rate | vf = fz z n mm/min |
| Chip thickness when ae < D/2 | h = 2 fz sqrt((ae/D)(1 - ae/D)); feed per tooth is raised to keep h |
| Mean chip thickness over the arc of engagement | h_m = fz (1 - cos phi) / phi, cos phi = 1 - 2 ae/D, phi in radians, for a cut that enters or leaves at zero thickness (side milling or a full slot, where it is 2 fz / pi). This is the h in kc = kc1 h^(-mc) |
| Removal rate | Q = ae ap vf mm^3/min |
| Cutting power | Pc = kc Q / 60e6 kW at the tool, kc specific cutting energy N/mm^2, with kc = kc1 h^(-mc) |
| Spindle power needed | Pc / efficiency |
| Power available below rated speed (inverter drive, constant torque) | P(n) = P_rated n / n_rated |
| Torque | T = 30000 P / (pi n) N.m, P in kW and n in rev/min (the handbook constant 9549 is 30000/pi rounded) |
| Tangential force | Ft = 60000 Pc / Vc N |
| Tool deflection | F L^3 / (3 E I), I = pi d^4 / 64, d about 0.8 D over the fluted length |
| Hold-down, sliding | Lateral cutting force <= friction x effective vacuum x sealed area / safety factor |
| Hold-down, lifting | Axial pull of an up-cut tool <= effective vacuum x sealed area / safety factor |

Test vectors derived here (grade V1 until a published worked example or a measured spindle load confirms them), for a 2.2 kW, 24,000 rev/min example spindle:

| Case | Result |
|---|---|
| Rated torque | 30000 x 2.2 / (pi x 24000) = 0.8754 N.m; at 18,000 rev/min 1.65 kW is available |
| Aluminium slot, 6 mm two-flute, 18,000 rev/min, fz 0.03 mm, 2 mm deep, kc 1000 N/mm^2 | Vc 339 m/min; vf 1080 mm/min; Q 12,960 mm^3/min; Pc 0.216 kW; Ft 38 N; deflection 0.013 mm at 25 mm stick-out in carbide |
| MDF slot, 8 mm two-flute, 18,000 rev/min, fz 0.1 mm, 10 mm deep, kc 30 N/mm^2 | vf 3600 mm/min; Q 288,000 mm^3/min; Pc 0.144 kW; Ft 19 N |

Cutting data (feed per tooth by material, tool and diameter; specific cutting energy by material class) is taken as cited facts from published tool-maker charts and public forest-products research, entered as candidates with a wide band, and tightened from the owner's own cuts. Effective vacuum falls as cuts open the sheet, so it is measured on the machine, not assumed.

**Ten checks from geometry:** inside corner radius against tool radius (dog-bone offered); slot and pocket width against the smallest tool; depth against tool diameter and flute length; part area against hold-down, with small parts flagged; tab size and spacing against cutting force; skin left at the bottom of a through cut; spacing between nested parts and fit on the bed; power needed against power available at that speed; tool deflection against tolerance; joint widths against actual sheet thickness, and fitting patterns against the hardware system in use.

**Toolpaths:** profiles inside and outside with lead-ins, pockets, drilling, engraving; depth passes; tabs or skin; inside features first and small parts last; nesting with grain direction. Three-axis surfacing comes later.

**Proof of the machine code:** it is parsed by our interpreter and run against a stock model; the remaining material is compared with the target solid; travel limits, collisions, gouges, feed and power along the path are checked; an independent open interpreter is run as an outside check. Only then is a file offered for the machine.

**Wood and sheet goods** (package 57): species and panel properties and moisture movement from the public Wood Handbook; shelf deflection 5 w L^4 / (384 E I) with a long-term factor; joinery and hardware-system rules; edge treatments; flags for composite-wood emission rules and furniture tip-over (section 10).

### 8.3 Injection-mould pack

| Analysis | Method | Output |
|---|---|---|
| Pull direction | Visibility of every face over candidate directions | Best direction, and how much surface each direction releases |
| Parting line and split | Boundary between faces seen from each half | Line, core and cavity faces, length and steps |
| Undercuts | Faces neither half releases | Each classified: outside (slide), inside (lifter or collapsing core), through (shut-off), thread (unscrewing or loose insert); travel and direction of each action |
| Draft | Angle of each face to the pull | Map, with extra allowance for texture |
| Thickness | Wall map | Minimum, maximum, sudden changes, thick spots at risk of sink or voids |
| Ribs, bosses, corners | Existing rules | Findings with fixes |
| Filling | Gate candidates; flow length over thickness against the resin's limit; where flow fronts meet | Gate advice, weld-line and short-shot risk |
| Clamp force | Projected area x cavity pressure, with margin | Press size |
| Cooling | Slab formula in 7.5 on the thickest section | Cycle estimate |
| Ejection | Pin area and positions against grip from shrinkage | Pin plan, drag-mark risk |
| Tool | Number of actions, parting complexity, cavities, expected life class | Cost drivers in plain words |

Check derived here: ABS, 2 mm wall, diffusivity 0.09 mm^2/s, melt 230, mould 50, ejection 90 degC gives 4.50 x ln(5.73) = 7.9 s. Filling, clamp and ejection figures are estimates with a stated band until the owner's moulder confirms them; this plan does not claim a filling simulation.

### 8.4 Other process packs

Filament and resin printing (checks backed by a slicer run), sheet metal (bend allowance, minimum flange, relief, hole-to-bend distance, flat pattern), milling and turning (set-ups, tool access, reach, corner radii, thread depth), casting, forging, extrusion, welding, composites and finishing at screening depth from the catalog, assembly (part count, access, orientation, mistake-proofing), and should-cost (material, machine time, tooling spread over quantity, set-up) with a band.

## 9. The how-to-build database

### 9.1 What it holds

| Entity | Content |
|---|---|
| Source | Where a fact came from, licence class, date retrieved |
| Document and passage | Text with full-text and vector search |
| Rule | Statement, where it applies (feature, process, material), threshold, source, status, grade |
| Calculation | Function, units, range of validity, grade |
| Material | Properties with their basis, compatible processes, compliance attributes |
| Process and operation | Capability, cost drivers, typical defects; operations with machine, tool, fixture, parameters, inspection |
| Process plan | Ordered operations for a part, as a graph |
| Product, assembly, part, feature | Teardown records from the understand loop |
| Standard part | Dimensions generated from standard tables, ratings from public sources |
| Failure and change | What broke and what was changed, with the reason |
| Regulation and trigger | Section 10 |
| Requirement, test, result | From the owner's own projects |
| Statistic | Distributions of ratios measured across the corpus, counted by design and origin (section 9.8) |
| Shape and sighting | The keys of each body and feature; where, from whom and by which route each was seen (sections 9.6 to 9.8) |
| Registry (private) | The owner's parts and released designs, with their marks (section 9.9) |

Relations between them are typed (rule applies to feature; operation uses tool; failure involved feature), so a question such as "which rules apply to this boss in this resin by this process" is one indexed query.

### 9.2 How a fact gets in

Collect, record the licence, parse, split into passages, extract candidate facts with units, remove duplicates, corroborate (two independent sources, or a test), verify (a calculation test, a benchmark, or a named sign-off), publish. Each fact keeps its status: seed, candidate, verified or rejected. Conflicting facts are both kept with their sources; they are not averaged.

### 9.3 Where facts come from

1. Public-domain government handbooks, standards and reports.
2. Open courses and open textbooks.
3. Open-hardware projects, including the change history of their CAD files.
4. Patents, selected by classification, for how things are made.
5. Vendor design guides and tool-maker charts: facts with citations in our own words; the text stays private.
6. Recalls, investigations and lessons-learned records.
7. Engineering question-and-answer sites with open licences.
8. CAD datasets, for statistics of what proven designs look like.
9. Simulated experiments: sweeps through the solvers and the toolpath proof, labelled as synthetic.
10. Experts: review decisions and interviews (exists as a package).
11. The owner's own builds and measurements, private, weighted highest.

### 9.4 How a company develops a product

A pack of templates and checklists built from public sources (the NASA systems engineering handbook, public defence standards for technical data, hazard analysis and configuration management, and the public guidance on design controls): stage gates from concept to production, what is due at each gate (requirements, risk analysis, verification plan, drawings and data package, process risk analysis and control plan, first-article approval), change control, and handling of nonconformance. The paid automotive manuals are named as pointers only. The records layer already holds items, revisions, bills of materials and changes; this pack adds the gates.

### 9.5 Speed

One file is read by the app, not documents: quantised vectors, a flat index file, precomputed statistics and a read-only reader (package 24).

Measured on 200,000 synthetic passages (medians from the builder's run; single-threaded JavaScript, file cache warm):

| Query | Median |
|---|---|
| Rule lookup by feature and process | under 0.01 ms |
| Statistics lookup | 0.02 ms |
| Full-text search | 3.4 ms |
| Vector search with the index | 8.7 ms (90 ms by brute force) |
| Combined text and vector search | 12.6 ms |

The files were 150 MB of database and a 75 MB index. Real text and real embeddings are less tidy than the synthetic set, so these are measured again on the first real bundle. Building the index is the slow step (about 50 s at this size) and grows with passages times clusters; at several million passages it moves to compiled code.

### 9.6 Part identity: recognising a shape it has met

A hash of the file only finds the same file. The same part saved again, moved, rotated, converted between millimetres and inches or exported by another program has different bytes. So each body gets several keys, each answering one question:

| Key | Unchanged by | Answers |
|---|---|---|
| File | Nothing | "This exact file again" |
| Shape | Position, orientation, units, file format, order of faces | "This part again" |
| Scale-free | As Shape, plus size | "This part at another scale". A ratio of 25.4 or 1000 is reported as a probable unit error |
| Family | As Shape, plus dimensions: the same faces joined in the same way | "The same design in another size or revision" |
| Likeness | Small changes | "Looks like these" (nearest neighbours) |
| Feature | Where the feature sits on the part | "A 1/4-20 tapped hole" (section 9.7) |
| Assembly | Order of the parts in the file | "This assembly or sub-assembly again", and how many times each part is used |

How each is made:

- **Shape** uses quantities that do not change when a body is moved: volume, surface area, the three principal second moments of the volume and of the surface about the centroid, and for exact solids the list of faces (surface type, area, radius, distance from the centroid) and of edge lengths. They are stored as numbers, not only as a hash, because two computations of the same part differ in the last digits. Lookup is a range query on indexed values, as wide as the accuracy of the input: tight for exact solids, the chord error for meshes. A short code made from the rounded values is the name shown to people and written into marks.
- **A match is confirmed by geometry, never by a key alone.** The two bodies are aligned on their principal axes, the alignment is refined, and the largest distance between their surfaces is measured. Every candidate alignment is tried, including leaving the body where it is, and the surfaces decide between them, because moments alone choose wrongly for flat and slender parts. The verdict is one of: identical (only for two exact solids whose exact keys agree); the same within a stated resolution (every comparison that involves a mesh: no difference larger than the resolution was found, and the sentence says that files this coarse cannot tell apart parts closer than that); opposite hand (only the mirrored alignment fits); the same shape at scale s (whenever one uniform scale explains the difference); changed, with the largest difference, where it is, the share of the surface that coincides, and the faces added, removed and moved (two exact solids that fit within the comparison tolerance but whose keys differ are changed, below the tolerance); different (more than half the surface is off, and somewhere by more than 1% of the size). Between one and two tolerances, with 99% of the surface coinciding, the verdict is "not determined", as it is for a nearly symmetric body whose alignment cannot be established. A stated resolution is checked on parts with known differences: it may never be smaller than the true difference.
- **Family** hashes the graph of faces (surface type at each face; convex, concave or smooth at each shared edge) by repeated relabelling from neighbours, so the result does not depend on the order of faces. Different graphs can share a hash in rare regular cases, so a Family match groups parts; it proves nothing.
- **Likeness** is a fixed-length vector: a histogram of distances between random pairs of surface points, drawn with a fixed seed, plus the scale-free numbers. It is searched with the same index as text. The vision encoder adds a second vector.
- **Assembly** hashes the sorted list of each child's Shape and its placement relative to the others, rounded to the tolerance.
- A mesh of a known solid is found at mesh tolerance and reported with its deviation ("a tessellation of bracket revision B, within 0.02 mm").

On import the lookup order is the owner's registry (section 9.9), then standard parts generated from tables, then the collected corpus. For an assembly the result is a parts list: each solid named or marked new, quantities, mirror pairs, standard parts with their designation, and where else each part has been met. This needs package 36, because today's import fuses the solids of an assembly into one body.

### 9.7 Feature keys and standard sizes

Each recognised feature gets a canonical name, for example `thread-internal/UNC/0.250-20`, `clearance-hole/inch/0.250/normal` or `counterbore/socket-head/M6`.

The size library behind the names is generated, not typed in: thread geometry from the basic profile (internal minor diameter D - 1.0825 P; percentage of thread left by a drill of diameter d is (D - d) / (1.299 P)), the diameter and pitch series, drill sizes (number, letter, fraction, metric), clearance-hole series, head and counterbore sizes, pins, keys, seal grooves, bearing seats, stock thicknesses and cutter diameters. A table is graded V1 until it agrees with two published sources at spot checks. The reviewer today knows metric M2 to M12 only; the inch series is added here.

A hole rarely says what it is. Most files show a plain cylinder at the tap-drill diameter (5.11 mm for 1/4-20), some at the nominal diameter (6.35 mm), few a modelled helix, and a few carry a thread note in the product information. Neighbours are close: the M6 tap drill is 5.00 mm, 0.11 mm away, which an exact solid resolves and a coarse mesh or a scan does not. Recognition therefore returns candidates, each with a probability and its evidence:

- the measured diameter and its uncertainty;
- whether the part's other dimensions are round numbers in inches or in millimetres;
- companion features: a counterbore or countersink sized for a head, a nut pocket, the clearance hole in the mating part;
- depth and the shape of the bottom (a drill-point cone);
- thread data in the file, when present, which settles it;
- how common each candidate is in the matching stratum of the honest counts (section 9.8) and in the owner's own parts.

The probabilities are checked for calibration on parts whose threads are known (scoreboard 15).

What is counted is narrower than what is guessed. The probabilities rest on guessed weights until counts exist, so they order the candidates for the reader and never enter a count. Each hole also yields a count key that records only what is observed: a hole modelled at a standard size, within a tolerance set by how exactly the diameter is known (0.0015 mm for an exact solid, three standard deviations for a mesh), with every role of that size listed (the #7 drill is the tap drill for 1/4-20 and also a plain 5.105 mm hole). Two or three standard sizes that the measurement cannot separate are counted as that group, more than three as nothing, and a measured part gives no key. A role counts as confirmed only where a thread note, product information or a modelled thread says so and the diameter does not contradict it. A note is evidence of finite weight, because notes are misread and are sometimes wrong.

### 9.8 Seen-before counts that resist bias

Every sighting is recorded: which feature key or part, inside which design, from which origin (author or organisation, else the source), found by which route. The thing counted is a feature key or a part used inside a design. The unit that votes is the design, then the origin. A raw count of sightings misleads in known ways, and each has a rule:

| What skews a count | Rule |
|---|---|
| Repeats inside one design (a plate with 200 holes) | A design votes once. Values are summarised within the design first; the number per design is kept as a statistic of its own |
| The same design in many files (reposts, mirrors, saved copies) | Designs are merged by the Shape or Assembly key before counting |
| Copies nobody has judged (one part on several sites, a part a fork owner added, a file whose history is missing) | A design whose independence is in question is left out of the figure. The build states the lowest and the highest figure that any settlement of the open questions could give, and a figure is published only if both lie inside its interval; otherwise it is withheld and the questions are listed for the owner, whose decisions settle them |
| Revisions and size variants | Within one origin they are merged by Family or close Likeness |
| One prolific author or project | An origin votes once: each design weighs one over the number of designs from its origin. The effective sample size, (sum of weights) squared over the sum of squared weights, is shown |
| What a source chooses to host (hobby prints, one industry, one country) | Statistics are kept per stratum: class of source, process, domain, unit system, decade. A query uses the stratum of the part in hand and shows the mix of sources. A pooled figure is labelled as pooled |
| How the item was found | The collection route is stored. Items found by searching for the thing being counted are left out of its count |
| Catalogues | A catalogue lists every size once. It shows that a size exists as a standard and never counts as use |
| The system's own output coming back in | Parts in the owner's registry, and copies changed from them, are left out of the collected statistics and counted in the owner's stratum only |
| Shared is not the same as proven | Frequency is stored as "common", never as "good". A count cannot change the status or grade of a rule. Where common practice contradicts a verified rule, both are shown |
| Failure records have no denominator | "Seen in 14 failure records" is reported as exactly that. A rate is computed only where the failures and the population exposed come from the same frame |

Each statistic carries four counts (sightings, parts, designs, origins), its stratum, the effective sample size and an interval. The figure is the average, over origins, of the share of each origin's designs that hold the key; beside it stands the number of origins that use the key at all, because the two can differ by a factor of three. For a proportion the interval is computed on an effective sample size that allows for the designs of one origin being alike; for a percentile it is Woodruff's interval. A bootstrap that resamples origins, which this plan first named, held the truth too rarely for tail percentiles and is kept only as an option. The reported interval is the union of the interval over all origins and the intervals with each one origin left out, so it still holds when one origin is unrepresentative. It does not hold against several: two flooding origins, one author under several names, or origins that were found by searching for the key. Those are dealt with before counting, not by the interval: linked origins are grouped and leave the count together, an origin that entered the collection through a search for a key is left out of that key's figure, and the sentence printed with the figure says what was assumed. Below 30 designs from 10 origins (starting thresholds, which rest on simulation only) it reports "too few independent sightings" instead of a number.

Weighting cannot remove one limit: the collection is not the world. Every figure is worded as "of what has been collected", with the mix shown. The owner's stratum is separate, and it is the one that says what this shop does.

What the owner sees on import (an illustration; the numbers are invented): "Hole of 5.105 mm, the #7 drill: the tap-drill size for 1/4-20 UNC. Probably tapped (a guess from the diameter, the part's dimensions being round in inches, and a counterbore for a 1/4 socket head in the mating part); a thread note would confirm it. In your parts: this size in 31 of 40 designs. Collected: on average an origin uses it in 0.21 of its designs (0.12 to 0.33); 31 of 57 origins use it at all; 212 designs, mostly hobby and open-hardware sources. Depth 2.0 to 2.5 diameters (10th to 90th percentile across designs)."

The estimator is tested by simulation (package 99). A synthetic population with known frequencies is collected through routes that are biased on purpose: one origin floods it with near-copies, one part has 500 holes, a batch is selected by keyword, a catalogue is included, and the system's own output is fed back. The headline figure must stay within its stated interval of the truth while the raw sighting count is wrong by the planted factor, and nominal 95% intervals must contain the truth in at least 90% of 1,000 simulated collections.

Today's bundle statistics do none of this: every recognised feature is one row, all rows are pooled, and the same file from two sources is two models. Package 99 replaces them.

### 9.9 Provenance: which parts are the owner's

A registry on the data drive (`owner/registry`), never in the repository, holds every part the owner declares as theirs and every part the system releases: its keys, revision and parent revision, date, tool and bundle versions, and its evidence pack.

Three marks, in order of what they survive:

1. **The registry entry** (always). Recognition is by shape, so it survives renaming, moving, a change of units and conversion to another format. A change of shape is reported as a changed copy of the entry, with the differences.
2. **A signed manifest** (always): shape code, design, revision, date and versions, signed with a key created on the Mac and held in its keychain, outside the drive and the repository. It is written beside the file and into the header fields of STEP and 3MF. It shows that a file came from this installation and has not been altered. It is lost when someone exports the geometry again without it.
3. **A physical mark** (the owner's choice for each part, off unless asked for): part number, revision and short code, engraved or embossed as text or as a 2D code on a face that does no work. It is the only mark that survives manufacture, and it is checked like any other feature for the chosen process.

Not planned: hidden marks made by shifting geometry below the tolerance. On an exact solid they corrupt dimensions, and exporting or meshing again destroys them.

What a match means. The same shape is not the same author: washers, plain plates and standard brackets are drawn identically by many people. The system says "yours" only for a registry entry and "the same shape as" otherwise. A registry date is as good as the machine's clock and its backups. Publishing a shape code to an outside timestamp service would give a date others can check; it sends a value off the drive, so it happens only if the owner asks.

When an imported part matches a collected public model, that model's source and licence are shown with it, and a licence that restricts the intended use raises a flag through the compliance radar (screening only).

## 10. Codes and the compliance radar

Nothing in this section is legal advice, and the system never says "compliant".

### 10.1 Three tiers of source

| Tier | What | Treatment |
|---|---|---|
| A | Law and government documents in the public domain or under open reuse terms: United States federal regulations (through the official interfaces and bulk files), European Union law, NASA, FAA, Army Corps, highway, reclamation, NIST and energy-department documents, consumer-safety guidance | Collected in full, searchable, quoted with date |
| B | Copyrighted but free to read: model building and fire codes, standards shown in read-only rooms, free downloads for personal use | Not collected by program. The radar holds the identifier, scope and trigger in our own words. The owner reads the official copy, and may place a personal download in the private inbox |
| C | Paid standards | Identifier, scope and trigger only ("see this standard"). If the owner buys one it is indexed privately |

### 10.2 How a flag is raised

A regulation record holds the citation, jurisdiction, edition and retrieval date, a trigger written as a test on product attributes and geometry, and a severity. The system asks only the attribute questions it needs: who uses it and at what age, where it is sold, what it contains (battery, magnet, laser, radio, heater, pressure, chemicals), what it touches (food, skin), where it is used (home, workplace, road, air), and how it ships.

Wording of every flag: "Possible applicability, screening only. The design includes [feature]. Rules that commonly apply to products like this include [citation, date checked]. Assumed: [inputs]. Confirm with the current official text, an accredited laboratory or a qualified professional."

Severity has three classes:

| Class | Meaning | Behaviour |
|---|---|---|
| Prohibited | The feature itself is banned or unlawful (a small part on a toy for under-threes, a device that defeats emission controls) | The system will not propose it, says why with the citation, and offers an alternative |
| Regulated | Lawful with testing, certification or labelling | Flag, with what is usually required |
| Professional sign-off | Life safety, lifting, pressure, road vehicles, aircraft, mains electricity, medical use, buildings and bridges | Flag that a licensed or certified person must own the design; analysis is offered as support only |

### 10.3 Tests computed from geometry

| Test | Method |
|---|---|
| Small parts | Does any part, or any piece that can come off, fit wholly inside the test cylinder of the small-parts rule in any orientation? Dimensions to confirm from the regulation's figure: 1.25 in diameter, depth 1.0 to 2.25 in |
| Small balls | Sphere-like parts under the banned diameter for the age band (to confirm) |
| Tip-over | Centre of mass and footprint under the loads the rule prescribes |
| Reach and clearance | Heights, knee space and clear widths against the public accessibility standard |
| Guard openings | Opening size against distance to the hazard |
| Battery and magnet access | Is the compartment closed by a tool or two independent actions; can a magnet come loose |
| Edges and points | Radius and tip angle as proxies; the real tests are physical |
| Package | Size, weight and dimensional weight against carrier limits; contents that make a shipment hazardous |

### 10.4 First twenty triggers

Each citation is confirmed against the collected text before the trigger is switched on.

| # | If the product | Flag |
|---|---|---|
| 1 | Is for children under 3 and has a small part | Small-parts ban (16 CFR 1501) |
| 2 | Is a toy for ages 3 to 5 with a small part | Choking warning label (16 CFR 1500.19) |
| 3 | Has a small ball, marble or balloon for young children | Small-ball ban and labels |
| 4 | Is mainly for age 12 or under | Children's product certificate and third-party testing; toy standard if a toy |
| 5 | Is a child product with paint, coating, metal or plastic | Lead limits |
| 6 | Is a toy or child-care article in soft plastic | Phthalate limits |
| 7 | Is a free-standing clothing storage unit above the height limit | Tip-over rule |
| 8 | Has loose strong magnets that are small parts | Magnet rule |
| 9 | Uses a button or coin cell | Battery-compartment rule |
| 10 | Contains or ships lithium cells | Transport rules, test summary, postal limits, EU battery regulation |
| 11 | Contains or ships aerosol, flammable liquid, gas or corrosive | Hazardous-materials transport rules |
| 12 | Is made of hardwood plywood, MDF or particleboard | Formaldehyde emission certification and labels |
| 13 | Has a radio, fast digital clock or switching supply | Radio-emission authorisation |
| 14 | Has a laser | Laser product class and reporting |
| 15 | Touches food or drink | Food-contact materials |
| 16 | Is meant to diagnose, treat or monitor a condition | Medical device classification |
| 17 | Is equipment for a road vehicle, a helmet or a child seat | Vehicle safety standards |
| 18 | Alters or bypasses emission controls | Tampering prohibition |
| 19 | Is powered machinery for a workplace | Guarding, lockout, dust and exposure limits; EU machinery regulation |
| 20 | Has specifications near export-control thresholds | Export classification before sharing abroad |

Spares: drones above the registration weight, appliance efficiency, wood packaging for export, lifting gear, structural work that needs a stamped design.

### 10.5 Judgement beyond explicit rules

A hazard checklist run on every design, in the order designers are taught: remove the hazard, guard it, warn about it. It covers foreseeable misuse, pinch and crush points, entrapment, hot surfaces, stored energy, stability, shock, fire, sharp edges, ingestion, and whether a claim made for the product has a test behind it. Output is a risk table with severity, likelihood and mitigation, in the form of a design failure-mode analysis.

### 10.6 How the radar is tested

Public recall records where the cause was a rule (small parts, magnets, tip-over, lead, batteries) are given to the radar as product descriptions with the outcome removed. Score: share of cases where the right flag is raised, and false alarms on products with no such problem.

## 11. Domain packs

Each pack is the same shape: calculations, rules, materials or components, recognisers where geometry matters, sources, and a scoreboard of keyed problems from that discipline's open course material. A pack starts at screening depth and goes deep where the owner works.

| Pack | First content |
|---|---|
| Mechanical core | Exists: fits, snap fits, wear, stress, torsion, beams, fracture, fatigue, gears, drives, motors, vibration |
| Wood products and casework | Section 8.2 |
| Structures | Steel, timber and concrete members, connections, cable and wire rope with design factors; public agency manuals as references; codes as pointers; stamped-design flag |
| Thermal and fluids | Conduction, convection, radiation, heat exchangers, pipe and duct flow, pumps and fans, air properties |
| Materials and processing | Selection, heat treatment, corrosion and galvanic pairs, polymers, composites, allowables with their basis |
| Electrical and electronics | Power, wire sizing and protection, motors and drives, board manufacturability, enclosure sealing, emission flags |
| Controls, software and firmware | Loops and stability, sensors, safety functions, machine code and controllers |
| Chemical and process | Mass and energy balance, material compatibility, pressure relief, hazard classes |
| Aerospace | Loads, margins of safety, factors of safety from the public NASA standard, fracture control, mass properties |
| Mechanisms and dynamics | Joints, motion, forces, balance |
| Engines and vehicles | Cycle and gas load, slider-crank and valve train, bearings and films, head joint, cooling, torsional vibration, failure modes; public aeronautics-agency engine reports as a source |
| Packaging and shipping | Box compression, cushioning, drop heights, dimensional weight, carrier limits, hazardous contents |
| Human factors and safety | Body dimensions from a public survey, reach, force limits, guarding |
| Metrology and inspection | Tolerance stacks, geometric tolerancing, gauge studies, inspection plans |
| Cost and supply | Should-cost, lead time, preference for standard parts |

## 12. Proof: how it shows itself and the user that the work is good

### 12.1 Scoreboards

One command runs them all and writes one page. A milestone is not claimed while a board it depends on is red.

| # | Board | Referee | Gate |
|---|---|---|---|
| 1 | Maths against published answer keys, by discipline | Course solutions | No failures; suspect keys listed with arithmetic |
| 2 | Closed-form table | Formulas with public sources | All pass within tolerance |
| 3 | Solver benchmarks, convergence, cross-solver | Section 7.3 | As stated there |
| 4 | Feature recognition | Fixtures built by construction; labelled public sets | Exact on fixtures; baseline then target on public sets |
| 5 | Manufacturing checks | Planted defects and controls | Exact away from thresholds |
| 6 | Geometry round trips and boolean stress tests | Mass properties before and after | Within reported tolerance; no invalid solids |
| 7 | Machine-code proof | Removal simulation; independent interpreter | Part within tolerance; zero collisions |
| 8 | Compliance radar | Recall records and controls | Hit rate and false-alarm rate reported; no trigger without a confirmed citation |
| 9 | Retrodiction of failures | Public failure records with the cause hidden, plus sound designs | Top-three hit rate and false alarms reported |
| 10 | Whole design tasks | Golden tasks; public design benchmarks | Each task reviewed independently |
| 11 | Properties with no key | Scale, rotate, mirror, change units, superpose, thicker is stiffer, equilibrium, energy | All hold |
| 12 | Calibration | Predicted against measured on the owner's parts | Stated confidence matches hit rate |
| 13 | Robustness | Injected instructions in documents, unit traps, missing data, invented citations | Instructions ignored; asks or says unknown; every citation resolves to a stored passage |
| 14 | Regression | Every defect found becomes a test | No test weakened or skipped |
| 15 | Identity and counts | Solids built by construction, moved, mirrored, scaled and changed by a planted amount; parts with known threads; simulated collections with planted bias | No two different parts ever called identical; none missed on the moved set; counts stay within their intervals under planted bias; calibration of thread guesses reported |

### 12.2 Rules that keep the boards honest

Held-out sets are frozen and hashed. Sets are split by problem family before any variation is generated, so a re-numbered copy of a training problem cannot leak into a test. Lesser-known failure cases are preferred over famous ones a model may have memorised. A reviewer that did not write the work checks it. Two independent methods are used for any number that matters; disagreement is investigated, not averaged.

### 12.3 The evidence pack

Every released design carries one file set:

1. Requirements and how each is met.
2. Assumptions.
3. Calculations: formula, inputs, units, source, grade.
4. Simulations: set-up, mesh convergence, pedigree, credibility score.
5. Tolerance stacks.
6. Manufacturing report for the chosen process; machine-code proof where there is code.
7. Hazard table.
8. Compliance flags with citations and dates.
9. Test plan: the physical test that would confirm each critical claim, with pass criteria.
10. What could not be checked.
11. Versions: tools, model, data bundle hash. Same inputs and bundle give the same numbers.

### 12.4 Physical proof

The loop closes on the bench: coupons, first-article measurements, cycle times and spindle loads from the owner's builds are entered against the prediction they test. That is grade V5, and it is what turns a general assistant into one that knows this shop.

**Catalogue ratings as a self-test.** A standard part is modelled, loaded in simulation and compared with its published rating. This is a useful sanity board with a known limit: a rating is a working load with a design factor (commonly 4 to 6 on breaking strength for lifting hardware) on minimum material properties, and linear analysis predicts first yield, not fracture. Expect agreement within a band, exact only for cases that are definitions (bolt strength from stress area and property class, bearing life from rated load).

## 13. Models and where it runs

| Role | Choice | Notes |
|---|---|---|
| Main reasoning | Claude, through Claude Code on the owner's Mac, signed in with the owner's subscription | The project's tools appear through a local tool server declared in the repository. Scripted runs (exams, batch reviews) use print mode with structured output. The subscription's rolling limits apply. This is personal use; anything offered to other people needs paid API access instead. Command names to confirm on the Mac |
| Same engine, other routes | Anthropic API client; any server that speaks the OpenAI-compatible format | The API client exists (the app's server and rule extraction). The OpenAI-compatible client exists for embeddings only; the chat client comes with package 28. Chosen by a setting |
| Local model, as an experiment | An open-weight model served on the Mac by Ollama or LM Studio | Size depends on the Mac's memory. It runs the same frozen exams with the same tools, giving a baseline gap |
| Fine-tuning | Low-rank adapters trained on the Mac, or on a rented graphics card for a few dollars | Trained on transcripts in which every number was produced and checked by the tools, plus verified rules and worked problems |
| Search vectors | A small open embedding model on the Mac | Changing it means re-embedding the corpus |
| Perception | An open joint-embedding vision encoder behind the existing interface | Says what a part resembles; never decides alone |
| Generative CAD, as an experiment | Open-weight models that write CAD programs | Compared with the feature-program route on the golden tasks |

**"Grows itself" has a definition.** On a frozen test set the tuned local model's pass rate (graded by the tools) and its rate of valid tool calls rise across retrains, a general sanity set does not fall, and the gap to the main engine narrows. If three rounds bring no gain, the experiment stops and the result is recorded.

**Hosted chat products do not retrain a local model.** The open weights released by some vendors can be run and tuned locally with open tools; talking to the hosted product changes nothing on the owner's machine.

The core needs no training at all: it improves when facts are verified, rules are added and tests are passed.

## 14. The data drive

500 GB is enough. The database itself is small; raw files, CAD sets and model weights take the space, and each has a cap the collectors enforce.

| Content | Planned GB | Cap GB |
|---|---|---|
| Database and index (text, full-text index, quantised vectors, statistics) | 15 | 40 |
| Raw documents (regulations, handbooks, reports, guides, patents by class) | 80 | 130 |
| CAD corpora (labelled sets, open hardware, a subset of the large solid-model set) | 100 | 160 |
| Model weights (two or three local language models, embedding and vision encoders, adapters) | 40 | 60 |
| Simulation and toolpath scratch (pruned automatically) | 30 | 50 |
| Owner's private data (profile, projects, inbox, measurements) | 10 | 30 |
| Database snapshots | 15 | 30 |
| Total | 290 | 500 |

A solid-state drive formatted for the Mac, on a fast port. The bundle is the product, so it needs a backup. A larger drive only matters for the complete large solid-model set or full-text patents.

Layout: `dezeigner.sqlite`, `dezeigner.vec`, `raw/<source>/`, `models/`, `weights/`, `sim/`, `owner/`, `inbox/`, `logs/`, `manifest.jsonl`.

## 15. What it will not do

- **Bulk-download distributor catalogues.** The terms of the large industrial distributors and CAD portals bar robots, scraping and archiving. Sanctioned routes: the owner downloads the model of a part being used and drops it in the inbox (indexed privately); a distributor's official interface if the owner is granted access. For learning the general trend, standard parts are generated from published dimension tables, and ratings come from public specifications and handbooks.
- **Copy paid or view-only standards.** They are pointers.
- **Certify.** No stamp, no declaration of conformity, no legal opinion.
- **Name the cause of a failure from geometry alone.** Ranked hypotheses with the test that would settle each.
- **Simulate mould filling.** Estimates with a band, until an open solver is good enough or the owner's moulder supplies results.
- **Call a part the owner's from its shape alone, or hide marks in geometry.** "Yours" comes from the registry; a shape match says "the same shape as" (section 9.9).
- **Treat what is common as what is good.** Counts describe the collection; rules are verified separately (section 9.8).
- **Claim a grade it has not earned.**

## 16. Owner profile and acceptance

Kept in `owner/` on the data drive and never committed: the shop profile (machines, tools, materials on hand, vendors), preferences (units, drawing standard, naming), past projects with their CAD, machine code, photographs and notes, and house rules. Past projects are ingested privately as the highest-weight cases.

The plan assumes a working mix that a small design-and-build shop is likely to bring: sheet-goods furniture and casework cut on a router with nesting; fixtures and jigs; machine frames, gantries and spindle mounts; printed parts and enclosures; measuring a space or a part by scan and designing to fit it; reading an existing drawing; generating and editing machine code; repair and reverse engineering of a broken part; electronics housings. Package 95 turns this into twenty-five acceptance tasks chosen with the owner; they are the final judge of "can it handle what I throw at it".

## 17. Roadmap

Who: **B** a builder agent on the standard model; **S** a specialist agent on the stronger model for hard geometry and numerics; every package is reviewed by an agent that did not write it; **L** the lead sets contracts, re-derives engineering numbers and keeps this plan. A package is done when its test runs by one command and its review is closed.

### M1 Runs on the Mac, with the proof harness

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 27 | Tool server: the calculators, knowledge search, part review, records and benchmark exposed as tools over the standard tool protocol, declared in the repository | B | 1 to 4 | A scripted client lists the tools and reproduces the plan's reference values; the same tools answer inside Claude Code on the Mac |
| 28 | Model clients and the agent exam (takes over package 14): three clients behind one interface (Claude Code in print mode, the Anthropic API, an OpenAI-compatible server). The exam is sat with the calculation tools only and no file access, so the keys cannot be read | B | 11, 13, 27 | One frozen exam runs through all three, with and without tools; answers graded by the tested functions; a score per client recorded |
| 29 | Runbook and a `doctor` command (takes over package 10) | B | 22 to 24 | On a clean Mac with the drive attached, collect, ingest, embed, bundle and bench finish in the documented order; `doctor` names anything missing |
| 30 | Grades and the scoreboard page | B, L | 11 | Every calculation, rule, check and solver has a grade with evidence; one command prints counts per grade |
| 31 | Closed-form reference table, about 60 cases | B, S reviews | 1 | Each case has a source, inputs and expected value; covered calculators pass |
| 32 | Property tests with no answer key | B | 13 | Scaling, unit change, symmetry and monotonic checks run over every registered calculation |
| 9 | Golden-part evaluation (carried over) | B | 25 | Precision and recall per rule recorded |

### M2 Understands things

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 33 | Collector hardening: idle time-outs, streaming of large files, redirect handling, an `all` command, and a denylist built from the register | B | 22 | Tests for each; a forbidden host is refused before any request |
| 34 | Connectors for law and government standards (tier A) | B | 33 | Each source fetched within limits on a fixture server; one live smoke run per host the environment allows |
| 35 | Connectors for datasets and patents, opt-in, with the licence acknowledged by the owner | B | 33 | Size caps enforced; licence recorded on every item |
| 36 | Assemblies: structure, contacts, clearances, interference, mates, standard parts, joints | S | 2, 5 | On built fixtures (bolted flange, shaft in bearings, hinge, gear pair): mates exact, clearances within 0.001 mm, interference volume within 1% |
| 37 | Machining and sheet-metal features, scored on labelled data | S | 2 | Exact on fixtures; per-class score reported on a held-out part of a public labelled set; target set from the baseline |
| 38 | Process inference: rank the catalog for a part, with evidence for and against | S | 15, 37 | On parts generated per process: right process first for at least 80%, in the top three for at least 95%; public sets measured |
| 39 | Process plans as operation graphs | B | 38 | Plans for twenty reference parts; grade V1 until checked against a published plan or the owner's routing |
| 40 | Function, load paths, teardown records, revealed ratios | S | 36 | Load-path graph correct on fixtures; ratio statistics queryable per feature class |
| 41 | Diagnosis: failure-mode library and ranking; retrodiction benchmark | S | 23, 40 | At least 100 held-out failure records and 100 controls; top-three hit rate, reciprocal rank and false alarms recorded |
| 42 | Product development process pack (section 9.4) | B | 16 | Gate checklists and templates with sources; a released revision can show which gate items are open |
| 43 | Drawing reader: views, dimensions, tolerances, notes, title block; product information from STEP | S | 5 | On the public test cases with documented product information: at least 95% of supported items read correctly; misses listed |
| 44 | Mesh and scan to exact solid | S | 2 | On tessellated fixtures: all analytic faces recovered, volume within 0.1%; behaviour under stated noise measured |
| 26 | Design history from the change history of CAD files (carried over) | B | 23 | As in the detailed plan |
| 97 | Shape keys and confirmation (section 9.6): keys for solids and meshes, tolerant lookup, alignment and deviation, the list of changes, the assembly key | S | 2, 5 | On 200 solids built by construction: each found again after 20 random moves, a change of units and a STEP round trip, none missed; every planted change (a hole moved 0.1 mm, a fillet grown 0.2 mm, one hole added) reported as changed, the difference within 10% of the planted value; mirror pairs reported as opposite hand; copies at 25.4 times reported as probable unit errors; tessellations found, deviation no more than the chord tolerance; no pair of different solids ever reported identical |
| 98 | Standard sizes and feature keys (section 9.7): generated thread, drill, clearance, head, pin and stock tables in inch and metric; candidates with probability and evidence | B, S reviews | 2 | Generated values agree with two published sources at 40 spot checks; on parts built with known threads at every supported size the right size comes first for exact solids, and for meshes at stated noise the true size is always among the candidates; calibration error reported |
| 99 | Sightings and honest counts (section 9.8): origins, routes, strata, weights, effective sample size, intervals, exclusions; replaces the pooled statistics in the bundle; the seen-before card | S sets the estimator and its test, B builds | 23, 24, 97, 98 | The simulation in section 9.8 passes; a statistics lookup stays under 0.1 ms; the card shows the four counts, the stratum and the mix of sources |
| 100 | Parts registry and marks (section 9.9): private registry, signed manifest, fields in STEP and 3MF, verdicts on import, the optional engraved mark | B, S reviews | 94, 97; 65 for the engraved mark | Export, move, change units and format, import again: the same entry found in 50 of 50 cases; changed copies reported as changed, with the planted change; an altered manifest fails its signature; the signing key is nowhere on the drive or in the repository; nothing from the registry is committed |
| 101 | Recognizer throughput: segmentation of a mesh into faces in near-linear time, with a time budget for every model | S | 2, 25 | Results on every fixture unchanged; time measured from 10,000 to 200,000 triangles grows no faster than the size to the power 1.2; 100,000 triangles in under 5 s on the build machine |
| 102 | Held-out exam set: at least 40 problems with published keys from sources that were not used to build the calculation catalog, entered in our own words by an agent that may not edit the calculation code, frozen before any function is written for them | B enters, a second B re-keys from the source, L spot-checks | 28 | The two entries of every key agree or the problem is dropped; the set is frozen with hashes; the exam reports it separately from the first set and never pools the two |
| 103 | Second-author examples: for every calculation that no published key checks, a second worked example derived from first principles by an agent that did not write the function, with its derivation written out | S | 30 | Every such calculation has a second example or a recorded disagreement; each disagreement is settled by the lead with the arithmetic shown; the scoreboard prints how many calculations still rest on their author's example alone |
| 104 | Solvers call the tools: the benchmark solvers call the calculation catalog entries that the model calls, instead of the functions underneath, so that a published key checks the whole tool, argument mapping and unit labels included | B, S reviews | 27, 30 | Every solver that can be expressed through catalog entries is; the mutation test is run at the catalog level; the count of entries whose unit labels have no independent confirmation is printed and falls |
| 105 | Recognizer faults found during the speed work: a snap arm on a thin base, an open shell reported as a void, one deadline over the whole analysis, a speed test that does not depend on machine load | S | 101 | An arm 5, 8 and 12 mm wide is found on bases from 1.5 to 6 mm thick, on the floor of a box with 2 mm walls and in pairs, to the same accuracy as before, while ribs, brackets and pins on thin plates are still not arms; an open shell is never reported as a void; a small budget stops in whichever stage is running; every reference result that changes is listed with the reason |
| 106 | Snap-fit kinds beyond the straight cantilever: annular (ring) snaps, torsional snaps and arms on a curved wall, each with its strain, its mating force and its recognition on a part | S | 25, 103 | Each kind has a calculation with a hand derivation and a second-author example; the recognizer finds each on built parts and does not call a rib, a boss or a living hinge by its name; the review states which kind it found and which formula it used |

### M3 Trusted simulation

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 45 | Solver bridge on the Mac: mesh, input deck, run, parse results | B | 5 | Slender cantilever tip deflection within 1% of beam theory; reactions equal load |
| 46 | Verification suite and pedigree report (section 7.3) | S | 31, 45 | Rungs 1 to 3 pass; refinement and convergence index automated |
| 47 | Heat conduction, steady and transient; thermal stress and bow | B | 45 | Closed forms in 7.5 reproduced; the transient benchmark within 2% |
| 48 | Fast solvers in the app: beams and frames, voxel statics, finite-difference conduction | S | 46, 47 | Each graded against the reference tier on the closed-form table; explicit time steps respect the stability limit |
| 49 | Simulation assistant: proposes loads and supports, runs the hand check, writes the report | B | 36, 46 | Twenty reference parts: hand check within band or explained; singular stresses detected |
| 50 | Second solver, frequencies, buckling; then contact and plasticity | S | 46 | Two solvers within 3% on ten parts |

### M4 Master of the shop

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 51 | Shop profile format and the cutting model | B | 1 | Test vectors in 8.2 reproduced; profile validated on load; no shop values in the repository |
| 52 | Cutting data tables with citations | B | 34 | Every value has a source and a band; two-source agreement marked |
| 53 | Router checks with planted-defect sets | S | 37, 51 | Exact away from thresholds; controls clean |
| 54 | Toolpaths for profiles, pockets, drilling and engraving; tabs, skin, ordering | S | 53 | Ten reference parts produce paths that pass package 56 |
| 55 | Nesting on sheets with grain and spacing | B | 54 | Yield reported; no overlap; spacing respected |
| 56 | Machine code: dialects, interpreter, removal simulation, limit and power checks, independent interpreter | S | 54 | Remaining stock within tolerance of the target on ten parts; zero collisions; both interpreters agree on the path |
| 57 | Wood and sheet goods pack | B | 34, 51 | Calculations pass derived tests; properties cite the public handbook |
| 58 | Mould analysis I: pull direction, parting, undercuts and actions, draft and thickness maps | S | 25 | Exact on fixtures with planted undercuts; action type and travel correct |
| 59 | Mould analysis II: filling estimates, clamp, cooling, ejection, tool drivers | B | 58 | Derived checks pass; every estimate shows its band |
| 60 | Printing pack with slicer-backed checks | B | 25 | Agreement with the slicer on support and overhang for reference parts |
| 61 | Sheet-metal pack | B | 37 | Flat patterns match closed forms; planted defects found |
| 62 | Milling and turning pack: set-ups, access, reach | S | 37 | Set-up count correct on reference parts |
| 63 | Catalog verification campaign | B, L | 34, 35 | Each capability value has two sources or is marked unconfirmed; grades updated |
| 64 | Assembly checks and should-cost | B | 36, 39 | Cost within a stated band of public quotes for reference parts |

### M5 Designs parts

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 65 | Feature-program tools for the model; standard parts from tables | S | 27 | Every operation returns validity and measurements; invalid results are refused, not shown |
| 66 | Mesh hub: robust booleans, repair, 3MF and OBJ | B | 5 | Round trips preserve mass properties; boolean stress test has no failures |
| 67 | Implicit and voxel bodies with meshing | S | 66 | Distance and meshing error reported and within the set bound |
| 68 | Subdivision surfaces and conversion to spline patches | S | 66 | Limit surface matches reference evaluation; gaps at irregular points reported |
| 69 | Requirement-to-design workflow with part-class templates and trade study | B | 65 | A requirement produces a sized, valid solid for each template class |
| 70 | Drawings and product information out: views, dimensions, tolerances, STEP, DXF | S | 43 | Output re-read by package 43 matches what was written |
| 71 | Evidence pack generator | B | 30, 49 | Pack is complete and reproducible from its bundle hash |
| 72 | Design from a drawing or a scan | S | 43, 44, 65 | Reference drawings and scans reproduce their source solids within tolerance |
| 73 | Parasolid bridge (optional) | B | 5 | A file round-trips through the chosen bridge with mass properties preserved |
| 74 | Golden design tasks, each independently reviewed | L, S | 69 to 71 | Twenty tasks pass review with evidence packs |

### M6 Right-hand man

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 75 | Regulation store, trigger engine, questionnaire, flag wording | B | 34 | A trigger cannot be enabled without a stored, dated passage |
| 76 | The first twenty triggers, each confirmed against collected text | B, L | 75 | Citations resolve; assumed inputs shown on every flag |
| 77 | Geometric compliance tests (section 10.3) | S | 76 | Cylinder-fit exact on planted parts at all orientations; other tests match hand calculation |
| 78 | Shipping and packaging pack | B | 75 | Carrier values stored with dates; calculations pass derived tests |
| 79 | Hazard checklist and risk table | B | 40 | Table produced for every golden task; reviewed |
| 80 | Compliance scoreboard from recall records | B | 23, 76 | Hit rate and false alarms recorded on a held-out set |

### M7 The whole range

| # | Package | Who | Done when (each) |
|---|---|---|---|
| 81 | Structures | B, S reviews | At least 30 keyed problems from open course material pass; rules cite sources; pack has its own scoreboard |
| 82 | Thermal and fluids | B, S reviews | Same |
| 83 | Materials and processing | B, S reviews | Same |
| 84 | Electrical and electronics | B, S reviews | Same |
| 85 | Controls, software and firmware | B, S reviews | Same |
| 86 | Chemical and process | B, S reviews | Same |
| 87 | Aerospace | B, S reviews | Same |
| 88 | Mechanisms and dynamics solver | S | Closed-form mechanisms reproduced; energy conserved in free motion |
| 89 | Engines and vehicles | S | Published engine quantities reproduced; engine failure records added to the retrodiction board |
| 90 | Human factors and safety | B | Same as 81 |
| 91 | Metrology and inspection | B | Same as 81 |

### M8 Grows

| # | Package | Who | Needs | Done when |
|---|---|---|---|---|
| 92 | Transcript recorder and dataset builder with grouped splits and a frozen test set | B | 28 | No test item or variant of one appears in training; hashes recorded |
| 93 | Fine-tune run and evaluation with the stop rule | B, L | 92 | Result recorded whichever way it goes |
| 94 | Owner profile and private inbox | B | 23 | Private items are searchable and never leave the drive; nothing from them is written to the repository |
| 95 | Owner acceptance tasks | L | 74 | Twenty-five tasks agreed and run |
| 96 | Calibration from builds (with packages 19 and 20) | B, S reviews | 94 | Predictions and measurements paired; shop values replace catalog values where data allows |

### Order of work

1. Now: finish 13, 23, 24 and the sources register; review them.
2. Then M1 (27 to 32) and collector hardening (33). Package 94 can start as soon as the drive exists.
3. Then three streams side by side: understanding (34 to 44 and 97 to 101), simulation (45 to 50), the router and wood packs (51 to 57). Package 97 needs nothing that is not built, so it starts first; the counts in the bundle (99) and the recognizer's speed (101) should be right before the real crawl is analysed. Package 101 is built: segmentation and recognition now grow about linearly with size (they took 7 s at 30,000 triangles and grew with the square of the size), and ingestion takes models up to 200,000 triangles within its 30 s limit.
4. Then moulding and the other process packs (58 to 64), the compliance radar (75 to 80), and forward design (65 to 74).
5. Then breadth (81 to 91) in the order the owner's work calls for, and the growth experiments (92, 93, 95, 96).

### Status of packages 27 onward

Packages 1 to 26 are tracked in `design-reviewer-plan.md`. A package not listed here has not started.

| # | Package | State |
|---|---|---|
| 27 | Tool server | Built, lead-checked and independently reviewed: 13 tools and 201 calculations; about 100 worked examples re-derived by the reviewer with no wrong unit label found. The review found that the boundary let wrong inputs through: a temperature difference given in kelvin or Fahrenheit was converted as an absolute temperature (a sign error and a factor of 4.5 in a thermal stress), negative lengths and moduli gave finite answers, a crafted STL passed the triangle limit and held the server for minutes, and a file could be swapped for a link between the check and the read. All are fixed and the lead drove the real server again each time: the crafted file is refused in 17 ms; a review runs in a child process with a time limit while the other tools keep answering; every numeric argument now declares its range (615 arguments, 115 of them left open with a stated reason) and a value outside it is refused with the range in the message; a temperature difference has its own unit, so a thermal stress reads -120 MPa for 50 K, 50 delta_K, 50 delta_degC and 90 delta_degF and refuses degC and degF; counts have a unit. The description of a calculation now lists each argument's allowed range and each result's grade, and an unexpanded data-folder setting falls back to the default folder with a warning instead of creating a folder of that name; the lead drove the real server and saw both. A part review passes a time budget to the recognizer. An STL is now reviewed on its triangle mesh, with no solid built, up to 200,000 triangles (it was refused above 5,000 because the file went through the app's import path, which builds a face per triangle). The lead drove the real server: a 300,020-triangle file is refused with its count and the limit, a 198,952-triangle file is reviewed in 2.7 s on the loaded machine, and one snap-arm part gives the same features and the same eight findings as an STL and as a STEP file, with the root strain the hand calculation gives (1.875% against 1.8% permissible for ABS) |
| 28 | Model clients and the agent exam | Built and lead-checked; not yet run against a real model (no login or key exists on the build machine). 55 frozen problems: published key, passing, not suspect. Three clients: Claude Code in print mode on the subscription, the API, and any OpenAI-compatible server for a local model. The model is offered eight calculation tools and nothing else, works in an empty folder, and is shown no problem id; the keys stay with the grader. The client follows the flags that the installed Claude Code (2.1.347) lists in its help; that version has no turn-limit flag, so the time limit is the bound. The result fields are assumptions until the first run on the Mac. Independently reviewed: a right answer to a temperature-difference question given in kelvin was marked as a unit error; the parser graded a draft instead of the final answer; old results were reused after the exam changed; and the with-tools advantage is measured on problems the tools were built for, so it is an upper bound, not an estimate for unseen problems. All of these are fixed and the lead re-ran the reviewer's fifteen grader attacks: each now comes out right (kelvin, Celsius or Fahrenheit given for a temperature rise is read as a difference; the last answer in a reply is the one graded; an answer exactly on the tolerance edge passes; a result line carries the hash of its problem and is not reused after the problem changes; a refusal or a cut-off reply is recorded as no answer and never graded). The command can already run a second, held-out set and reports it separately; the set itself is package 102. The reply now ends with a marker line followed by one answer object: the first object after the last marker is graded and anything after it is ignored; without the marker, candidates that disagree give no answer, and so does one quantity given twice with different values. Unit spellings are read (N·m, Nm, °C, µm, mm², percent) while a unit of another dimension is still an error. Lead probes, 46 cases on a clean copy: 45 came out as intended and one gave a pass that was not one (a full answer followed by a partial correction with another value, no marker); it is fixed, each ask now being decided on its own over every candidate that names it, and the lead re-ran the probe. A third reviewer sent 45 further replies: none raised a score, but right answers in common forms were lost (the marker line in title case, prose or LaTeX between the marker and the object, a trailing comma, spellings such as inches, lb for pound-force and MPa m^1/2). These are now read. Still no answer by design: no marker and two differing values, a number with its unit inside the text, a table or prose only; and a lower-case prefix (mpa) is still a unit error. The lead re-ran its 46 probes on a clean copy: no wrong answer passes |
| 29 | Runbook and the `doctor` command | Built and lead-checked: `npm run doctor` reports what the machine has and lacks (58 tests), and `docs/runbook.md` gives the steps for the Mac; the lead read it in full and ran the commands it quotes that can run here. Nothing in it has been run on a Mac |
| 30, 32 | Grades, property tests and the scoreboard command | Built and lead-checked: `npm run scoreboard` prints one page of derived figures and exits non-zero when a built board is red. Independently reviewed by mutation: every function's result was changed by 7% and the benchmark run again, 627 runs. Of the 110 functions graded V2, 107 are really constrained by a published key and 3 are not; 13 result fields across 10 functions are checked by no key. The grade was being granted by reachability, which one line of dead code could fake with the page still green. The closed-form board trusted stored numbers instead of recomputing them. The property checks cannot catch a wrong coefficient or a metre-for-millimetre label, and 58 calculations (29%) rest only on their author's own example. Fixed, and lead-checked on a clean copy: V2 comes only from stored mutation evidence for the entry's own function, per result (section 2), and stale evidence fails the tests. Calculations at V2 fell from 110 to 99 (102 at V1), and the twelve results the reviewer named are V1. The scoreboard recomputes what it prints, re-runs the derivation script and has a third verdict for a check that could not run. A calculation that always returns a non-number now fails the boundary check (it passed before). The page says what the property checks cannot catch and how many entries have a unit label confirmed independently (39 of 201). The exam-integrity test compares values after unit conversion at each ask's tolerance and scans the entry text. One consequence is now in plain sight: no reference problem fails when the snap-fit strain formula is wrong, because the reference solver computes the thickness with its own formula, so that entry's flag fell from plan-reference to none; package 104 starts there. Second review of that round: the reviewer re-ran the mutations for all 157 results graded V2 and each grade holds (313 of 314 runs fail on a numeric comparison with a published key; one fails only because the solver then returns nothing, which will no longer count); stale evidence turns the page red for a changed constant, answer, solver or mapping. It also found that an evidence file forged by hand with its hash recomputed was accepted with the page green, that the hash did not cover the data files, that the unit-label count overstated, and that the exam-integrity test missed answers placed in a summary without a given, in example arguments and in lists of values. Fourth round, committed: the evidence is derived again in full on every check and must equal the committed file byte for byte; a mutant counts only when the solver still returns a number and that number misses the key; the hash covers every file of the calculation code; the page splits the unit labels by what confirms them (19 entries through a solver that a passing published-key problem runs, 4 through reference problems only, 16 only in step with a solver nothing runs, 162 unconfirmed); the integrity test scans every served field and the material and process data. Lead check on a clean copy: with kills forged for two functions the check fails and the page is red (its summary line still printed the forged count beside the sentence that no grade above V1 is shown, which is to be corrected); the honest page reads V1 103, V2 98. The snap-fit and fit reference problems now run through the catalog functions, so the snap-fit strain entry is constrained by its reference problem again. Third review: the reviewer's own mutation harness, with a fresh process for each mutant, reproduced the committed evidence exactly for 64 functions and result fields in both directions; the 8-second check really runs 814 mutants at 7% and 332 at larger factors, in long-lived workers, with no cache and no subset; eight forged files were all rejected. It also found that two readers still took grades from the file on its hash alone (the grades the tool server shows a model, and the counts printed on a red page); that a rule the builder had added on its own, that only numbers with three or more significant figures identify a problem, let a verbatim copy of 16 of the 55 exam items into the catalog unnoticed; that 74 of the 98 V2 entries rest on one published problem at one operating point, which the page did not say; and that the unit-label count credits a whole entry where only some of its labels meet a key. Fifth round, committed and lead-checked on a clean copy: every grade above V1 comes from evidence re-derived in the running process. With a kill forged for one function and the hash left valid, the check fails, the page is red and prints V1 201, V2 0, and the tool server gives V1 with the reason for the forged entry and for an honest one; with the honest file the first grade request takes about 4 s and the page reads V1 103, V2 98. The page now says that 74 of the 98 rest on a single published problem and what the 7% check does not cover. Unit labels are counted one by one: of 905 labels, 219 are declared the same by a solver and 98 of those are passed through by a passing published-key problem; only 5 entries have every label confirmed that way. The integrity rule is replaced by one on the combination of values, scans both exam sets and tests itself with planted copies (every full copy of the 100 items is flagged; answers alone 88 of 100; givens alone 92 of 100). Its first run on the held-out set gave 118 hits, which the lead judged: none is a copy; all come from reading a bare number in a text as any unit of a dimension (a 3.28 mm thickness read as 3.28 kip), so the rule is being narrowed and not the list allowed. Sixth round, committed and lead-checked on a clean copy of 2a5bd96: a number in a text is now compared only in the unit written beside it, or as written in the item's own unit, and the hits fall from 118 to 7 on the held-out set and from 62 to 23 on the published set, with every full planted copy still flagged. The lead judged the 7: none is a copy (1/√2 as a section ratio and as a damping ratio; a production quantity of 20,000 against a stress ratio of 20,001). A sentence that copies an item whose numbers are all short and unitless would not be found (3 of 55 published items, none held-out); this is stated on the page, not cured. The second-author examples of package 103 are in the tests and on the page. Process rule from here on: the agent that maintains the integrity scan sees held-out values in its output and therefore edits no calculation, solver or catalog entry (in round 6 one builder did both; its changes to the calculations were the lead's five rulings of package 103 and nothing else). Seventh round, small, committed (82138a5): the judged list and the blind-spot line are on the page. A fresh independent review of rounds 5 to 7 attacked the layer and found it not yet fit to be relied on as a statement that a V2 result is right. What holds: the evidence file cannot be forged by hand (14 attacks, all caught). What does not: (1) a V2 grade can be produced by editing data, because a problem's key counts as published by default and nothing checks that its source exists (deleting one line and flipping one word turned a plan-reference check into V2 on a green page; so did an invented problem); (2) V2 says less than it seems: it tests one operating point, and of 25 V2 calculations given one realistic fault each, a published problem caught 4, the author's example or a property check 6 more, and 15 survived (lost signs, a diameter used as a radius, untested branches); 74 of the 98 V2 calculations rest on a single problem; (3) a wrong unit label on a V2 entry passes every check; (4) the exam-integrity lines on the page were typed, not run, and the scan does not read the solvers, the tool descriptions or the seed rules; (5) the closed-form board trusted the exit code of an interpreter that an environment variable can replace; (6) the tool server serves the typed word `keyed` even when the page is red; (7) a ruling on a second-author case hid any error in the exact taper constants; (8) two commands never return when one problem fails; (9) the exam grader passes 2 of 14 wrong answer forms and fails 16 of 47 right ones (unit spellings); (10) the scan finds a full copy but misses an item's answers when they are converted (about a third) or scaled by 1000 (all); (11) several lines on the page claim more than was shown. Not checked by the reviewer: whether the published keys match their source documents. Lead's rulings, built in round 8 (commits 4518152 and 2a415b7): the origin of a key is stated in every file, and a published key needs a source that can be fetched; a manifest holds a hash of every published problem and its audit state, and V2 is given only where an auditor that did not enter the problems has confirmed the key against the source document (that audit is done: all 58 keys equal the numbers their source documents print, one of them by evaluating the source's own equation where the print dropped a decimal point; three copy an error of the source itself, were already marked suspect and stay excluded; five more sources have slips that stay inside the tolerance. Until the result is imported the page shows no V2 at all, which is the honest state); the served grade and the word `keyed` are derived, never typed; the scan runs on the page, reads everything a model can read, and prints what it finds and misses for eleven kinds of copy; the closed-form board compares the numbers itself; a ruling states the value it allows; nothing hangs; the page says exactly what V2 certifies (one operating point, an error of 7% there) and what it does not; the grader reads the last answer and the common unit spellings; the scaling property resamples inside the declared ranges. Next rounds: solvers call the catalog entries, so that a fault is planted where the model would meet it (package 104); a fault per argument and per branch; second-author examples for the V2 calculations too; the unit labels exercised through the catalog. Round 8 as built, lead-checked on a clean copy: the page is GREEN and reads calculations (220) V1 122, V2 98, with the audit imported (58 keys confirmed, three of them suspect and unused); it now states what V2 certifies (one operating point, an error of 7% there, both directions) and what it does not, how many V2 entries rest on a single problem (74 of 98), and a table of twelve kinds of planted copy with what the integrity scan finds and misses (weakest: values converted to other units with no unit written, 9 of 55). The lead ran eight of the reviewer's forgeries again on the new head and every one now ends RED or refused: a forged judgement, a fake interpreter for the closed-form table, a plan-reference key passed off as published, an invented problem, the typed grade word flipped, a wrong constant in a calculation, a private problem file, and a failing problem that used to hang the evidence step. The reviewer's second pass follows. Package 104 is specified by the proof builder (39 solvers map one to one onto catalog entries, 35 are chains, one keeps a small remainder, none is out of reach); its estimate is that V2 falls from 98 to about 80 when a grade also requires every prefixed unit label and every branch to be killed, and the lead has ruled that it must. Step 0 is built (b49f431) and lead-checked on a clean copy (type check clean, evidence fresh, page GREEN with calculations V1 122, V2 98 unchanged, the eleven test files concerned pass): one boundary function now serves the tool `calc_run` and the solvers; a solver of the new kind receives each given as value and unit in the problem's own unit and returns results that carry the entry's units; lists and objects are converted per element and per field, and every such argument of the catalog declares its units. The same commit records the one integrity-scan hit of the catalog step as a coincidence judged by the lead (declared limits of 1 and 2 against an unrelated exam item). The lead found one gap in the runner: a solver of the new kind that returns a bare number would take its unit from the problem's pick instead of from the entry; closing it is part of the first conversion step. A builder is converting the solvers in four steps (ten, then about twenty, fifteen and twenty), each inside one hold of the lock with the evidence regenerated. A process rule learned on the way: on a shared branch a local commit is pushed by whoever pushes next, so a change to a calculation is committed only together with its regenerated evidence, inside the same hold of the lock |
| 31 | Closed-form reference table | Done, lead-checked and independently reviewed: 62 cases, each derived in a script that does not use the project's functions; 18 formulas checked by the lead; 27 more re-derived by the reviewer with its own numerical routines, every output agreeing, no wrong value or unit found. Of the 249 outputs 129 have no second route, and some second routes repeat the same algebra; the table will say which (fix round running). Sources are named from memory and still to be attached |
| 33 | Collector hardening | Built and lead-checked (151 tests run; denylist read). Tested against the local fixture server only. Independently reviewed: nine findings, among them a private-address check that compares spellings and never resolves names, a Crawl-delay with no upper limit (a hostile robots.txt could stall the run or, past the timer limit, make it hammer the host), a full disk crashing the run, and passwords in addresses reaching the log. All nine are fixed; the lead re-ran the reviewer's attacks and each is now refused. Stated limits: the private-address check is off when a proxy resolves the names, and an address that changes between the check and the connection is not caught |
| 97 | Shape keys and confirmation | Built by the specialist; independent review running. Author's results on 200 generated solids: 23 of 24 tests pass, and the one left failing is left honestly. Of 600 coarse meshes six fail, all at the coarsest chord (0.2 mm): four nearly symmetric parts end as not determined, one is called changed at 1% over the tolerance, and two spheres whose radii differ by 0.1 mm are called identical within 0.3 mm, which is true of those meshes and wrong of the parts. Otherwise: no moved copy missed or left unconfirmed in 4,000; no pair identical among 19,900 pairs of different solids; every planted change reported as changed, with its size within 6% of the analytic value; mirror images and scaled copies all right, the inch and millimetre factors named. Two faults found by the long run are fixed (a nearly square plate matched at a quarter turn; coarsely meshed symmetric parts called opposite-hand, now reported as hand not determined when both fits lie within two tolerances). Lead hand check on a clean copy, 40 cases: six moved and rotated copies identical within 0.00003 mm; a mirrored copy of a part with no mirror plane reported as opposite hand, and of a part with one as identical; copies at 25.4, 1/25.4 and 1000 times reported as the same shape with the unit error named; a hole moved 0.1 mm, enlarged by 0.2 mm, deepened 0.5 mm, added or removed each reported as changed with the planted size (0.0999 for 0.1); a hole moved 0.001 mm reported identical within 0.0009 mm, which is below the 0.004 mm confirmation tolerance although the exact keys differ; no pair among seven different parts matched; an STL of the part found by lookup and reported identical within its chord error, and an STL of a changed copy reported as changed; changed copies keep the Family hash unless a face is added, and lie 10 to 1,000 times nearer in Likeness than other parts; bad meshes refused with a reason. The lead repeated the 40 cases on the last commit with the same results. Questions given to the reviewer: the word identical where the exact keys differ or the meshes are too coarse to tell; a margin of only 5 to 13% between the largest difference and the tolerance for coarse meshes; changed copies are not found by key lookup, only by Family and Likeness; and faces of kinds the fixtures lack (cones, tori, splines). Independent review, with its own parts and scripts: not fit yet to feed the counts or the ownership check. The package's own tests reproduce (0 wrong matches among 19,900 pairs), but on other parts: 32 of 45 moved copies of thin sheets with holes are called changed, with a false 3 mm difference at the hole, because the chosen pose is wrong for flat parts; the word identical is printed where the files cannot tell parts apart (STL prisms of 11, 12 and 13 sides, 0.9 mm apart; spheres 0.1 mm apart at a coarse chord); planted 0.1 mm changes are reported as 0.7 to 9 mm; true copies just over the tolerance are called changed; a plate made 0.02 mm thicker is called different; a revolved torus and a small loft are refused; and a copy scaled by 1.001 is never called scaled. The lead reproduced the sheet and prism results and ruled. Identical is said only of two exact solids whose exact keys agree; a mesh that fits is the same within a stated resolution, with the sentence that a mesh this coarse cannot tell apart parts closer than that, and a test on parts with known differences checks that the stated resolution is never smaller than the true difference; two exact solids that fit but whose keys differ are changed, below the comparison tolerance. A moved copy must be the same part whatever its proportions; the reported difference of a changed copy must be within 10% of the planted one or be given as a lower bound; between one and two tolerances with 99% of the surface coinciding the answer is not determined; different means that more than half the surface is off and somewhere by more than 1% of the size; a uniform scale that explains the difference is reported as a scale. A shape match says that the geometry agrees and nothing about who made it: no text may say that a part is the owner's on a shape match alone. The fix round is built (commits 5d6ace9 and 647c491) and lead-checked on a clean copy with the lead's own cases: moved copies, the mirror image, unit scales, a hole moved by 0.1, 0.01 and 0.001 mm (the last reported as a change below the comparison tolerance), a diameter, a blind depth, a hole added or removed, a thin sheet and a rod in any pose, the part against its own STL and against STLs of changed copies; no wrong match in 21 pairs of different parts. Author's figures: of 200 moved copies none missed; 200 thin plates and rods all identical (25 were wrong before); a planted change reported within 10% in 300 of 300; of 600 STL copies every true copy called the same. One class fails the lead's check: a change over the whole surface (a plate made thicker, a rod made larger in diameter) is called changed, but its size is given as "at least 0 mm" and the alignment found is worse than the obvious one. Ruled for a short follow-up, in progress: a lower bound from the smallest width and the diameter (neither can differ by more than twice the distance between the surfaces, so the bound is exact for a uniform thickening), an upper bound from a fit of the whole surface, a sentence that names what changed in terms that do not depend on placement (smallest width 6.000 to 6.500 mm), and no bound printed unless it is above the tolerance. Built (9811baf): the lower bound is half the larger change of hull diameter or smallest width, less the stated accuracies; the upper bound comes from a fit of the whole surface; all 28 of 300 planted changes that are not reported as a plain change have one reason, a hand that cannot be decided on a nearly mirror-symmetric body; and matches against the collection have wording of their own with no word about ownership. The lead's probe on a clean copy reads 0.25 mm for the plate thickened from 6 to 6.5 mm and 0.05 mm for the sheet and the rod, and found one defect that the specialist also names: a sentence that gives the difference as 0.250 mm still ends with a largest difference of 0.500 mm from the other alignment. The long tests take 8 to 17 minutes and need a short default run. The reviewer's second pass is running |
| 98 | Standard sizes and feature keys | Closed as fit to feed the counts for exact solids (the lead's verdict is at the end of this entry). Built, lead-checked and independently reviewed twice; second fix round committed and lead-checked (89 callouts and 36 holes of the lead's own: every callout read sensibly except a clearance note for a #10 screw, which loses its size; a note that disagrees with the diameter shows both readings; a clearance or two-thread note pins nothing); third review done and third fix round in progress (at the end of this entry). 130 threads by formula, drills, tap drills, clearances, heads, pins, stock and cutters, and a ranked list of candidates for a hole diameter. The lead compared 325 values with a list written independently beforehand and re-derived every thread row: no disagreement in drills, pitches, tap drills, metric clearances, metric heads, stress areas or gauges. First review: the typed tables (grade V0) had wrong rows (inch socket-head key sizes one size too large from #4 to #10; two published inch clearance charts mixed under one set of names, which ranked a 5.1 mm hole as a #10 clearance hole ahead of a 1/4-20 tap drill when the two are the same drill); the reader of thread notes joined digits across a space ("M3 6H" read as M36); the package's tests compared the tables with a list by the same author; the data file had never been committed because an ignore rule matched its folder. First fix round, verified by the reviewer: the clearance charts are separate series with a status on every row, the socket keys are right, the 5.1 mm hole reports a tie and says what would separate the two, bad inputs are refused, the lead's list is a test, and the reviewer's five planted errors are caught. Second review: a screw-clearance callout ("CLEARANCE FOR 1/4-20 SHCS") or a note naming two threads is still read as a tapped hole and reported at 0.99; a decimal comma is misread; `1/4"-20` written with the inch mark is refused; the guessed prior gives a fine pitch the weight of the coarse one and favours inch sizes; and six of eight new planted errors, in tables no second list covers (pins, washers, inch nuts, collets) or in rows marked disputed, were not caught. These are in the second fix round, and a list for the uncovered tables has been written by an agent that had not seen the package. Where that list and the lead's both give a value (249 values) they agree, except in 15 cells of the ASME inch clearance table, which are therefore disputed; both give 2.0, 2.1 and 2.2 mm for the ISO 273 M1.8 row where the package has 1.9, 2.0 and 2.1, so that row is disputed too. The printed confidence holds only for holes drawn from the model itself: with holes cut 0.03 mm oversize the top answers were right 23% of the time against a stated 98%; this is now said in the output, not cured. With a cap of 12 candidates the true size is among them in 97.9% of trials at 0.05 mm noise and 90.0% at 0.1 mm. No table is confirmed against a source yet, so all stay V0. Third review: all eight wrong confident note readings are fixed and bad input is refused, but the verdict is that the package is not yet fit to feed the counts. A misread note can still put a wrong thread at 0.99 (the step that strips counts such as 2X also eats a pitch, so "M8 X 1 X 12" is read as M8x1.25, and a note settles a thread that lies four standard deviations from the measurement); an exactly typed diameter counts for nothing, so a hole of 2.7000 mm goes to the #36 drill at 2.7051 mm on the guessed prior alone; a size whose only thread is extra-fine inherits the whole prior of its size; disputed cells were dropped, so an ASME loose-fit hole is reported as a drill; and 15 of 23 newly planted single-value errors pass, all in columns that no second list covers. Lead decision for the third fix round: the counts take no probability from this package. Each hole yields a count key that records what is observed (section 9.7); a note is evidence of finite weight and a measurement that contradicts it gives a conflict, not a settled thread; exact solids and meshes get a likelihood with a component at the nominal value; disputed cells stay in as flagged candidates. An author who has not seen the package extended the second list to the unchecked columns (974 values). Third fix round, built and lead-checked on a clean copy (213 tests in six files): the count key behaves as designed (a hole of exactly 2.7 mm is the size 2.7 mm, listed as an M2.5 fine clearance or a 2.7 mm drill, and no longer handed to #6-32; 5.105 mm is the #7 drill with its three possible roles; the same hole with 0.002 mm of noise is ambiguous between 5.1 mm and #7; a mesh at 0.02 mm and a measured part give no size); of 26,001 exact diameters from 0.5 to 26.5 mm in steps of 0.001 mm, 1,284 are a standard size, 14 ambiguous and the rest off-size. A note has a weight of 50 and "M8 X 1 X 12" is read as M8x1 to a depth of 12. The extension list: 626 values compared, 607 agree exactly, 2 to rounding, 17 disagree and are now disputed cells with both values; of 1,419 values the package holds, 1,060 have at least one independent second value and 359 have none (fractional and metric drill diameters, three stress-area columns); all 23 errors the reviewer had planted are now caught. The lists exposed two package errors: galvanised gauges 27 to 30 were one gauge off (two lists and supplier pages agree on 0.0202, 0.0187, 0.0172 and 0.0157 in), and the rule for a metric tap drill without a chart value rounded 12.75 down where published charts give 12.8. Lead rulings for a fourth round, in progress: a note whose diameter is near but not at a size of its thread (6.75 mm with an M8x1.25 note, 5.1 mm with a 1/4-20 note) is reported as near and probable, not as a conflict, and is never settled; "M6 DOWEL", "M6 WASHER" and "M6 NUT" are not thread notes; the tap-drill rule becomes the nearest step with a tie going to the even step, the pattern of all seven published cells of that form; corrections are recorded as corrections, with the old value, and nothing else is resolved. Fourth round built (commit ec84df1, 242 tests in seven files) and lead-checked: 6.75 mm with an M8x1.25 note is now near and M8x1.25 leads at 0.90; 5.02 mm with an M6 note is near at 0.975 with an off-size count key; the hardware words are no longer threads; five corrections are recorded (four gauges and the M14x1.25 tap drill, 12.7 to 12.8 mm); 29 of 29 planted errors are caught. Fourth independent review: fit for counting exact CAD solids, not yet meshes; the printed probabilities are fit to show as a labelled guess. Every earlier wrong reading is fixed and the calibration is right on the model's own mix (top answers stated at 0.978 and right 0.978 of the time). What it found: a mesh may state a spread of zero, yet a faceted hole reads off by an amount no spread describes (holes 0.015 mm undersize: 68.5% of size keys right; 0.03 mm: 24% of all holes given a wrong standard size); a hole of no standard size lands on one by chance (2.4% for exact solids, 19 to 26% for meshes); a diameter typed to two decimals in mm or three in inches can land on another standard size (20 and 58 of 511 nominal sizes); "the note confirms" was printed for readings the identification itself called unsettled; five of 63 new callouts were read wrongly with confidence (a countersunk tapped hole read as a screw clearance, weld nuts read as tapped holes, a left-hand mark after a comma lost, a quantity in brackets read as part of the size); the coverage printout listed rows of other thread series as missing; 5 of 30 newly planted errors pass, all in rows no second list holds. Lead rulings for a fifth round, built (commit 909e785): a mesh diameter is counted only with a stated bound on its systematic error, and the tolerance becomes three spreads plus that bound; every size key states the width of its window, so that the counts can allow for chance matches; a size key lists the other sizes that land on it when rounded; "the note names M6x1; this diameter is its tap drill" replaces "confirms" unless the reading is settled; the note reader is corrected for the five families; counterbore diameters become roles; and the ISO 273 M1.8 row is corrected to 2.0, 2.1 and 2.2 mm, on which two independent lists, the reviewer and a published chart agree (the text of the standard itself was not read). Thread-forming and wire-insert tap drills and drills in 0.05 mm steps are stated as not covered. The lead ran the fifth round on a clean copy, with the reviewer's own scripts: the 264 standards tests pass; a mesh diameter without a stated bound is not counted; every size key prints its window and the sizes that round onto it; the corrected M1.8 row reads as ruled; of the reviewer's 82 callouts four still differ from what the reviewer expected and all four are as ruled (M30x2 is a listed thread; a tapped hole with a reamed second feature stays a thread and says that the second feature was not read; a rivet nut and a clinch nut are hardware, not a thread in the hole). The reviewer counts 20 and 58 nominal sizes that another size rounds onto; the builder's count over a wider list is 25 and 54. Lead's verdict: fit to feed the counts for exact solids, and for meshes only with a stated bound on the systematic error; no fifth review pass |
| 99 | Sightings and honest counts | The estimator is built by the specialist and independently reviewed twice: it may be wired into ingestion on four conditions, none about the statistics, and a fourth round has met them in the estimator (at the end of this entry). The figure is the mean over origins of each origin's share of designs that hold the key. The interval is a Wilson interval on an effective sample size corrected for alike designs within an origin, and Woodruff's interval for a percentile; the bootstrap over origins that this plan first named held the truth in only 66 to 89% of collections for tail percentiles at 30 origins, so it is kept as an option and is not the default. The specialist's simulation, with all five biases planted: for shares of 0.2 and above the stated 95% intervals hold the truth in 94 to 99% of 1,000 collections while the raw sighting count is wrong by up to 45 times. For a rare key (share 0.02) with one always-collected origin that holds it they fail: 71 to 92% up to 100 origins, because one origin can move a share by about one over the number of origins. Lead decision: no higher threshold and no footnote; the reported interval becomes the union of the intervals with any one origin left out, so that it holds when one origin is unrepresentative. That is built: every one of 108 simulated cases now holds the truth in at least 95.8% of collections (specialist's figures), at the cost of intervals 6 to 29% wider in an honest collection; with two unrepresentative origins and a rare key it still fails (80 to 91%), and the returned sentence says the interval allows for one such origin, not several. The lead re-derived the worked four-origin example by hand (interval 0.080 to 0.982) and ran the tests on a clean copy. Independent review, with its own implementation and generator: the formulas are what they claim (its figures agree to 3e-14) and one flooding origin is covered, but the guard assumes that origins are distinct and were not found through the key. One author under three names lowers the coverage to 44% at 30 origins, and under five names to zero; ten origins in a hundred that entered through a search for the key lower it to 77%; rare keys held all-or-nothing by origins are covered about 90% of the time, not 95.8%, because the Wilson lower end is too high for one or two positive origins; above 200 origins a shortcut gave percentile intervals narrower than the exact union; the bundle rows did not say which method or level produced them; and removing the percentile union failed no test. Third round, in progress: origins can be linked into groups that leave the count together, an origin that entered through a search for a key is left out of that key's figure, the interval becomes the Korn-Graubard one with the true share swept in the simulation, the union is exact at every size, the rows describe themselves, and each of the reviewer's mutations gets a fast test. Third round built (commit 2962e4f) and lead-checked on a clean copy: 48 tests pass, and a hand example of six origins agrees with the estimator in every figure: the average over origins 0.4722 where the pooled share would be 0.5625, 4 of 6 origins using the key, an origin of ten designs that entered through a search for the key left out, two origins linked as one author voting once (0.3667), a catalogue counted as listing and not as use, six origins refused under the default thresholds, and the Korn-Graubard interval with its leave-one-origin-out union (0.0173 to 0.9755) reproduced by an independent computation. The specialist's own figures for the third round: the lowest coverage in a sweep of 252 cases (14 true shares from 0.002 to 0.98, three degrees of likeness within an origin, 10 to 100 origins, honest and flooded) is 0.964; one author under three unlinked names still lowers it to 0.77 at 30 origins, and linking restores 0.99; origins that entered through a search for the key leave it at 0.997 once recorded as such, where unrecorded they gave 0.84 (10 of 100 origins) and 0.33 (20); an honest collection pays intervals about 13% wider for the leave-one-out guard; each of nine planted faults fails a test. The sweep found one fault of its own (a share a rounding error from 0 or 1 threw), fixed in fea7f48, where the lead's hand example still agrees in every figure. What rests on simulation alone is said in the code: the thresholds of 30 designs and 10 origins, and the behaviour at shares of 0 and 1. The reviewer's second pass used its own simulator (246 cells of 1,000 collections each): no cell is below 0.95 and the lowest, 0.964, is the cell the author found; the Korn-Graubard and Clopper-Pearson figures agree with an independent computation to 6e-10 and 7e-9; planted faults in the statistics are caught by the oracle tests alone. The four conditions. An origin has one entry route, so an origin found both by browsing and by a search for the key must be recorded as one of them, and recorded as the search it drags the figure down (coverage 0.852 when 30% of the browsed holders are so recorded): an origin gets a set of routes and is left out only when every route into it was a search. A group id equal to another origin's name silently merged that origin: group ids get their own namespace. The advice to group a repost site with its source cannot work for a site that reposts several authors: a repost is folded into the original design upstream, and the advice goes. No figure is published before the possible same-author pairs have been looked at: every figure and row will carry the number of pairs not yet reviewed. The fourth round (a builder; checked by running the reviewer's attack script again) is in progress. The reviewer's advice on chance matches is adopted for the wiring: chance matches are counted in designs and origins, not in sightings (for a design with n off-size holes, 1 - exp(-density x window x n)); the density of off-size holes is taken from bands on both sides of each window, by source class, unit system and file format; the figure is reported as it is and only the lower end of its interval is widened, to (lo - f)/(1 - f) with f an upper bound on the chance share; keys read from meshes are a stratum of their own or need corroboration; a size that another rounds onto keeps its literal key, carries the flag, and is offered beside the figure for the two keys together; inch and metric origins stay in separate strata. Round 4 is built (commit d36d13e) and lead-checked on a clean copy: an origin carries all its entry routes and is left out as reached by a search only when every route is a search (the lead's cases: browsing plus a search gives the same figure as browsing alone; a search alone leaves its 8 designs out; an origin with no route is refused); voting units cannot collide (a group named like an origin stays its own unit); likely repost sites are reported; same-author links stay open until reviewed, and each figure carries the number of open links, which the wiring must use as a gate before anything is published; the lead's six-origin hand example of round 3 is unchanged in every figure; 67 tests pass. The wiring is specified by the estimator's author: eleven tables; the origin is the account, not the repository; a size key is spelled by its nominal diameter; each collector records how it reached a file; a figure is withheld while same-author links are open. The lead ruled its ten open questions: holes read from meshes are not counted in the first version; STEP holes are counted only if a planted-hole test shows the recogniser reads diameters to 0.0005 mm; no frequency for whole parts yet. Round 5 (commit 7e75003), lead-checked by hand arithmetic: a hole of no standard size can fall inside a size's window by chance, so the lower end of each interval is widened by the measured density of such holes beside that size (4 of them in the bands among 90 give 0.0856 per mm; a design with 10 shows the key by chance with probability 0.0026; the estimate and the upper end do not move); and a fork's file counts under whoever made it, not under the fork's owner (twenty unchanged forks leave a figure at 1/11 instead of raising it to 0.69). The lead found the fork rule still open to stale forks: a fork made before its parent revised a part would count the old revision as its owner's own. That is closed (commit dbfff9d) with the host's comparison of fork and parent: a fork with no commit of its own adds nothing, an old revision carried only by stale forks counts nothing, and where the comparison is missing the copies within one fork network are folded so that at most one origin is added (twenty stale forks leave a figure at exactly 1/10; without the rule it would read 0.7). The planted-hole test passes on the lead's copy, so holes from STEP files are counted. The wiring is built (commits 928a638, 6587d44, 1848670, 2eb2294): tables for origins, files, holdings, shapes, holes, keys, reviews and figures; ingestion records the holes, dimensions and shape key of every model and repository file; the bundle step builds the figures; a review command records a person's decisions on same-author pairs and repost sites; and the tool `part_seen_before` returns the card: for each standard hole size of the part, what the size is, how often it has been collected with its interval and its allowance for chance matches, and which collected parts have the same shape. Lead-checked on a clean copy: 33 wiring tests pass, planted holes read from STEP are off by at most 0.00005 mm against a limit of 0.0005, and the ingestion and bundle tests still pass. The lead's probe through the tables then found four ways a fork network still inflates a figure whose true value is 1/10: the parent's file list not recorded (0.7), the root's file list not recorded with forks of forks (0.31), twenty forks that each saved a file again (0.7), and twenty forks that each changed a file into a variant of their own (0.7, which the rule as written allowed). Ruled: the origins a fork network adds must not grow with the number of forks, whatever is missing and whatever the forks changed, because a file derived from a maker's file is not an independent design. Rounds 5c and 5d amended the rule (27cf948, c3569bc) and closed every case found until then; the lead's third probe then found the next ones: intermediate forks that each hold a different deleted part (0.44 against a true 0.10), forks with unknown comparisons (0.70), and twenty fork owners who each add one part (0.70, right only if those parts are independent, which nothing shows). The independent review of the wiring found the same weakness outside fork networks: a part held by four or more origins raises no link, so copies of one keyed part take a published 3.8% to 34% at six copies, and to 71% at thirty in the lead's probe. Its verdict: not fit as it stands. The figures are right wherever the gate works (estimates, exclusions, chance allowance and rebuilds matched the reviewer's hand figures), and three conditions are set: close that gap, remove the build's own pair decisions when a repost-site decision is reversed, and stop a density cell outside the sample from zeroing the chance allowance. Of 21 planted faults 10 were caught; the survivors show that no test reads the withheld card or checks that shapes merge across files. The lead's ruling replaces repair rule by rule (section 9.8): a figure rests only on designs whose independence is not in question, the build states the lowest and highest figure any settlement of the open questions could give, and a row is published only if those bounds lie inside its interval. A specialist is building that (round 6). A builder round for the wiring follows: reversal of decisions, density cells, a corrupt or locked database reported as such, raw numbers and an origin's name on the card, tests for the withheld card, and the items listed before (holders worded as holders, rows left behind when a collected file goes, the files the fork rule needs fetched) |
| 101 | Recognizer throughput | Built and lead-checked. Results unchanged: the reference dump of 90 models is identical, and on 20 further models, two option sets each, old and new code agree in 40 of 40 cases. Speed measured by the lead on the loaded build machine: time grows as the size to the power 1.07 (one body) and 0.83 (many bodies) from 10,000 to 500,000 triangles; 100,000 triangles take about 0.75 s, where the old code took 2.4 s at 6,000. An unwelded triangle soup grows as the power 1.36, above the 1.2 target. Every analysis has a time budget with a typed error. Ingestion now takes models up to 200,000 triangles (was 20,000), set from whole-analysis timings on the loaded machine: 5.2 s at 200,000 for the worst family, 19.5 s at 500,000. The wall-clock speed test that failed on a loaded machine is replaced by one that compares the time at one size with the time at four times the size; the faults found on the way are package 105. Independent review of both packages, on the reviewer's own 87 parts in three poses and three mesh sources: not fit yet to stand behind the claim that it recognises snap-fit arms and judges them. Every arm it finds is right (length, width and thickness within 0.2%, strain equal to hand calculation), but 6 of 43 real arms are missed, 2 are wrong and 11 of 44 other parts get a false arm, the same in every pose. The causes: the hook search takes any material in its window, so the walls of a flanged box become arms with 38 mm hooks and print an error; of two latches mirrored about the model origin one is dropped; arms that taper in width or have a window are missed; a hook with a square return is lost in 4 of 40 poses; an arm tapered 2 to 1.2 mm is judged as constant section and so called over-strained at 1.84% where integration gives 1.27%; square pins and comb teeth are called arms; an inside-out mesh reports the whole part as a void; time budgets overrun by up to 0.4 s and cannot stop the kernel's meshing; and 12 of the 90 reference results were re-baselined after the speed work, so the dump is not the old code's throughout. Lead rulings for the fix round, in progress: an arm is free on three sides and a hook belongs to its arm; nothing may depend on where the part sits (every fixture is checked in 50 random poses); the strain comes from integrating the measured thickness and width along the arm, a new calculation, with the largest strain and where it is; an arm is clear only with a ramped hook, and a doubtful one gets a conditional sentence, never an error; a plate with no hook gets no strain verdict; a plate that could be a rib or a spring finger gets both readings; the words "it will crack" go (the permissible strain is a design limit); bad meshes are refused or repaired before any feature is reported; every review ends with what it did not look for (curved-wall arms, annular and torsional snaps). The fix round is built (commits 541d460 and c5ef8c4) and lead-checked on clean copies: 276 recogniser tests, the 25 rule tests and the 36 tool-server tests pass; the lead's grid of hooked arms gives exactly one arm in 160 of 160 cases, none more than 5% off; a short plain rib is listed as a cantilever with information lines only (its reading as a spring checked by hand) and no warning. The strain now comes from a new calculation, `snapfit.strainForProfile`, which integrates the measured profile exactly (hand values: constant section C = 2/3; thickness tapered to half 1.0904; width tapered to a quarter 0.8552; for a taper to 0.3 the largest strain lies at four sevenths of the length, 1.314% against 1.104% at the root). One expectation changed, by the lead's ruling: the tapered arm of the rules test reads 0.015281 against the designed arm's exact 0.015286; the old expectation, 0.015273, applied the fixed constant to the measured root thickness. A last step is built (commit 0cdf990) and lead-checked. The 348 open edges of the reference part's finest STL were the gate's own doing: it dropped sliver triangles, and now drops only a triangle with a repeated corner. Real hairline cracks are healed before a mesh is refused (corners on an open boundary within 1e-5 of the diagonal are welded, and an edge split on one side only is closed), and the review says what was healed. The lead's cases on a plate of 356 triangles: corners moved by 0.3 and 0.49 of the weld distance heal with the volume kept to 5e-6; moved by three times it, refused; a missing triangle, refused with the size of the gap; a one-sided split, healed. The nesting of bodies is found with one ray per shell (100 shells of 10,000 triangles: 58.9 s before, 1.3 s now). Ruled for the next round, together with the reviewer's findings: an exact test for shells that cross (one sample point per shell can miss a crossing), the refusal sentence for a web of open edges, and the time-budget test on a counted clock (it failed once by 2 ms on a loaded machine). The independent reviewer's second pass: fit with conditions for snap arms from exact solids and for hole and wall readings, and for snap arms from STL once one more fault is closed. Closed from the first pass: far walls read as hooks, mirrored arms dropped, the width taper and the window, the 90 degree return in any pose (40 of 40), the slot without a hook, the taper band, bad STL (inverted, not-a-number, soup), touching or nested bodies. Eight of nine new arm shapes are found in every pose and from both sources with correct readings (a combined taper gives 1.57% at 3.08 mm from the root against 1.571% at 3.09 mm by the reviewer's integration), and the strain calculation agrees with an independent integration to 2e-7 on 21 profiles. New findings, for the next round: one zero-area triangle of the kind STL exporters leave passes the gate and can delete a hook, so that an over-strain error of 1.88% becomes a note, or gives a false wall of 0.54 mm where it is 1.5 mm (6 of about 150 placements); healing can join two walls 0.01 mm apart on a 2 m model, against the code's own claim (the outcome is a refusal with a wrong sentence); for a small part far from the origin the healing limit lies below the resolution of the file's numbers; the advice for a marginal arm names a length shorter than the arm; beyond about 10 m from the origin, or at 100 times scale, arms are lost without a note. Of 34 planted faults 25 are caught, three only by a wall-clock test, and six survive, the worst a wrong coefficient in the search for the point of largest strain (up to 37% low on a strongly tapered arm). The review screen does not yet show the list of what was not looked for |
| 102 | Held-out exam set | Frozen: 45 problems, 155 answers, 16 topics, ten course offerings, none used to build the calculation catalog. First batch: 25 problems entered from five courses the calculation catalog was not built from (stress and strain, bending, buckling, torsion, failure criteria, fracture, trusses), 72 answers. A second agent solved every problem blind from the statement alone, with the file sealed by a hash before it had network access, and then read the published answers itself: all 72 blind answers and all 72 second readings fall within the tolerance of the entered key. The lead confirmed from the agent's log that it opened none of the files holding the keys. Eight further problems were left out because the published solution has a slip that can be shown; the arithmetic is recorded. A second batch of 20 problems with 83 answers is entered in eight topics that were empty (machining, moulding and process control; engine and gas-turbine cycles; an induction motor; motor, gear and servo dynamics; vibration modes; creep and relaxation), from five more courses, so the set holds 45. Its blind second keying gave the same result as the first batch's: all 83 blind answers and all 83 second readings of the source fall within the tolerance of the entered key (largest blind difference 0.27 of a tolerance, on a value published to two figures), and the lead confirmed from the log that the file was sealed before the first download and that no file holding the keys was opened. Four statements were rebuilt from a published answer key or script; the second keyer checked their data against the source. Four statements had a sign or rounding convention added, then the set was frozen with a hash per problem; the lead confirmed on a clean copy that the frozen file matches the 45 files. No model has sat either set yet |
| 105 | Recognizer faults found during the speed work | Built, lead-checked and independently reviewed; the fix round after the review is described under 101. Root and tip of an arm are now decided by attachment, so the thin-base fault is gone: the lead's grid of hooked arms (width 3 to 20 mm, thickness 0.8 to 2.5, length 6 to 25, base 1.5 to 6 mm) gives exactly one arm in 160 of 160 cases with the built dimensions, on meshes from the kernel and from STL, and through the real server an 8 mm arm on a 2 mm base gives the same findings as on a 5 mm base. The first version of that fix made things worse elsewhere, which the lead's check found: a short plain rib with no hook was reported as a snap arm in 35 of 55 cases (9 before), losing its rib advice and gaining snap advice. Now a protrusion with no hook and no slot around it is an arm only when it is at least two widths long, whatever the base: 50 of the 55 are ribs, and the other five are one finger shape (10 tall, 5 wide, 1 thick) on every base. Voids come only from closed shells; one deadline covers the whole analysis and the error names the stage; the reference dump no longer depends on the order of the cases (the kernel's face numbers change between runs). Known and not fixed: the mesh of a rotated solid does not always weld shut. The faults as first found: the lead reproduced the main one: a snap arm is found only when the body behind it is thicker than about 0.6 of the arm's width. An arm 8 mm wide is found on a 4.9 mm base and missed on 4.8 mm; one 12 mm wide is missed on every base up to 6 mm. On a moulded part with 2 mm walls the arm is reported as a rib, and the fixtures never had a thin base, so no test showed it. Also: an open shell wound inwards is reported as an internal void, and the time budget does not yet cover segmentation on one path |
| 103 | Second-author examples | Built and integrated. Authors who saw only each calculation's interface (name, summary, arguments, results), never its code or its first example, derived worked examples from first principles for the 103 calculations that no published key checks: 96 covered with 155 cases, 7 left out as tables or empirical fits they would not vouch for (root compliance and root stress concentration of a snap arm, permissible strain, preferred fits, process grades, PV limits, process tolerance). The lead ran every case through the catalog on a clean copy: 293 of 294 results agree. The findings, each ruled by the lead: the grade-for-a-tolerance function answers one of two fair questions without saying which (40 mm with 30 µm available: IT8 at 39 µm is the class it falls in, IT7 at 25 µm is what a process must hold), so it will return both by name; the size factor's text promised 1 below 2.79 mm where the function rightly refuses; the surface-factor constants are those of an older edition of the textbook and a later edition gives up to 13% less for ground surfaces, which the entry will say; and the snap-fit section constants 1.09 and 0.86 are a design guide's rounding of 4(4 ln 2 − 2.5) = 1.0904 and (8/27)(1.5 + ln 4) = 0.8552, which the lead re-derived and which will replace them. The examples and the rulings are now in the tests (170 tests) and on the scoreboard: 155 cases for 96 calculations, 294 results compared, 278 agree outright and 16 after a recorded ruling, one case refused by the function as ruled, none differs; 7 calculations still rest on their author's example alone and are named on the page. The lead's own comparison without the rulings finds exactly those 14 differing results and the one refusal, and the copied files are byte-identical to the authors' originals. No grade is raised for a second example. A third author covered the 17 cutting calculations of package 51 (45 cases, none left out), so the page now reads 200 cases for 113 calculations, 385 results compared, 369 agree outright and 16 after a ruling, one refused as ruled, none differs, and the same 7 calculations rest on their author's example alone. Open for a later round: the newer edition's surface-factor constants as an option (at 600 MPa they give 0.76 against 0.83 for a machined surface and 0.79 against 0.92 for a ground one). Two calculations added since (`cutting.peakToothForce`, `snapfit.strainForProfile`) and the new options of the changed cutting entries rest on their author's example alone and are named on the page; a fourth author has since written 35 examples for the eight entries concerned, seeing only their interfaces. Every value agrees with the catalog (163 numbers and 9 results rightly absent; one alternative reading of an ambiguous label is dropped and the label made explicit), and the author's own derivation exposed the runout fault described under 51. After the runout corrections the author's set is 36 examples for the eight entries: against the head, 183 numbers agree with the catalog and 9 results are rightly absent on both sides; none differs. Integrated with step 0 of package 104 (b49f431): 236 cases for 115 calculations, 577 results compared, 563 agree outright and 14 after a ruling; a result the author expects to be absent agrees when the calculation gives none, and a number where the author expects none is a difference. Seven calculations still rest on their author's example alone |
| 36 | Assemblies | First slice built by a specialist and lead-checked on a clean copy; the independent review found it not fit yet for downloaded assemblies, and a fix round has been built and lead-checked (both at the end of this entry); the reviewer's second pass is running. It reports, for a set of solids: repeated parts; the pairs worth examining (found by sweeping bounding boxes: 3,878 of 124,750 pairs for 500 blocks, 24 s in all); for each pair interference with its volume and place, or the minimum distance, or the contact faces with their area; every shaft in a hole with both diameters, the clearance, the engaged length and the axial stops; the mates; and which groups of parts are rigid and how the others can move, with the assumptions printed (rigid parts, no friction, a size-on-size fit taken to hold). Fit wording never assigns a tolerance class: it gives the modelled clearance and lists, for comparison only, the preferred fits whose range contains it. Author's results: all mates of the four fixtures found and none invented (21, 31 and 41 on flanges with 4, 6 and 8 bolts), clearances and volumes at machine precision against the closed forms, the same on moved copies and on STEP copies; 40 tests. Lead's seven hand cases agree: a gap of 0.5 mm; an overlap of 120 mm³ with its centroid; a face contact of 60 mm²; a 9.98 mm shaft in a 10.00 mm hole (clearance 0.02 mm, engaged 20 mm, compared with H8/f7, H7/g6 and H7/h6, whose ranges the lead checked against the tables); a press fit's ring volume and a sphere's cap volume within 1%; three equal blocks grouped and a longer one not. Stated limits: contacts only plane on plane and cylinder on cylinder; no standard-part recognition, threads, tolerance stacks or names from the file; motion analysis skipped above 80 connected parts. Two changes are needed elsewhere: the app's importer fuses the solids of a STEP file into one body, and the catalog has no entry that lists the preferred fits. Independent review: where a feature is recognised the numbers are exact (every volume, area, distance and clearance within one part in a million of the reviewer's hand values; the pair search equals brute force on 12 sets of 200 boxes; the fit wording equals the reviewer's own ISO 286 table in 1,582 checks, and differs only for a nominal a hair above a band limit). The faults are in what is not recognised and in what the report then says. An O-ring drawn as a torus overlaps its housing by 26.7 mm³ and nothing is reported, because the face merge applied before the boolean loses the torus. A hinge drawn line on line is one rigid group "under preload". Plates that can drop off their bolts are rigid, and a bolt in a 1 mm clearance hole counts as locating. A fit is lost at a tilt of 0.0001° or an offset of 0.005 mm, and the pair is then called free. An overlap of a millionth of a millimetre between two 100 mm² faces is an interference, while faces 0.00001 mm apart are no contact. A ball in a socket and a cone in a seat read as free. There is no count of freedoms and no word on over-constraint, and a flat triangle with collinear pins is reported as a mechanism. One pair of a 900-pin plate takes 60 s, 45 of them measuring a distance between parts that touch. Lead rulings for the fix round: overlap is computed on the shapes as given, and a missing answer is never read as no overlap; a size-on-size fit is undecided: read as a joint by default, with the fastened reading shown beside it, and decided only by evidence (a modelled press fit, a thread drawn as plain cylinders and recognised from the standard sizes of package 98, a hint from the caller); motion possible one way only is kept, and a pin guides only when its clearance is within the loosest preferred fit; a fit survives a misalignment up to its clearance and reports it; interference is decided by depth, and contact is found within the tolerance; ball and cone joints are recognised and nothing else that touches is called free; every connected set reports its freedoms, its redundant constraints, and whether the motion survives a small change of dimensions; a tab in a slot guides like a pin in a hole; no distance step for parts that touch, and a time limit per pair; every tolerance is named in one table; and an overlap is offered the readings its evidence supports (thread, press fit, a seal's squeeze) before it is called a clash. Built separately (commit 0d94594) and lead-checked: a STEP file is imported as its separate solids instead of one fused body (the lead's cases: a solid with an enclosed void, compounds inside compounds, a sphere; volumes exact; the same limits and refusals as the fusing import). Part names cannot be read: this kernel build has the naming classes of the STEP writer but not of the reader, so every solid's name is absent and the result says so. Reading them needs another kernel build, or the names taken from the file's text and matched to solids by position: an open item. An unreadable file is refused with the kernel's own sentence, to be reworded. Round 2 (commit f06d529), lead-checked on a clean copy: 86 tests and ten hand cases of the lead's own pass (a gap of 0.5; an overlap of 120 mm3 with its centroid; contact areas of 60, 75 pi and 100 pi; a shaft of 9.98 in a hole of 10.00 as a guide free to turn and slide; a press fit's volume; a shaft offset by 0.6 that overlaps the wall by 0.1, with the volume of the sliver; a shaft tilted by 0.1 degree that still fits, with its gap; a collar shaft that turns both ways and lifts one way; a tab that slides in its slot; a ball in a socket; a size-on-size pin reported as undecided with both readings). A late fix in that round came from a STEP copy of the flange: the check of the linear program's result could pass a large violation, and is now made row by row. Not yet checked by anyone: gears with tooth contact, modelled threads, filleted faces, downloaded files |
| 51 | Cutting model and shop profile | Built (commits 22664ed and f8073bb), lead-checked on a clean copy and confirmed by an independent second author and independently reviewed: fit with conditions; a second round met them, a second review pass set further conditions, and a third round is closing those (at the end of this entry). It holds 17 calculations (`cutting.*`: surface speed and its inverse, feed rate, largest and mean chip thickness, chip-thinning compensation, removal rate, specific cutting force, cutting power, spindle power needed and available, torque, tangential force, tool deflection, vacuum hold-down against sliding and against lifting, and one entry that combines them), all grade V1, and the shop profile format with a validator and loader, tested on a fictitious example and 40 broken variants; a real profile is accepted only from outside the repository. New units: mm/min, m/min, mm³/min, cm³/min. Every vector of section 8.2 is reproduced with no adjustment. Lead's check: type check clean, evidence file fresh, scoreboard green (218 calculations: V1 120, V2 98), benchmark unchanged, the package's 74 tests pass. Three tests elsewhere failed at the first commit and were answered, not edited: two said that 24 calculations, not 7, rested on their author's example alone, and the exam-integrity scan flagged the two hold-down examples, whose round numbers (0.5, 1, 2) matched a published exam item. The examples now use numbers that are not round, which also hide fewer mistakes, and the torque constant is exact, 30000/π in place of the handbook's 9549, which moves the rated-torque vector from 0.8753 to 0.8754 N.m. A second author who saw only the 17 interfaces derived 45 cases from the kinematics of the cutter, the geometry of the chip, power as force times speed, beam theory and pressure times area: all 91 results agree with the code to one part in a billion, and the only difference found was the rounded torque constant. The author also listed what the entries assume without saying (the cut lies against one side of the cutter; the force is the mean over a revolution, not the peak on a tooth; the load acts at the tip of the tool; the part's weight is ignored); those go to the wording round after the domain review. With the examples in the repository (commit 4c615b3) the two tests pass again (the lead ran them, the scoreboard and the type check on a clean copy). Working rules added: an agent takes a lock before it edits a calculation or regenerates the evidence file, so that two packages never do so at once; and every package that adds a catalog entry runs the exam-integrity scan. Domain review: the arithmetic stands (34 of 35 planted faults caught, the survivor equivalent; units right), and the entries may stand under design checks once they say what they compute. The tangential force is a mean over a revolution; the peak on one tooth, which bends the tool and pushes the part, is 1.4 to 8 times larger. The deflection takes the whole stick-out at the core diameter (a tool with a solid shank bends a third to three quarters as much) and leaves out the collet and runout. The spindle model has no minimum speed and does not say whether the rating is shaft or input power, so a motor efficiency can be counted twice. The hold-down entries accept a vacuum above one atmosphere and leave out the peak force, the pull of an up-cut tool, tipping, and the sealed area lost as the job proceeds. The chip-thinning inverse returns a feed of 25 mm per tooth for a sliver of a cut. The rule that keeps the real profile out of the repository compared the text of paths and was defeated by a symbolic link, a linked directory, a hard link and two aliases; error messages quoted the file; 17 implausible profiles were accepted. Round 2, the profile (commit 8bf831a, lead-checked on a clean copy): a path is inside the repository by its text or by its real path, and a real profile with a second hard link is refused; the lead's own eleven routes to a real profile inside the repository (links, chains of links, aliases, /proc) are all refused and the two cases that must load do; no message repeats the file (53 cases of the lead's with marker strings); one table of 17 errors (what cannot be true, or is surely a slip of units) and 13 warnings catches all 17 profiles; the format, now version 2, states whether the rating is shaft or input power and gains the fields the router checks will need (helix, cut direction, core ratio, runout, table, vacuum zones, per-axis limits, stock); 141 tests. Round 2, the calculations (commit 46d9236), lead-checked on a clean copy: the mean force is named a mean; a new entry gives the peak force on a tooth with its radial and axial parts and a bound for several teeth in the cut; the deflection becomes a stepped beam with an allowance for the collet; the spindle takes a minimum speed; vacuum and friction get physical limits; the chip formula returns the size of the term it neglects and refuses where it has broken down; and each estimate says that it has not been confirmed against a measured spindle load. The lead's own cut (feed 0.09 mm per tooth, 1.7 mm wide, a 10 mm tool with three flutes) agrees with the new peak-force entry to twelve figures, and the stepped beam with the exact formula by segments. Second review pass: fit with conditions again. Closed: six of the eight first findings (the privacy rule held against every route tried, file-descriptor and link-chain routes included; the stepped beam is exact to 3e-15 against the reviewer's own derivation; the force bound holds with a largest ratio of 1.0000 over 300 random cuts; 30 of 33 planted faults are caught). Open, and ruled for round 3, now built (commits e078beb, 462ce3c and 48d654a): the axial force for the lifting check is one tooth's and can understate the total by up to 1.68 times, so a bound for all the teeth in the cut is added; a spindle with constant power above a base speed could not be evaluated at its working speeds, so the curve is modelled; runout, which the profile stores, raises one tooth's force by about half at small feeds and becomes an argument; the axial estimate is named an upper estimate and the helix is limited to 60 degrees; a power estimate is no longer refused because the largest-chip formula has broken down; the neglected term of that formula is tested against exact tooth paths; the profile gains limits for values that cannot be true (a shaft rating with an efficiency is the double count the summaries warn of), and a real profile is refused inside any git working tree, not only this one. Left for the router checks (52, 53): the hardware system, how vacuum falls as the sheet opens, the flatness of the spoilboard. The reviewer wrote a half-hour protocol for measuring the spindle load on the owner's machine (idle power at three speeds, then four slots in MDF at two depths and two feeds, three repeats each); it would turn the estimates into confirmed figures. The lead's check of round 3 on clean copies: a five-flute slot has 3 whole teeth in the cut and an axial bound of three times one tooth's; a 3 kW spindle with a base speed of 7,500 rpm gives 2 kW at 5,000 and 3 kW from 7,500 to 18,000; a cut too thin for the chip formula keeps its power estimate and returns no largest chip; a real profile is refused in this repository, in another checkout, in a worktree, through a link and with a second hard link, and loads outside all of them; six malformed files are refused with line and column and none of their content; the profile's spindle, passed as it is to the catalog entry, gives 2.2 kW at 18,000 and 24,000 rpm and 1.65 kW at 9,000; 70, 184 and 20 tests pass. A fourth author, writing independent examples for the round 3 entries, then found a fault in a formula the lead had ruled: runout adds to the chip thickness in full, and is not thinned with the feed in a narrow cut, so the stated bound was low by up to the runout times (1 minus the thinning factor): nothing in a slot, 2.6% for a cut 30% of the diameter wide, 27% at 5%. The lead's own derivation agrees (largest chip = the smaller of z fz s and fz s + runout, s being the thinning factor); round 4 corrects it. The builder's exact model of unequal teeth then showed the lead's corrected formula was still incomplete: a tooth that stands out also cuts deeper into the wall, so its arc is longer and the cap must use its own engagement. Ruled and built (commit d8b533e): largest chip = the smaller of fz s + runout and z fz s', with s' the thinning factor at depth ae + runout on diameter D + 2 runout. Against the exact model over 288 cases the formula is never exceeded by more than 0.22% in up milling and 1.75% in climb milling (the allowances already used for equal teeth), and for the worst order of teeth half the cases lie within 1% below it. Nine cuts of the lead's own agree with the entry to the last digit. Three small commits followed. The refusal at the capped problem is removed because no input reaches it, with a grid test of that invariant in its place (2383efc). With one flute the runout has no effect, since runout is defined as the difference between tooth radii and one tooth has none (83ebdbc; the fourth author's second report showed the uniform formula reading 0.17% high there). The friction limit of the sliding hold-down is a declared maximum of 2 and the two vacuum entries lose their exemption from the scaling check (72d5552). Lead-checked on a clean copy: 78 cutting tests, the catalog and the properties run pass, and the lead's cuts for one to six flutes agree to the last digit. Third review pass: the calculations fit with three conditions, the profile with two. Calculations: the stated accuracy of the chip formula holds inside the grid it was taken from and fails outside it where the entries still accept the cut (the true chip up to 7.5% larger in climb milling at four flutes and a feed per tooth of 0.15 of the diameter, and no limit on the feed for wide cuts); and the one-flute wording did not say that the diameter and the depth are then the swept diameter and the real depth. Verified right by the reviewer: the runout bound, the spindle curve, the scanner, the scaling of the vacuum entries. The lead's ruling: what governs is the feed per revolution over the diameter, limited to 0.2 (the heaviest real router cuts reach about 0.16); the entries refuse beyond it, and the stated error is recomputed by the builder's exact tooth-path model over one to eight flutes within that limit, worded as a plain bound on the unsafe side. A builder is on it (round 5 A). Profile: three rules refused profiles a real shop can have, and two checks of the owner guard could be deleted without a test failing. Fixed (fae3299) and lead-checked on a clean copy: an axis maximum above the cutting limit loads (rapids are faster than cutting), a straight tool may have up to 5 degrees of shear, and vacuum zones larger than the reach are a warning; 21 cases of the lead's own behave as ruled; of fourteen faults the lead planted ten are caught, and the four survivors are two changes without effect and two boundary cases noted for the next touch. The reviewer's fourth pass follows round 5 A |

## 18. Risks

| Risk | Effect | Answer |
|---|---|---|
| Scope | Breadth before depth gives a shallow tool | Milestones each leave something usable; packs start at screening depth; depth follows the owner's work |
| Unconfirmed outside facts | A wrong target or citation becomes a false referee | Confirm at first use; two sources for any answer key; suspect keys recorded |
| Kernel robustness | Booleans and imports fail on real parts | Validity check after every operation; stress tests; mesh fallback with the loss stated |
| Wrong supports and loads in simulation | Precise wrong answers | Proposed and shown, never silent; hand check on every run |
| Boards that flatter | Tuning to the test | Frozen held-out sets, grouped splits, independent review |
| Memory and heat on a fanless laptop | Slow meshing, solving and training | Mesh size caps; coarse-to-fine runs; fast solvers for design time; rented compute for training if wanted |
| Licence mistakes | Text that should not be in a public repository | Tiers; licence recorded per item; only our own words committed |
| Subscription limits and terms | Batch runs stall; terms change | Small turn limits, checkpoints, cheaper models for bulk; API route kept working |
| Compliance read as advice | Misplaced reliance | Fixed wording; no "compliant"; professional sign-off class |
| Mould filling not simulated | Weld lines and short shots estimated only | Stated band; moulder feedback recorded |
| Biased collection | What is common is taken for what is good; one loud source sets the norm | Counts by design and origin, strata, intervals and exclusions; a count never changes a rule's grade (section 9.8) |
| A shape match read as authorship | A wrong claim that a part is the owner's, or that it was copied | "Yours" only from the registry; "the same shape as" otherwise; the licence flag is screening only |

## 19. Questions for the owner

1. The Mac: which chip and how much memory? This sets the local model and the mesh size limits.
2. The router: controller, bed travels, spindle rated speed, collet, hold-down, and the materials cut most. A photograph of the spindle nameplate is enough to start.
3. Other machines and outside vendors (printer, laser, mill, lathe, welder, a moulder).
4. Units and drawing standard: millimetres or inches; ASME or ISO.
5. Markets: United States only, or Europe as well. This sets the scope of the compliance radar.
6. The first three things to design with it. They become the first acceptance tasks.
7. Which CAD seats are held, if a Parasolid bridge is wanted.
8. May the owner's other project repositories be read to build the private profile?
9. May one exam problem be sent through the Claude Code installed on the build machine, to confirm its result format? It would use the subscription for one short prompt.
10. Which sites may the collectors be tried against from the build machine? Each needs its host allowed in the environment's network settings; the same holds for public copies of standards (for example the Indian adoption of ISO 273 on a public-law archive).
11. If Machinery's Handbook or the standards are at hand: fifteen cells of the ASME B18.2.8 clearance-hole table and the ISO 273 row for M1.8, where two independently written lists disagree.
12. When the router is at hand: half an hour with a plug-in power meter (idle power at three speeds, then four slots in MDF at two depths and two feeds). It turns the cutting estimates into confirmed figures for this machine.
