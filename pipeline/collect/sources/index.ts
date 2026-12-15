import type { Connector } from "../types";
import { datasets } from "./datasets";
import { datasheets } from "./datasheets";
import { inbox } from "./inbox";
import { makerGuides } from "./maker-guides";
import { nasa } from "./nasa";
import { openCourseware } from "./open-courseware";
import { openHardware } from "./open-hardware";
import { recalls } from "./recalls";
import { stackexchange } from "./stackexchange";
import { usGov } from "./us-gov";
import { wikipedia } from "./wikipedia";

export const connectors: Connector[] = [openHardware, stackexchange, nasa, usGov, recalls, openCourseware, wikipedia, makerGuides, datasheets, datasets, inbox];

export function findConnector(id: string): Connector | undefined {
  return connectors.find((c) => c.id === id);
}
