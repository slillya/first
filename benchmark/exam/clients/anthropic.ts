// Anthropic Messages API with a tool-use loop, through the project's SDK. The key comes from ANTHROPIC_API_KEY;
// a base address can be given (or ANTHROPIC_BASE_URL) so a test can point it at a local stub.
import Anthropic from "@anthropic-ai/sdk";
import type { ToolRunner } from "../tools";
import { ClientError, type ClientRun, type ExamClient, type RunOptions } from "./types";

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
const MAX_OUTPUT_TOKENS = 16_000;
// Models before the 4.6 generation do not take adaptive thinking.
const NO_ADAPTIVE = /^claude-(3|haiku-4|sonnet-4-[0-5]|opus-4-[0-5])/;

export interface AnthropicClientOptions {
  model?: string;
  baseUrl?: string;
  env?: Record<string, string | undefined>;
  runner: ToolRunner;
  maxRetries?: number;
}

export function anthropicExamClient(o: AnthropicClientOptions): ExamClient {
  const env = o.env ?? process.env;
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new ClientError("client", "the anthropic client needs the ANTHROPIC_API_KEY environment variable");
  const model = o.model || DEFAULT_ANTHROPIC_MODEL;
  const client = new Anthropic({ apiKey, ...(o.baseUrl ? { baseURL: o.baseUrl } : {}), maxRetries: o.maxRetries ?? 2 });
  const tools: Anthropic.Tool[] = o.runner.definitions.map((d) => ({ name: d.name, description: d.description, input_schema: d.inputSchema as Anthropic.Tool["input_schema"] }));

  return {
    name: "anthropic",
    model,
    async run(system, user, opts: RunOptions): Promise<ClientRun> {
      const messages: Anthropic.MessageParam[] = [{ role: "user", content: user }];
      const calls: string[] = [];
      const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      const deadline = Date.now() + opts.timeoutMs;
      let turns = 0;
      let reply: string | null = null;
      try {
        for (;;) {
          turns++;
          const last = turns >= opts.maxTurns;
          const left = deadline - Date.now();
          if (left <= 0) throw new ClientError("timeout", "the problem ran out of time");
          const res = await client.messages.create(
            {
              model,
              max_tokens: MAX_OUTPUT_TOKENS,
              system,
              messages,
              ...(NO_ADAPTIVE.test(model) ? {} : { thinking: { type: "adaptive" as const } }),
              ...(opts.tools ? { tools, ...(last ? { tool_choice: { type: "none" as const } } : {}) } : {}),
            },
            { timeout: left, signal: AbortSignal.timeout(left) },
          );
          usage.input_tokens += res.usage.input_tokens ?? 0;
          usage.output_tokens += res.usage.output_tokens ?? 0;
          usage.cache_read_input_tokens += res.usage.cache_read_input_tokens ?? 0;
          usage.cache_creation_input_tokens += res.usage.cache_creation_input_tokens ?? 0;
          if (res.stop_reason === "refusal") return { reply: null, noAnswer: "refusal", turns, toolCalls: opts.tools ? calls : [], usage };
          if (res.stop_reason === "max_tokens" || (res.stop_reason as string) === "model_context_window_exceeded")
            return { reply: null, noAnswer: "cut off", turns, toolCalls: opts.tools ? calls : [], usage };
          messages.push({ role: "assistant", content: res.content });
          if (res.stop_reason === "tool_use") {
            const results: Anthropic.ToolResultBlockParam[] = [];
            for (const b of res.content) {
              if (b.type !== "tool_use") continue;
              calls.push(b.name);
              let r: { text: string; isError: boolean };
              try {
                r = await o.runner.call(b.name, b.input);
              } catch (e) {
                throw new ClientError("tool", `tool ${b.name} failed: ${(e as Error).message}`);
              }
              results.push({ type: "tool_result", tool_use_id: b.id, content: r.text, ...(r.isError ? { is_error: true } : {}) });
            }
            messages.push({ role: "user", content: results });
            if (turns >= opts.maxTurns + 1) break;
            continue;
          }
          if (res.stop_reason === "pause_turn") {
            if (turns >= opts.maxTurns + 1) break;
            continue;
          }
          reply = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
          break;
        }
      } catch (e) {
        throw mapError(e);
      }
      return { reply, turns, toolCalls: opts.tools ? calls : [], usage };
    },
  };
}

function mapError(e: unknown): ClientError {
  if (e instanceof ClientError) return e;
  if (e instanceof Anthropic.RateLimitError) return new ClientError("usage-limit", `rate or usage limit (HTTP ${e.status})`);
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ClientError("client", `the API key was refused (HTTP ${e.status})`);
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ClientError("timeout", "the request timed out");
  if (e instanceof Anthropic.APIUserAbortError) return new ClientError("timeout", "the request was aborted after the time limit");
  if (e instanceof Anthropic.APIError) return new ClientError("client", `API error${e.status ? ` ${e.status}` : ""}: ${String(e.message).slice(0, 300)}`);
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return new ClientError("timeout", "the request timed out");
  return new ClientError("client", e instanceof Error ? e.message.slice(0, 300) : "request failed");
}
