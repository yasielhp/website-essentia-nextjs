/**
 * The shapes of the WhatsApp agent (phase 2a, the playground): what is stored,
 * what the model layer speaks, and what a turn of the agent answers with.
 *
 * Types only, no code, no imports from the SDK: the loop, the tools and every
 * test speak THIS vocabulary, and only `model.ts` translates it to and from
 * Anthropic's. They live here, and not in a `"use server"` module, because a
 * type re-exported from one compiles and then crashes at runtime.
 *
 * The row types are the columns of `insforge/migrations/20261207_whatsapp_agent.sql`.
 */

/** The two languages of the product. The agent answers in the client's. */
export type AgentLocale = "es" | "en";

// ---------------------------------------------------------------------------
// Stored rows (the migration's three tables)
// ---------------------------------------------------------------------------

export type PromptStatus = "draft" | "published" | "archived";

/** Which prompt a test run used: the working draft, or the one that is live. */
export type PromptSource = "draft" | "published";

/** `whatsapp_agent_prompts`: one version of the EDITABLE prompt. */
export type PromptRow = {
  id: string;
  version: number;
  body: string;
  status: PromptStatus;
  created_by: string | null;
  created_at: string;
  published_at: string | null;
  note: string | null;
  /** The version a screen read: an edit lands only on this exact instant. */
  updated_at: string;
};

/** Who the playground pretends the client is. */
export type PlaygroundPersona =
  { kind: "fictional" } | { kind: "contact"; contact_id: string };

/** `whatsapp_agent_playground_sessions`. */
export type PlaygroundSessionRow = {
  id: string;
  created_by: string;
  prompt_version: number;
  prompt_source: PromptSource;
  /**
   * Hash of the STABLE part of the prompt that answered, the fixed limits and
   * the editable text (`AssembledPrompt.stableHash`): the volatile context is
   * not in it, so the same prompt on another day has the same hash.
   */
  prompt_hash: string;
  persona: PlaygroundPersona;
  transcript: TranscriptEntry[];
  turns: number;
  /** Fractional cents: a turn costs 1 to 3 of them. */
  cost_cents: number;
  created_at: string;
  updated_at: string;
};

/** One line of a stored conversation. `index` counts from 0 over both sides. */
export type TranscriptEntry =
  | { index: number; role: "client"; text: string; at: string }
  | {
      index: number;
      role: "agent";
      text: string;
      at: string;
      /** What the agent did to write it: the "Qué ha hecho" panel. */
      trace: TurnTrace;
    };

export type FeedbackRating = "good" | "bad";
export type FeedbackSource = "playground" | "real";
export type FeedbackStatus = "open" | "resolved" | "dismissed";

/** The optional reasons of a «Mal», in the order the modal lists them. */
export const FEEDBACK_REASONS = [
  "wrong_data",
  "tone",
  "should_hand_off",
  "should_not_answer",
  "other",
] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

/** `whatsapp_agent_feedback`. */
export type FeedbackRow = {
  id: string;
  /**
   * The playground session, or (source `real`, phase 2b) the inbox
   * conversation. No foreign key: the snapshot in `context` is what survives.
   */
  session_id: string;
  /** The `index` of the agent's line that was rated. */
  message_index: number;
  rating: FeedbackRating;
  /** What the agent should have said. Required by the app for a «Mal». */
  expected_text: string | null;
  reason: FeedbackReason | null;
  note: string | null;
  prompt_version: number;
  /** The conversation up to that message, with its traces. */
  context: FeedbackContext;
  source: FeedbackSource;
  status: FeedbackStatus;
  created_by: string;
  created_at: string;
};

export type FeedbackContext = {
  transcript: TranscriptEntry[];
  persona: PlaygroundPersona | null;
  prompt_hash: string;
};

// ---------------------------------------------------------------------------
// The model layer, provider-neutral (`AgentModel`, implemented by `model.ts`)
// ---------------------------------------------------------------------------

export type ModelTextBlock = { type: "text"; text: string };

export type ModelToolUseBlock = {
  type: "tool_use";
  id: string;
  name: string;
  /** Exactly what the model sent: untrusted until a tool's schema parses it. */
  input: unknown;
};

/**
 * Any other block of the assistant's turn (its thinking, a fallback marker,
 * whatever the API adds). It is carried and handed back UNTOUCHED: on
 * Claude Opus 5.5 thinking is always on, and its blocks must round-trip
 * unmodified inside a tool loop. Nothing but `model.ts` looks inside `raw`.
 */
export type ModelOpaqueBlock = { type: "opaque"; raw: unknown };

export type ModelAssistantBlock =
  ModelTextBlock | ModelToolUseBlock | ModelOpaqueBlock;

export type ModelToolResultBlock = {
  type: "tool_result";
  toolUseId: string;
  /** What the tool answered, as the text the model reads. */
  content: string;
  isError: boolean;
};

/**
 * A user turn is the client's text, or the results of EVERY tool the model
 * asked for in the turn before (all in one message).
 */
export type ModelMessage =
  | { role: "user"; content: string | ModelToolResultBlock[] }
  | { role: "assistant"; content: string | ModelAssistantBlock[] };

export type ModelToolDefinition = {
  name: string;
  description: string;
  /** A strict JSON Schema: `additionalProperties: false`, every key required. */
  inputSchema: Record<string, unknown>;
};

/** One block of the system prompt. */
export type ModelSystemBlock = {
  text: string;
  /**
   * Put the cache breakpoint at the END of this block. Everything before it
   * (the tools included) is the cached prefix, so only a block that never
   * changes between calls may carry it.
   */
  cache: boolean;
};

export type ModelRequest = {
  system: ModelSystemBlock[];
  tools: ModelToolDefinition[];
  messages: ModelMessage[];
  /**
   * How long ONE attempt may take. The loop sets it so that the attempt and
   * its single retry fit in what is left of the turn's time.
   */
  timeoutMs?: number;
  /**
   * The most tokens the answer may take, thinking included. Absent: the
   * layer's own ceiling (`MAX_OUTPUT_TOKENS`, enough for a chat reply). A
   * request that has to WRITE a whole prompt (the suggestion of a change) asks
   * for more; the loop never does, it only answers short messages.
   */
  maxTokens?: number;
};

export type ModelStopReason =
  | "end_turn"
  | "tool_use"
  | "max_tokens"
  | "refusal"
  | "pause_turn"
  | "stop_sequence"
  | "other";

/** The tokens of a call, in the four lines they are billed at. */
export type TokenUsage = {
  /** Input that was neither read from nor written to the cache. */
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
};

/** One attempt of a call: a request that fell back runs on two models. */
export type ModelAttempt = { model: string; usage: TokenUsage };

export type ModelResponse = {
  content: ModelAssistantBlock[];
  stopReason: ModelStopReason;
  /** The refusal's category (`cyber`, `bio`...) when there is one. */
  stopCategory: string | null;
  /** The model that produced the message. */
  model: string;
  /** Every attempt that was billed, the fallback's included. Never empty. */
  attempts: ModelAttempt[];
  /** A fallback model served the answer. */
  fellBack: boolean;
};

/** Why a call to the model failed. Never carries the provider's own text. */
export type ModelFailure =
  | "not_configured"
  | "rate_limited"
  | "overloaded"
  | "timeout"
  | "unauthorized"
  | "bad_request"
  | "failed";

export type ModelResult =
  { ok: true; response: ModelResponse } | { ok: false; error: ModelFailure };

/**
 * The model, behind one door: the only thing the loop talks to, so a test
 * hands it a scripted fake and a change of provider touches one file.
 * `complete` never throws.
 */
export interface AgentModel {
  /** The model's id, as the price table knows it. */
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelResult>;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/**
 * What the agent knows about WHO it is talking to, decided by the server and
 * never by the model: nothing the model writes can change it, and no tool
 * takes a contact, an address or a phone as an argument.
 */
export type AgentSession = {
  /**
   * Only the rehearsal exists in phase 2a: the tools read, and nothing they do
   * writes anywhere (a handoff is only recorded in the trace).
   */
  mode: "rehearsal";
  /** The record linked to the conversation's number, or null. */
  contactId: string | null;
  /** The client's language, for names and links. */
  locale: AgentLocale;
  /** The clock of the call (injected so a test fixes it). */
  now: () => Date;
};

export type ToolOutput = {
  /** What the model reads: JSON text. */
  content: string;
  isError: boolean;
  /** Set by `handoff_to_team`: in rehearsal this is all it does. */
  handoff?: { reason: string };
};

export type ToolParse =
  { ok: true; value: unknown } | { ok: false; error: string };

export interface AgentTool {
  readonly name: string;
  readonly description: string;
  /** The strict JSON Schema the model is shown. */
  readonly inputSchema: Record<string, unknown>;
  /** Judges what the model sent. The model's arguments are never trusted. */
  parse(input: unknown): ToolParse;
  run(value: unknown, session: AgentSession): Promise<ToolOutput>;
}

// ---------------------------------------------------------------------------
// A turn of the agent
// ---------------------------------------------------------------------------

/** One tool call, with everything the "Qué ha hecho" panel shows of it. */
export type ToolCallTrace = {
  id: string;
  name: string;
  /** What the model asked for. */
  input: unknown;
  /** What the tool answered (the text the model read). */
  result: string;
  isError: boolean;
  latencyMs: number;
};

/** One call to the model inside a turn. */
export type IterationTrace = {
  model: string;
  stopReason: ModelStopReason;
  usage: TokenUsage;
  costCents: number;
  latencyMs: number;
  fellBack: boolean;
  toolCalls: ToolCallTrace[];
};

export type TurnTrace = {
  /** The model the turn was asked of (a fallback may have served a call). */
  model: string;
  iterations: IterationTrace[];
  /** Every tool call of the turn, in order. */
  toolCalls: ToolCallTrace[];
  /** The sum of the iterations. */
  usage: TokenUsage;
  /** Fractional cents. */
  costCents: number;
  /** False when a model had no price in the table (it was priced at the top). */
  priceKnown: boolean;
  /** Set when the agent called `handoff_to_team`: in rehearsal nothing happens. */
  wouldHandOff: { reason: string } | null;
  /** A fallback model served some call of the turn. */
  fellBack: boolean;
  stopReason: ModelStopReason | null;
  stopCategory: string | null;
  latencyMs: number;
};

/** Why a turn produced no reply. */
export type TurnFailure =
  /** No `ANTHROPIC_API_KEY`. A normal state, never an exception. */
  | "not_configured"
  /** The model declined (`stop_reason: refusal`). */
  | "refused"
  /** The reply was cut at the output limit. */
  | "max_tokens"
  /** The model kept asking for tools past the cap. */
  | "tool_limit"
  | "timeout"
  /** The model ended its turn with no text. */
  | "empty_reply"
  /** The call to the model failed (the reason is in `modelError`). */
  | "model_error";

export type AgentTurnResult =
  | { ok: true; reply: string; trace: TurnTrace }
  | {
      ok: false;
      error: TurnFailure;
      modelError: ModelFailure | null;
      /** Whatever text the model had written, for the panel. Never sent on. */
      partialText: string | null;
      trace: TurnTrace;
    };
