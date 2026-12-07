import Anthropic from "@anthropic-ai/sdk";
import { isPricedModel } from "./cost";
import type {
  AgentModel,
  ModelAssistantBlock,
  ModelAttempt,
  ModelFailure,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ModelResult,
  ModelStopReason,
  TokenUsage,
} from "./types";

/**
 * The agent's door to the model: the ONLY file that imports the Anthropic SDK.
 * Everything else speaks the neutral vocabulary of `types.ts`, so the loop and
 * every test run against a scripted fake, and a change of provider touches this
 * file and nothing else.
 *
 * What this module decides (the owner's and the API's rules, pinned by
 * `model.test.ts` against the exact request that goes out):
 *
 *  - THE KEY comes from `ANTHROPIC_API_KEY`, read when a call is made and
 *    passed to the client explicitly. The client is never built without it:
 *    the SDK's no-argument constructor falls back to other credentials of the
 *    machine (a token, a profile on disk), which would turn a missing key into
 *    a billed call with somebody else's account. No key is a normal state:
 *    `isAgentConfigured()` is false and `complete` answers `not_configured`,
 *    it never throws.
 *  - THE MODEL is `claude-opus-5-5` unless `WHATSAPP_AGENT_MODEL` names another
 *    one the price table knows (changing it is the owner's cost decision).
 *  - EFFORT is `low` (a short WhatsApp answer), through `output_config`. Thinking
 *    is left out of the request: on this model it is always on and adaptive,
 *    and `thinking: {type: "disabled"}` is a 400. No `tool_choice` is sent: a
 *    forced one is a 400 on this model too, so the tools are `strict` and the
 *    prompt says when to use them.
 *  - REFUSALS: the classifiers may decline a request (HTTP 200,
 *    `stop_reason: "refusal"`); the server-side `fallbacks: "default"` is on
 *    (beta `server-side-fallback-2026-07-01`) so a declined request is re-run on
 *    the model Anthropic recommends for that category. `usage.iterations`
 *    reports every attempt that was billed, and the fallback model's own price
 *    is what each is billed at (`cost.ts`). Models without a server-side
 *    fallback (Haiku) are sent without it.
 *  - CACHING: one breakpoint, at the end of the stable block of the system
 *    prompt. The tools come before the system prompt in the render order, so
 *    the cached prefix is tools + the fixed limits + the editable text; the
 *    volatile context after it is never part of it.
 *  - A request is NON-streaming: the answers are short, and `max_tokens` covers
 *    the thinking too, so it is 4096.
 *  - No error text of the provider ever leaves this module: a failure is one of
 *    `ModelFailure`'s words.
 */

export const DEFAULT_AGENT_MODEL = "claude-opus-5-5";
/** Names another model than the default, if the price table knows it. */
export const AGENT_MODEL_ENV = "WHATSAPP_AGENT_MODEL";
export const AGENT_API_KEY_ENV = "ANTHROPIC_API_KEY";

/** Thinking counts against it even when it is not returned. */
export const MAX_OUTPUT_TOKENS = 4096;
export const AGENT_EFFORT = "low";
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** The models that take `fallbacks: "default"`; the others are sent without it. */
const MODELS_WITH_FALLBACK: ReadonlySet<string> = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);

const apiKeyFromEnv = (): string | null => {
  const key = process.env[AGENT_API_KEY_ENV]?.trim();
  return key ? key : null;
};

/** Whether the agent can call the model at all. */
export function isAgentConfigured(): boolean {
  return apiKeyFromEnv() !== null;
}

/** The model the agent runs on. */
export function agentModelId(): string {
  const wanted = process.env[AGENT_MODEL_ENV]?.trim();
  return wanted && isPricedModel(wanted) ? wanted : DEFAULT_AGENT_MODEL;
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;

function toSdkMessages(messages: readonly ModelMessage[]): MessageParam[] {
  return messages.map((message): MessageParam => {
    if (message.role === "user") {
      if (typeof message.content === "string") {
        return { role: "user", content: message.content };
      }
      return {
        role: "user",
        content: message.content.map((result) => ({
          type: "tool_result" as const,
          tool_use_id: result.toolUseId,
          content: result.content,
          ...(result.isError ? { is_error: true } : {}),
        })),
      };
    }
    if (typeof message.content === "string") {
      return { role: "assistant", content: message.content };
    }
    return {
      role: "assistant",
      content: message.content.flatMap((block): ContentBlockParam[] => {
        if (block.type === "text") {
          // The API refuses an empty text block.
          return block.text ? [{ type: "text", text: block.text }] : [];
        }
        if (block.type === "tool_use") {
          return [
            {
              type: "tool_use",
              id: block.id,
              name: block.name,
              input: block.input,
            },
          ];
        }
        // Thinking and anything else: handed back exactly as it came.
        return [block.raw as ContentBlockParam];
      }),
    };
  });
}

/**
 * The most a request may ask for, whatever it says: a non-streaming request
 * that could run past ten minutes is refused by the SDK, so the top stays well
 * under that.
 */
export const MAX_REQUEST_TOKENS = 16_000;

/** The ceiling of one call: the request's own, kept inside `[default, top]`. */
function boundedMaxTokens(asked: number | undefined): number {
  if (asked === undefined || !Number.isFinite(asked) || asked < 1) {
    return MAX_OUTPUT_TOKENS;
  }
  return Math.min(
    Math.max(Math.floor(asked), MAX_OUTPUT_TOKENS),
    MAX_REQUEST_TOKENS,
  );
}

/** The exact request for one call. Exported so a test can read it. */
export function buildMessageParams(
  model: string,
  request: ModelRequest,
): CreateParams {
  return {
    model,
    max_tokens: boundedMaxTokens(request.maxTokens),
    output_config: { effort: AGENT_EFFORT },
    system: request.system
      .filter((block) => block.text !== "")
      .map((block) => ({
        type: "text" as const,
        text: block.text,
        ...(block.cache
          ? { cache_control: { type: "ephemeral" as const } }
          : {}),
      })),
    ...(request.tools.length > 0
      ? {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema:
              tool.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
            strict: true,
          })),
        }
      : {}),
    messages: toSdkMessages(request.messages),
    ...(MODELS_WITH_FALLBACK.has(model)
      ? { betas: [FALLBACK_BETA], fallbacks: "default" as const }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// The response
// ---------------------------------------------------------------------------

type SdkMessage = Anthropic.Beta.Messages.BetaMessage;

const STOP_REASONS: Readonly<Record<string, ModelStopReason>> = {
  end_turn: "end_turn",
  tool_use: "tool_use",
  max_tokens: "max_tokens",
  refusal: "refusal",
  pause_turn: "pause_turn",
  stop_sequence: "stop_sequence",
};

type UsageLike = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

const usageOf = (usage: UsageLike): TokenUsage => ({
  inputTokens: usage.input_tokens ?? 0,
  cacheReadTokens: usage.cache_read_input_tokens ?? 0,
  cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  outputTokens: usage.output_tokens ?? 0,
});

/**
 * Every attempt that was billed. The top-level `usage` covers only the attempt
 * that produced the message, so when the request fell back (a declined attempt
 * and the one that served it) the per-attempt entries of `usage.iterations`
 * are the source of truth, each at its own model's price.
 *
 * EVERY entry that reports tokens counts, whatever its `type` (`message`,
 * `fallback_message`, and the `compaction` and `advisor_message` ones this
 * agent never asks for): the sums feed the spend cap, and an entry that was
 * billed and left out would be spent for nothing. An entry that names no model
 * (a declined attempt, a compaction) is priced at the model that answered.
 */
function attemptsOf(message: SdkMessage): ModelAttempt[] {
  const iterations = (message.usage.iterations ?? []).filter(
    (entry) =>
      typeof entry.input_tokens === "number" &&
      typeof entry.output_tokens === "number",
  ) as {
    type: string;
    model?: string | null;
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  }[];
  if (iterations.length > 0) {
    return iterations.map((entry) => ({
      model: entry.model ?? message.model,
      usage: usageOf(entry),
    }));
  }
  return [{ model: message.model, usage: usageOf(message.usage) }];
}

function fromMessage(message: SdkMessage): ModelResponse {
  const content = message.content.map((block): ModelAssistantBlock => {
    if (block.type === "text") return { type: "text", text: block.text };
    if (block.type === "tool_use") {
      return {
        type: "tool_use",
        id: block.id,
        name: block.name,
        input: block.input,
      };
    }
    return { type: "opaque", raw: block };
  });
  const iterations = message.usage.iterations ?? [];
  return {
    content,
    stopReason: STOP_REASONS[message.stop_reason ?? ""] ?? "other",
    stopCategory: message.stop_details?.category ?? null,
    model: message.model,
    attempts: attemptsOf(message),
    fellBack:
      iterations.some((entry) => entry.type === "fallback_message") ||
      message.content.some(
        (block) => (block as { type: string }).type === "fallback",
      ),
  };
}

// ---------------------------------------------------------------------------
// Failures, as words of ours
// ---------------------------------------------------------------------------

function classify(error: unknown): ModelFailure {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIError) {
    const status = error.status;
    if (status === 401 || status === 403) return "unauthorized";
    if (status === 429) return "rate_limited";
    if (status === 529 || status === 503) return "overloaded";
    if (status === 408 || status === 504) return "timeout";
    if (status === 400 || status === 413 || status === 422)
      return "bad_request";
  }
  return "failed";
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export type AnthropicModelOptions = {
  /** The model to ask. Default: `agentModelId()`. */
  model?: string;
  /** TESTS ONLY: production reads the key from the environment. */
  apiKey?: string;
  /** TESTS ONLY: replaces the network. */
  fetch?: typeof fetch;
  /** Where a failure is noted (its kind and status, never the provider's text). */
  log?: (line: string) => void;
};

export function createAnthropicModel(
  options: AnthropicModelOptions = {},
): AgentModel {
  const id = options.model ?? agentModelId();
  const log =
    options.log ??
    ((line: string) => console.error(`[whatsapp-agent] ${line}`));
  let built: { key: string; sdk: Anthropic } | null = null;

  return {
    id,
    async complete(request): Promise<ModelResult> {
      const key = options.apiKey ?? apiKeyFromEnv();
      if (!key) return { ok: false, error: "not_configured" };
      try {
        if (!built || built.key !== key) {
          built = {
            key,
            sdk: new Anthropic({
              apiKey: key,
              fetch: options.fetch,
              maxRetries: 1,
            }),
          };
        }
        const message = await built.sdk.beta.messages.create(
          buildMessageParams(id, request),
          request.timeoutMs ? { timeout: request.timeoutMs } : undefined,
        );
        return { ok: true, response: fromMessage(message) };
      } catch (error) {
        const failure = classify(error);
        const status =
          error instanceof Anthropic.APIError
            ? (error.status ?? "none")
            : "none";
        log(`model call failed: ${failure} (status ${status})`);
        return { ok: false, error: failure };
      }
    },
  };
}
