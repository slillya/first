// npm run bench [-- --json] [-- --out file.json]
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReport, exitCode, formatReport, loadProblems } from "./runner";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const outFile = outIdx >= 0 ? args[outIdx + 1] : undefined;

const loaded = loadProblems([join(here, "problems"), join(here, "private")], join(here, ".."));
const report = buildReport(loaded);

if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2) + "\n");
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
else console.log(formatReport(report));
process.exitCode = exitCode(report);
