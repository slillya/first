// open-courseware: MIT OpenCourseWare, LibreTexts, OpenStax engineering texts.
// LIVE-TESTED ONLY AGAINST ocw.mit.edu (a --limit 3 smoke run; see the package
// report). The LibreTexts and OpenStax seeds have not been run. Seed-driven:
// fetches each page in seeds/open-courseware.json and optionally follows
// matching same-host links one level deep.
import { walkSeeds } from "../walk";
import type { Connector } from "../types";

export const openCourseware: Connector = {
  id: "open-courseware",
  description: "Open course pages and texts (MIT OCW, LibreTexts, OpenStax) from an editable seed list",
  standsInFor: "Textbooks and worked problems",
  licensePosition: "CC BY or CC BY-NC-SA depending on the site; recorded per seed (non-commercial terms apply to OCW and most LibreTexts)",
  liveTested: true,
  collect: (ctx) => walkSeeds(ctx),
};
