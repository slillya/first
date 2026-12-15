export type ErrorKind = "usage-limit" | "timeout" | "client" | "tool";

export type NoAnswerReason = "refusal" | "cut off" | "turn limit";

export class ClientError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "ClientError";
  }
}

export interface RunOptions {
  tools: boolean;
  maxTurns: number;
  timeoutMs: number;
}

export interface ClientRun {
  /** Why there is no reply to grade, when the model refused, was cut off or ran out of turns. Not an error. */
  noAnswer?: NoAnswerReason;
  /** Final reply: text, or a decoded object from structured output. null when the model gave none. */
  reply: unknown;
  turns: number;
  /** Names of the tools called; null when the client cannot see them. */
  toolCalls: string[] | null;
  usage?: Record<string, number>;
  costUsd?: number;
  /** How the client ran, recorded in the result line. */
  meta?: { turnCap?: boolean; systemPrompt?: "flag" | "stdin"; modelReported?: string };
}

export interface ExamClient {
  readonly name: "claude-code" | "anthropic" | "openai";
  readonly model: string;
  /** Checks before the first problem; throws ClientError("client") with a message naming what is missing. */
  preflight?(opts: { tools: boolean }): Promise<void>;
  run(system: string, user: string, opts: RunOptions): Promise<ClientRun>;
}

