// Embedder over an OpenAI-compatible endpoint: POST {baseUrl}/embeddings with {model, input: string[]},
// response data[].embedding. Ollama (http://localhost:11434/v1) and LM Studio (http://localhost:1234/v1)
// serve this format. Uses the global fetch: no dependencies. The API key, if any, is read from the
// environment and is never logged or put in an error message.
import type { Embedder } from "../types";

export interface OpenAICompatibleOptions {
  baseUrl: string;
  model: string;
  /** Texts per request. Default 32. */
  batchSize?: number;
  /** Per-request timeout in ms. Default 60000. */
  timeoutMs?: number;
  /** Retries after the first attempt on 429, 5xx, timeouts and connection errors. Default 4. */
  retries?: number;
  /** First backoff in ms; doubles each retry, capped at 30 s. A Retry-After header wins. Default 500. */
  backoffMs?: number;
  /** Name of the environment variable that holds the API key. Default: EMBEDDINGS_API_KEY, then OPENAI_API_KEY. Local servers need none. */
  apiKeyEnv?: string;
  /** Environment to read the key from. Default process.env. */
  env?: Record<string, string | undefined>;
  /** Known dimension, if any. Otherwise learned from the first response. */
  dim?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class EmbeddingError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "EmbeddingError";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class OpenAICompatibleEmbedder implements Embedder {
  private learnedDim: number;
  readonly model: string;
  private readonly url: string;
  private readonly batchSize: number;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly key: string | null;

  constructor(o: OpenAICompatibleOptions) {
    if (!o.baseUrl) throw new Error("embedder: baseUrl is required");
    if (!o.model) throw new Error("embedder: model is required");
    this.model = o.model;
    this.url = `${o.baseUrl.replace(/\/+$/, "")}/embeddings`;
    this.batchSize = Math.max(1, o.batchSize ?? 32);
    this.timeoutMs = o.timeoutMs ?? 60_000;
    this.retries = Math.max(0, o.retries ?? 4);
    this.backoffMs = o.backoffMs ?? 500;
    this.fetchFn = o.fetch ?? fetch;
    this.sleep = o.sleep ?? defaultSleep;
    this.learnedDim = o.dim ?? 0;
    const env = o.env ?? process.env;
    this.key = (o.apiKeyEnv ? env[o.apiKeyEnv] : env.EMBEDDINGS_API_KEY ?? env.OPENAI_API_KEY) || null;
  }

  /** Vector length. 0 until known: pass `dim`, or call embed() once. */
  get dim(): number {
    return this.learnedDim;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) out.push(...(await this.batch(texts.slice(i, i + this.batchSize))));
    return out;
  }

  private async batch(input: string[]): Promise<Float32Array[]> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      let wait = Math.min(30_000, this.backoffMs * 2 ** attempt);
      try {
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (this.key) headers.authorization = `Bearer ${this.key}`;
        const res = await this.fetchFn(this.url, {
          method: "POST",
          headers,
          body: JSON.stringify({ model: this.model, input }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.status === 429 || res.status >= 500) {
          const ra = Number(res.headers.get("retry-after"));
          if (Number.isFinite(ra) && ra > 0) wait = Math.min(60_000, ra * 1000);
          await res.text().catch(() => "");
          lastErr = new EmbeddingError(`embeddings endpoint answered ${res.status}`, res.status);
        } else if (!res.ok) {
          const body = (await res.text().catch(() => "")).slice(0, 200);
          throw new EmbeddingError(`embeddings endpoint answered ${res.status}: ${body}`, res.status);
        } else {
          return this.parse(await res.json(), input.length);
        }
      } catch (e) {
        if (e instanceof EmbeddingError && e.status != null && e.status < 500 && e.status !== 429) throw e;
        if (e instanceof EmbeddingError && e.status == null) throw e; // malformed response: retrying will not help
        lastErr = e instanceof EmbeddingError ? e : new EmbeddingError(`embeddings request failed: ${e instanceof Error ? e.name : "error"}`);
      }
      if (attempt < this.retries) await this.sleep(wait);
    }
    throw lastErr instanceof Error ? lastErr : new EmbeddingError("embeddings request failed");
  }

  private parse(body: unknown, n: number): Float32Array[] {
    const data = (body as { data?: { embedding?: unknown; index?: unknown }[] } | null)?.data;
    if (!Array.isArray(data) || data.length !== n) throw new EmbeddingError(`embeddings response holds ${Array.isArray(data) ? data.length : 0} vectors for ${n} inputs`);
    const ordered = data.every((d) => typeof d.index === "number") ? [...data].sort((a, b) => (a.index as number) - (b.index as number)) : data;
    const out = ordered.map((d) => {
      if (!Array.isArray(d.embedding) || d.embedding.length === 0 || !d.embedding.every((x) => typeof x === "number" && Number.isFinite(x)))
        throw new EmbeddingError("embeddings response holds a vector that is empty or not numeric");
      return Float32Array.from(d.embedding as number[]);
    });
    const dim = out[0].length;
    if (out.some((v) => v.length !== dim)) throw new EmbeddingError("embeddings response mixes vector lengths");
    if (this.learnedDim && this.learnedDim !== dim) throw new EmbeddingError(`embeddings response has ${dim} dimensions, expected ${this.learnedDim}`);
    this.learnedDim = dim;
    return out;
  }
}
