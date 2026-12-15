// OpenAI-compatible chat completions with function tools and a tool loop, for a local model (Ollama, LM Studio, llama.cpp).
// POST <base>/chat/completions. The key, if any, comes from the environment variable named by --api-key-env.
// Redirects are refused; with a key set the address must be https:// or a local http:// one.
import type { ToolRunner } from "../tools";
import { ClientError, type ClientRun, type ExamClient, type RunOptions } from "./types";

const MAX_RESPONSE_CHARS = 4 * 1024 * 1024;

export function isLocalOrHttps(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h);
}

export interface OpenAIClientOptions {
  baseUrl: string;
  model: string;
  apiKeyEnv?: string;
  env?: Record<string, string | undefined>;
  runner: ToolRunner;
  fetch?: typeof fetch;
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export function openaiExamClient(o: OpenAIClientOptions): ExamClient {
  if (!o.baseUrl) throw new ClientError("client", "the openai client needs --base-url");
  if (!o.model) throw new ClientError("client", "the openai client needs --model");
  const url = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  try {
    new URL(url);
  } catch {
    throw new ClientError("client", "--base-url is not a valid address");
  }
  const env = o.env ?? process.env;
  const key = o.apiKeyEnv ? env[o.apiKeyEnv] || null : null;
  if (o.apiKeyEnv && !key) throw new ClientError("client", `the environment variable ${o.apiKeyEnv} named by --api-key-env is not set`);
  if (key && !isLocalOrHttps(url)) throw new ClientError("client", "an API key is set, so --base-url must be https:// (plain http is allowed only for localhost)");
  if (!/^https?:\/\//i.test(url)) throw new ClientError("client", "--base-url must start with http:// or https://");
  const fetchFn = o.fetch ?? fetch;
  const tools = o.runner.definitions.map((d) => ({ type: "function", function: { name: d.name, description: d.description, parameters: d.inputSchema } }));

  return {
    name: "openai",
    model: o.model,
    async run(system, user, opts: RunOptions): Promise<ClientRun> {
      const messages: ChatMessage[] = [{ role: "system", content: system }, { role: "user", content: user }];
      const calls: string[] = [];
      const usage = { prompt_tokens: 0, completion_tokens: 0 };
      const deadline = Date.now() + opts.timeoutMs;
      let turns = 0;
      let reply: string | null = null;
      for (;;) {
        turns++;
        const last = turns >= opts.maxTurns;
        const left = deadline - Date.now();
        if (left <= 0) throw new ClientError("timeout", "the problem ran out of time");
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (key) headers.authorization = `Bearer ${key}`;
        let res: Response;
        try {
          res = await fetchFn(url, {
            method: "POST",
            headers,
            body: JSON.stringify({ model: o.model, messages, ...(opts.tools ? { tools, tool_choice: last ? "none" : "auto" } : {}) }),
            signal: AbortSignal.timeout(left),
            redirect: "error",
          });
        } catch (e) {
          if (e instanceof TypeError && /redirect/i.test(String((e as { cause?: unknown }).cause ?? e.message)))
            throw new ClientError("client", "the endpoint answered with a redirect; refusing to follow it. Use the final URL as --base-url");
          if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw new ClientError("timeout", "the request timed out");
          throw new ClientError("client", `request failed: ${e instanceof Error ? e.name : "error"}`);
        }
        const text = (await res.text().catch(() => "")).slice(0, MAX_RESPONSE_CHARS);
        if (res.status === 429) throw new ClientError("usage-limit", "rate limit (HTTP 429)");
        if (!res.ok) throw new ClientError("client", `endpoint answered ${res.status}: ${text.slice(0, 200)}`);
        let body: any;
        try {
          body = JSON.parse(text);
        } catch {
          throw new ClientError("client", "the endpoint did not return JSON");
        }
        const choice = body?.choices?.[0];
        const msg = choice?.message;
        if (!msg || typeof msg !== "object") throw new ClientError("client", "the response has no message");
        usage.prompt_tokens += Number(body.usage?.prompt_tokens) || 0;
        usage.completion_tokens += Number(body.usage?.completion_tokens) || 0;
        const finish = choice?.finish_reason;
        const done = (noAnswer?: "refusal" | "cut off"): ClientRun => ({ reply: null, noAnswer, turns, toolCalls: opts.tools ? calls : [], usage });
        if (finish === "length") return done("cut off");
        if (finish === "content_filter" || (typeof msg.refusal === "string" && msg.refusal)) return done("refusal");
        const tcs: NonNullable<ChatMessage["tool_calls"]> = Array.isArray(msg.tool_calls)
          ? msg.tool_calls.filter((t: any) => t && typeof t.id === "string" && typeof t.function?.name === "string").slice(0, 16)
          : [];
        if (tcs.length && opts.tools) {
          messages.push({ role: "assistant", content: typeof msg.content === "string" ? msg.content : null, tool_calls: tcs.map((t) => ({ id: t.id, type: "function", function: { name: t.function.name, arguments: String(t.function.arguments ?? "") } })) });
          for (const t of tcs) {
            calls.push(t.function.name);
            let args: unknown;
            let result: { text: string; isError: boolean };
            try {
              args = String(t.function.arguments ?? "").trim() === "" ? {} : JSON.parse(String(t.function.arguments));
              result = await o.runner.call(t.function.name, args);
            } catch (e) {
              result = e instanceof SyntaxError ? { text: JSON.stringify({ error: "arguments are not valid JSON" }), isError: true } : (() => { throw new ClientError("tool", `tool ${t.function.name} failed: ${(e as Error).message}`); })();
            }
            messages.push({ role: "tool", tool_call_id: t.id, content: result.text });
          }
          if (turns >= opts.maxTurns + 1) break;
          continue;
        }
        reply = typeof msg.content === "string" ? msg.content : null;
        break;
      }
      return { reply, turns, toolCalls: opts.tools ? calls : [], usage };
    },
  };
}
