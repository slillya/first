// maker-guides: manufacturer and material-supplier design guides.
// NOT LIVE-TESTED. Seed-driven from seeds/maker-guides.json and not run
// against any of the listed sites. Content is copyrighted: kept for private
// reference and cited, never redistributed.
import { walkSeeds } from "../walk";
import type { Connector } from "../types";

export const makerGuides: Connector = {
  id: "maker-guides",
  description: "Manufacturer and material-supplier design guides from an editable seed list",
  standsInFor: "Vendor design-for-manufacture feedback",
  licensePosition: "Copyrighted, private reference only; extract facts and numbers, do not redistribute text",
  liveTested: false,
  collect: (ctx) => walkSeeds(ctx),
};
