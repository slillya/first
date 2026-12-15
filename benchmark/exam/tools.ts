// The tools offered to the model, in every client: these eight and nothing else.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callTool, createTools, defaultEnv, type ToolDef, type ToolEnv } from "../../server/mcp/tools";

export const EXAM_TOOLS = ["calc_search", "calc_describe", "calc_run", "unit_convert", "material_list", "material_get", "process_search", "process_get"] as const;
/** Tools of the project's server that the exam must never offer. */
export const WITHHELD_TOOLS = ["bench_run", "part_review", "kb_search", "kb_rules", "kb_stats"] as const;
export const MAX_TOOL_RESULT_CHARS = 30_000;

export interface ExamTool {
  name: string;
  description: string;
  inputSchema: ToolDef["inputSchema"];
}

export class ToolRunner {
  readonly definitions: ExamTool[];
  private readonly all: ToolDef[];
  constructor(env?: ToolEnv) {
    // part_review is never offered, so the working folder is an empty temporary one.
    this.all = createTools(env ?? { ...defaultEnv(), workDir: mkdtempSync(join(tmpdir(), "dezeigner-exam-tools-")) });
    this.definitions = EXAM_TOOLS.map((n) => {
      const t = this.all.find((x) => x.name === n);
      if (!t) throw new Error(`the project's tools do not include "${n}"`);
      return { name: t.name, description: t.description, inputSchema: t.inputSchema };
    });
  }
  /** Run one tool. Names outside the eight are refused; results are capped. Throws only if the tool code itself throws unexpectedly. */
  async call(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
    if (!(EXAM_TOOLS as readonly string[]).includes(name))
      return { text: JSON.stringify({ error: `unknown tool "${name}"`, tools: [...EXAM_TOOLS] }), isError: true };
    const r = await callTool(this.all, name, args);
    const text = r.text.length > MAX_TOOL_RESULT_CHARS ? r.text.slice(0, MAX_TOOL_RESULT_CHARS) + "\n[truncated]" : r.text;
    return { text, isError: r.isError === true };
  }
}
