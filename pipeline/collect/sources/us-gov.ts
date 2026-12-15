// us-gov: MIL handbooks (DLA), FAA advisory circulars, NIST and DOE handbooks.
// NOT LIVE-TESTED. Seed-driven: the connector only walks the editable list in
// seeds/us-gov.json (plain page fetch, optional one-level link following) and
// has not been run against any of those hosts.
import { walkSeeds } from "../walk";
import type { Connector } from "../types";

export const usGov: Connector = {
  id: "us-gov",
  description: "US government handbook and advisory-circular pages and documents from an editable seed list",
  standsInFor: "Standards and handbooks",
  licensePosition: "US public domain (federal works); documents that embed third-party standards may carry other terms, noted per seed",
  liveTested: false,
  collect: (ctx) => walkSeeds(ctx),
};
