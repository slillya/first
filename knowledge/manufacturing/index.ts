// Catalog index: one static import per process file, so this works in the browser, Vite, vitest and tsx.
// Keep the list sorted; tests/manufacturing.test.ts fails if a file in processes/ is missing here.
// Browser-safe: no Node imports.
import { Catalog, type ProcessEntry } from "./schema";
import { selectFrom, type SelectQuery, type SelectResult } from "./select";
import adhesiveBonding from "./processes/adhesive-bonding.json";
import aluminiumExtrusion from "./processes/aluminium-extrusion.json";
import annealing from "./processes/annealing.json";
import anodiseTypeIi from "./processes/anodise-type-ii.json";
import anodiseTypeIii from "./processes/anodise-type-iii.json";
import beadBlasting from "./processes/bead-blasting.json";
import binderJetMetal from "./processes/binder-jet-metal.json";
import blackOxide from "./processes/black-oxide.json";
import blindRiveting from "./processes/blind-riveting.json";
import boring from "./processes/boring.json";
import brazing from "./processes/brazing.json";
import carburising from "./processes/carburising.json";
import chemFilm from "./processes/chem-film.json";
import closedDieForging from "./processes/closed-die-forging.json";
import cncMilling from "./processes/cnc-milling.json";
import cncTurning from "./processes/cnc-turning.json";
import coldDrawing from "./processes/cold-drawing.json";
import coldHeading from "./processes/cold-heading.json";
import compressionMoulding from "./processes/compression-moulding.json";
import cylindricalGrinding from "./processes/cylindrical-grinding.json";
import deepDrawing from "./processes/deep-drawing.json";
import drilling from "./processes/drilling.json";
import electrolessNickel from "./processes/electroless-nickel.json";
import extrusionBlowMoulding from "./processes/extrusion-blow-moulding.json";
import fdm from "./processes/fdm.json";
import filamentWinding from "./processes/filament-winding.json";
import gmawWelding from "./processes/gmaw-welding.json";
import gtawWelding from "./processes/gtaw-welding.json";
import hardChrome from "./processes/hard-chrome.json";
import highPressureDieCasting from "./processes/high-pressure-die-casting.json";
import honing from "./processes/honing.json";
import hotDipGalvanising from "./processes/hot-dip-galvanising.json";
import inductionHardening from "./processes/induction-hardening.json";
import injectionMoulding from "./processes/injection-moulding.json";
import investmentCasting from "./processes/investment-casting.json";
import lapping from "./processes/lapping.json";
import laserCutting from "./processes/laser-cutting.json";
import liquidPaint from "./processes/liquid-paint.json";
import liquidSiliconeMoulding from "./processes/liquid-silicone-moulding.json";
import lpbfMetal from "./processes/lpbf-metal.json";
import metalInjectionMoulding from "./processes/metal-injection-moulding.json";
import mjf from "./processes/mjf.json";
import nitriding from "./processes/nitriding.json";
import passivation from "./processes/passivation.json";
import permanentMouldCasting from "./processes/permanent-mould-casting.json";
import photochemicalEtching from "./processes/photochemical-etching.json";
import plasmaCutting from "./processes/plasma-cutting.json";
import plasticProfileExtrusion from "./processes/plastic-profile-extrusion.json";
import polyjet from "./processes/polyjet.json";
import powderCoat from "./processes/powder-coat.json";
import precipitationHardening from "./processes/precipitation-hardening.json";
import prepregAutoclave from "./processes/prepreg-autoclave.json";
import pressAndSinterPm from "./processes/press-and-sinter-pm.json";
import pressBrakeBending from "./processes/press-brake-bending.json";
import progressiveDieStamping from "./processes/progressive-die-stamping.json";
import quenchTemper from "./processes/quench-temper.json";
import reaming from "./processes/reaming.json";
import resinTransferMoulding from "./processes/resin-transfer-moulding.json";
import resistanceSpotWelding from "./processes/resistance-spot-welding.json";
import rotationalMoulding from "./processes/rotational-moulding.json";
import sandCasting from "./processes/sand-casting.json";
import shellMoulding from "./processes/shell-moulding.json";
import sinkerEdm from "./processes/sinker-edm.json";
import sla from "./processes/sla.json";
import sls from "./processes/sls.json";
import stressRelief from "./processes/stress-relief.json";
import surfaceGrinding from "./processes/surface-grinding.json";
import thermoforming from "./processes/thermoforming.json";
import threadRolling from "./processes/thread-rolling.json";
import threadedInserts from "./processes/threaded-inserts.json";
import turretPunching from "./processes/turret-punching.json";
import ultrasonicWelding from "./processes/ultrasonic-welding.json";
import vacuumInfusion from "./processes/vacuum-infusion.json";
import vacuumUrethaneCasting from "./processes/vacuum-urethane-casting.json";
import vibratoryFinishing from "./processes/vibratory-finishing.json";
import waterjetCutting from "./processes/waterjet-cutting.json";
import wetLayup from "./processes/wet-layup.json";
import wireEdm from "./processes/wire-edm.json";
import zincPlating from "./processes/zinc-plating.json";

export const RAW_ENTRIES: unknown[] = [
  adhesiveBonding,
  aluminiumExtrusion,
  annealing,
  anodiseTypeIi,
  anodiseTypeIii,
  beadBlasting,
  binderJetMetal,
  blackOxide,
  blindRiveting,
  boring,
  brazing,
  carburising,
  chemFilm,
  closedDieForging,
  cncMilling,
  cncTurning,
  coldDrawing,
  coldHeading,
  compressionMoulding,
  cylindricalGrinding,
  deepDrawing,
  drilling,
  electrolessNickel,
  extrusionBlowMoulding,
  fdm,
  filamentWinding,
  gmawWelding,
  gtawWelding,
  hardChrome,
  highPressureDieCasting,
  honing,
  hotDipGalvanising,
  inductionHardening,
  injectionMoulding,
  investmentCasting,
  lapping,
  laserCutting,
  liquidPaint,
  liquidSiliconeMoulding,
  lpbfMetal,
  metalInjectionMoulding,
  mjf,
  nitriding,
  passivation,
  permanentMouldCasting,
  photochemicalEtching,
  plasmaCutting,
  plasticProfileExtrusion,
  polyjet,
  powderCoat,
  precipitationHardening,
  prepregAutoclave,
  pressAndSinterPm,
  pressBrakeBending,
  progressiveDieStamping,
  quenchTemper,
  reaming,
  resinTransferMoulding,
  resistanceSpotWelding,
  rotationalMoulding,
  sandCasting,
  shellMoulding,
  sinkerEdm,
  sla,
  sls,
  stressRelief,
  surfaceGrinding,
  thermoforming,
  threadRolling,
  threadedInserts,
  turretPunching,
  ultrasonicWelding,
  vacuumInfusion,
  vacuumUrethaneCasting,
  vibratoryFinishing,
  waterjetCutting,
  wetLayup,
  wireEdm,
  zincPlating,
];

let cache: ProcessEntry[] | null = null;

/** All catalog entries, validated against the schema (throws with the zod issues if any entry is invalid). */
export function loadCatalog(): ProcessEntry[] {
  if (!cache) cache = Catalog.parse(RAW_ENTRIES);
  return cache;
}

export function getProcessEntry(id: string): ProcessEntry | undefined {
  return loadCatalog().find((e) => e.id === id);
}

export function byLegacyId(legacyId: string): ProcessEntry | undefined {
  return loadCatalog().find((e) => e.legacyProcessId === legacyId);
}

/** Screen the catalog's primary processes for a part. See select.ts for the rules. */
export function selectProcesses(query: SelectQuery, catalog: ProcessEntry[] = loadCatalog()): SelectResult {
  return selectFrom(catalog, query);
}

export * from "./schema";
export { selectFrom, achievableTolerance, itBand, MATERIAL_ID_CLASS } from "./select";
export type { SelectQuery, SelectResult, Candidate, Rejection } from "./select";
