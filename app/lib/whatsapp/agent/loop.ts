import { attemptsCost, addUsage, emptyUsage } from "./cost";
import { limitsText, PROMPT_LIMITS_LOCALE } from "./limits";
import { systemBlocks, type AssembledPrompt } from "./prompt";
import type {
  AgentModel,
  AgentSession,
  AgentTool,
  AgentTurnResult,
  IterationTrace,
  ModelAssistantBlock,
  ModelFailure,
  ModelMessage,
  ModelResponse,
  ModelToolResultBlock,
  ModelToolUseBlock,
  ToolCallTrace,
  ToolOutput,
  TurnFailure,
  TurnTrace,
} from "./types";

/**
 * One turn of the agent: the client's message in, the reply (or the reason
 * there is none) and everything the agent did to write it out.
 *
 * A MANUAL loop on purpose, not the SDK's tool runner: every call to a tool is
 * recorded with its input, its result and how long it took, and every call to
 * the model with its tokens and cost, because the playground's "Qué ha hecho"
 * panel shows exactly that, and because the loop is where the caps live.
 *
 * What it guarantees, each pinned by a test:
 *
 *  - It never throws, and never talks to anything but the `AgentModel` it is
 *    given and the tools it is given.
 *  - It asks the model NOTHING unless the system prompt starts with the fixed
 *    limits (`limits.ts`): a prompt that was not made by `assemblePrompt`, or
 *    one with the limits moved, cut or replaced, ends the turn as a
 *    `model_error` before any call.
 *  - `stop_reason` is read BEFORE the content, and no tool runs on a turn that
 *    ended in `refusal` or `max_tokens` (a tool call cut off at the limit is
 *    not a call anybody made).
 *  - Every `tool_use` of a turn is answered, all in ONE user message: an
 *    unknown tool, arguments the tool's schema refuses, a tool that throws or
 *    hangs, and a call over the cap each get an error result.
 *  - The deadline is kept TO THE END, not only between calls to the model: no
 *    call to the model begins with less than `MIN_ATTEMPT_MS` left, no tool
 *    begins after the deadline, and no tool may run past it. A turn that ends
 *    this way is `timeout` WITH its trace, so what it cost is recorded (the
 *    playground's daily cap sums those costs, and a turn the caller's hard
 *    wall cut off would have been spent for nothing).
 *  - At most `MAX_TOOL_ROUNDS` rounds of tools per turn (a `pause_turn` counts
 *    as one) and `MAX_TOOL_CALLS` calls in all; past them the turn ends as
 *    `tool_limit`, with the trace and no dangling `tool_use`.
 *  - The assistant's blocks are handed back VERBATIM (thinking included) while
 *    the turn goes on: only `model.ts` looks inside the opaque ones. ACROSS
 *    turns nothing is replayed but text: a finished turn comes back as the
 *    client's text and the agent's reply (`history`), never with its thinking
 *    or its tool calls and never partially filtered, so no edited history can
 *    carry a thinking block bound to a prompt it no longer belongs to. The
 *    agent calls its tools again when it needs them.
 *
 * What the client wrote is data: it is the content of a user message and is
 * never put anywhere that reads as an instruction.
 */

/** Rounds in which the model asked for tools, per turn. */
export const MAX_TOOL_ROUNDS = 6;
/** Tool calls per turn, parallel ones included. */
export const MAX_TOOL_CALLS = 12;
/** The time a whole turn may take, checked before each call to the model. */
export const TURN_DEADLINE_MS = 50_000;
/** The time one tool may take. */
export const TOOL_TIMEOUT_MS = 10_000;

const MAX_ATTEMPT_MS = 30_000;
const MIN_ATTEMPT_MS = 5_000;

export type TurnInput = {
  model: AgentModel;
  prompt: AssembledPrompt;
  tools: readonly AgentTool[];
  session: AgentSession;
  /**
   * The conversation so far, as plain text: finished turns carry neither their
   * tool calls nor their thinking. It ends before the client's new message.
   */
  history: readonly { role: "client" | "agent"; text: string }[];
  /** What the client just wrote. */
  message: string;
  /** Milliseconds; injected so a test measures latencies exactly. */
  clock?: () => number;
  maxToolRounds?: number;
  maxToolCalls?: number;
  deadlineMs?: number;
  toolTimeoutMs?: number;
  /**
   * The least time a call to the model may begin with (default
   * `MIN_ATTEMPT_MS`). A test seam: the production value is never changed.
   */
  minAttemptMs?: number;
};

const text = (blocks: readonly ModelAssistantBlock[]): string =>
  blocks
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();

const toolUses = (blocks: readonly ModelAssistantBlock[]) =>
  blocks.filter(
    (block): block is ModelToolUseBlock => block.type === "tool_use",
  );

const errorResult = (error: string): ToolOutput => ({
  content: JSON.stringify({ error }),
  isError: true,
});

/** Runs one promise against a time limit; the loser is left to finish alone. */
function withTimeout<T>(run: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  return Promise.race([run, limit]).finally(() => clearTimeout(timer));
}

export async function runAgentTurn(input: TurnInput): Promise<AgentTurnResult> {
  const clock = input.clock ?? Date.now;
  const maxRounds = input.maxToolRounds ?? MAX_TOOL_ROUNDS;
  const maxCalls = input.maxToolCalls ?? MAX_TOOL_CALLS;
  const deadlineMs = input.deadlineMs ?? TURN_DEADLINE_MS;
  const toolTimeoutMs = input.toolTimeoutMs ?? TOOL_TIMEOUT_MS;
  const minAttemptMs = input.minAttemptMs ?? MIN_ATTEMPT_MS;
  const startedAt = clock();

  const iterations: IterationTrace[] = [];
  const toolCalls: ToolCallTrace[] = [];
  let usage = emptyUsage();
  let costCents = 0;
  let priceKnown = true;
  let fellBack = false;
  let wouldHandOff: { reason: string } | null = null;
  let last: ModelResponse | null = null;
  let rounds = 0;

  const trace = (): TurnTrace => ({
    model: input.model.id,
    iterations,
    toolCalls,
    usage,
    costCents,
    priceKnown,
    wouldHandOff,
    fellBack,
    stopReason: last?.stopReason ?? null,
    stopCategory: last?.stopCategory ?? null,
    latencyMs: clock() - startedAt,
  });

  const fail = (
    error: TurnFailure,
    extra: { modelError?: ModelFailure; partialText?: string } = {},
  ): AgentTurnResult => ({
    ok: false,
    error,
    modelError: extra.modelError ?? null,
    partialText: extra.partialText?.trim() ? extra.partialText.trim() : null,
    trace: trace(),
  });

  const definitions = input.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  }));
  const system = systemBlocks(input.prompt);
  // THE FIXED LIMITS ARE FIRST, OR NOTHING IS ASKED. `assemblePrompt` puts them
  // there always; this is the loop refusing a prompt made any other way, so no
  // caller can send the model a system prompt that does not start with them.
  if (!system[0]?.text.startsWith(limitsText(PROMPT_LIMITS_LOCALE))) {
    return fail("model_error", { modelError: "bad_request" });
  }
  const messages: ModelMessage[] = [
    ...input.history.map((line): ModelMessage => ({
      role: line.role === "client" ? "user" : "assistant",
      content: line.text,
    })),
    // The client's words are the CONTENT of a user message, nothing more.
    { role: "user", content: input.message },
  ];

  /** What is left of the turn, in milliseconds. */
  const timeLeft = () => deadlineMs - (clock() - startedAt);

  const execute = async (
    block: ModelToolUseBlock,
  ): Promise<{ result: ModelToolResultBlock; call: ToolCallTrace }> => {
    const began = clock();
    let output: ToolOutput;
    const tool = input.tools.find((candidate) => candidate.name === block.name);
    if (!tool) {
      output = errorResult("unknown_tool");
    } else if (toolCalls.length >= maxCalls) {
      output = errorResult("too_many_tool_calls");
    } else {
      const parsed = tool.parse(block.input);
      if (!parsed.ok) {
        output = {
          content: JSON.stringify({
            error: "invalid_input",
            detail: parsed.error,
          }),
          isError: true,
        };
      } else {
        try {
          // A tool never runs past the turn's deadline.
          const ran = await withTimeout(
            tool.run(parsed.value, input.session),
            Math.max(1, Math.min(toolTimeoutMs, timeLeft())),
          );
          output = ran === "timeout" ? errorResult("tool_timeout") : ran;
        } catch {
          // The tool's own error text is never shown to the model.
          output = errorResult("tool_failed");
        }
      }
    }
    if (output.handoff && !wouldHandOff) wouldHandOff = output.handoff;
    const call: ToolCallTrace = {
      id: block.id,
      name: block.name,
      input: block.input,
      result: output.content,
      isError: output.isError,
      latencyMs: clock() - began,
    };
    toolCalls.push(call);
    return {
      result: {
        type: "tool_result",
        toolUseId: block.id,
        content: output.content,
        isError: output.isError,
      },
      call,
    };
  };

  try {
    for (;;) {
      const remaining = timeLeft();
      // Room for one attempt at least: a call begun with less could still be
      // running when the caller's hard wall cuts the turn off, unrecorded.
      if (remaining < minAttemptMs) return fail("timeout");

      const began = clock();
      // One attempt and its retry have to fit in what is left of the turn.
      const timeoutMs = Math.max(
        minAttemptMs,
        Math.min(MAX_ATTEMPT_MS, Math.floor(remaining / 2)),
      );
      const answered = await input.model.complete({
        system,
        tools: definitions,
        messages,
        timeoutMs,
      });
      if (!answered.ok) {
        return fail(
          answered.error === "not_configured"
            ? "not_configured"
            : answered.error === "timeout"
              ? "timeout"
              : "model_error",
          { modelError: answered.error },
        );
      }

      const response = answered.response;
      last = response;
      const spent = attemptsCost(response.attempts);
      usage = addUsage(usage, spent.usage);
      costCents += spent.cents;
      priceKnown = priceKnown && spent.known;
      fellBack = fellBack || response.fellBack;
      const iteration: IterationTrace = {
        model: response.model,
        stopReason: response.stopReason,
        usage: spent.usage,
        costCents: spent.cents,
        latencyMs: clock() - began,
        fellBack: response.fellBack,
        toolCalls: [],
      };
      iterations.push(iteration);

      // The stop reason first, the content after it.
      switch (response.stopReason) {
        case "refusal":
          return fail("refused", { partialText: text(response.content) });
        case "max_tokens":
          return fail("max_tokens", { partialText: text(response.content) });
        case "other":
          return fail("model_error", {
            modelError: "failed",
            partialText: text(response.content),
          });
        case "end_turn":
        case "stop_sequence": {
          const reply = text(response.content);
          return reply
            ? { ok: true, reply, trace: trace() }
            : fail("empty_reply");
        }
        case "pause_turn":
        case "tool_use": {
          const asked =
            response.stopReason === "tool_use"
              ? toolUses(response.content)
              : [];
          if (response.stopReason === "tool_use" && asked.length === 0) {
            return fail("model_error", { modelError: "failed" });
          }
          if (rounds >= maxRounds) return fail("tool_limit");
          rounds++;
          // The turn's blocks go back as they came, thinking included.
          messages.push({ role: "assistant", content: response.content });
          if (response.stopReason === "pause_turn") continue;

          const results: ModelToolResultBlock[] = [];
          for (const block of asked) {
            // The deadline is not only for the next call to the model.
            if (timeLeft() <= 0) return fail("timeout");
            const { result, call } = await execute(block);
            results.push(result);
            iteration.toolCalls.push(call);
          }
          messages.push({ role: "user", content: results });
          continue;
        }
      }
    }
  } catch {
    // Nothing the loop touches is supposed to throw: if something does, the
    // turn ends as a failure with what it had, never as an exception.
    return fail("model_error", { modelError: "failed" });
  }
}
