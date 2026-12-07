import { z } from "zod";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import {
  AGENT_CALL_DEADLINE_MS,
  asAdmin,
  type AdminCall,
  type AdminFailure,
  type AdminReadFailure,
} from "./admin-call";
import { attemptsCost } from "./cost";
import { readFeedbackByIds } from "./feedback";
import { resolveAgentApiKey } from "./api-key";
import { createAnthropicModel } from "./model";
import { readDailySpend, dailyCapCents, recordSpend } from "./playground";
import {
  loadPromptView,
  promptExpectationSchema,
  proposeDraft,
  suggestedNote,
  type PromptExpectation,
  type PromptView,
} from "./prompts";
import {
  buildSuggestionRequest,
  MAX_SUGGEST_CORRECTIONS,
  parseSuggestion,
  type SuggestCorrection,
} from "./suggest-prompt";
import type { AgentModel, ModelFailure, ModelResponse } from "./types";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * «Sugerir un cambio»: the model reads the editable prompt and the corrections
 * an administrator chose, and proposes a new prompt that is saved as a DRAFT.
 * Nothing else: it never publishes (publishing is `prompts.ts`'s, by a person),
 * never touches the fixed limits (they live in code and are put above any
 * text), and never changes a correction's status. What is written is the new
 * draft and the entry of what the call cost; the administrator reads the diff,
 * tests the draft in the playground and publishes it or leaves it.
 *
 * SERVER ONLY, and deliberately not a `"use server"` module: it is the route
 * `POST /api/dashboard/whatsapp-agent/suggest` (a call to the model can take
 * most of a minute, and Next runs a page's Server Actions one at a time, so it
 * would hold up every save behind it). THE MODEL IS MADE HERE and nowhere else
 * but in the playground (`agent-writes.test.ts` pins it); it names no table:
 * the corrections, the prompt and the spending are read and written through the
 * functions of the modules that own them.
 *
 * THREE PHASES, as a turn of the playground (the door's deadline is a few
 * seconds and the model is not inside it):
 *
 *   1. THE GATE (inside the door): the input, whether the model is configured,
 *      the caller's brake, the corrections (all of them there, all of them a
 *      «Mal» with what should have been said), the prompt still exactly as the
 *      screen read it (`expected`, else `stale` BEFORE anything is spent), and
 *      the day's spending under the cap. It only reads.
 *   2. THE MODEL (outside the door, under a hard wall).
 *   3. THE SAVE (inside the door again): what the call cost is recorded FIRST
 *      (`recordSpend`: the daily cap is the sum of what sessions cost, so a
 *      call that added its cost nowhere would be invisible to it; a failure to
 *      record is logged, never allowed to lose the proposal that was paid for),
 *      then the proposal is written as a new draft, on the prompt exactly as
 *      the gate read it. A draft that was there is archived, not overwritten.
 *
 * COST. A call that reached the model is recorded whether or not it produced a
 * usable text (a refusal, a cut-off answer and an unreadable one were billed),
 * and so is one whose proposal lost a race to another save (`stale`).
 */

export const SUGGEST_RATE = { max: 6, windowMs: 600_000 } as const;
const suggestLimiter = createRateLimiter(SUGGEST_RATE);

/** The route's 60 seconds, as the playground fits a turn in them. */
export type SuggestTiming = {
  budgetMs: number;
  persistReserveMs: number;
  /** Left for a call's own timeout to answer before the wall does. */
  overshootMs: number;
};
export const SUGGEST_TIMING: SuggestTiming = {
  budgetMs: 60_000,
  persistReserveMs: 8_000,
  overshootMs: 2_000,
};
export const SUGGEST_PERSIST_DEADLINE_MS = 5_000;
/** The least time worth starting a call with. */
const MIN_CALL_MS = 8_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SuggestError =
  | AdminFailure
  | "invalid"
  | "rate_limited"
  | "not_configured"
  /** One of the corrections is not there. */
  | "not_found"
  /** One of them is a «Bien», or a «Mal» with nothing to learn from. */
  | "not_a_correction"
  /** The prompt changed since the screen read it: nothing was spent or written. */
  | "stale"
  | "daily_cap"
  | "refused"
  | "max_tokens"
  | "empty_reply"
  /** The answer was not two tagged parts, or the text could not be a prompt. */
  | "bad_format"
  /** The model proposed the text it was given. */
  | "no_change"
  | "model_error";

export type SuggestUsage = {
  /** What this call cost, in fractional cents. */
  costCents: number;
  /** Today's spending, this call included, against the cap. */
  dailyCostCents: number;
  dailyCapCents: number;
};

export type SuggestReply =
  | {
      ok: true;
      /** The prompt as it is now: the proposal is the draft. */
      view: PromptView;
      /** What the model says it changed and why: plain text, maybe empty. */
      summary: string;
      /** The text the proposal replaced, for the diff. */
      previousBody: string;
      corrections: number;
      usage: SuggestUsage;
    }
  | { ok: false; error: SuggestError; usage?: SuggestUsage };

export type SuggestDeps = {
  /** The model. Default: Anthropic's, with the stored key (see `api-key.ts`). */
  model?: AgentModel;
  now?: () => Date;
  /** Milliseconds, for the time left of the call. */
  clock?: () => number;
  limiter?: RateLimiter;
  env?: Record<string, string | undefined>;
  deadlineMs?: number;
  persistDeadlineMs?: number;
  timing?: Partial<SuggestTiming>;
  /** The least time a call may start with; only a test changes it. */
  minCallMs?: number;
};

const inputSchema = z.strictObject({
  feedbackIds: z
    .array(z.string().regex(UUID))
    .min(1)
    .max(MAX_SUGGEST_CORRECTIONS)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
    ),
  expected: promptExpectationSchema,
});

type Gate = {
  adminId: string;
  expected: PromptExpectation;
  currentBody: string;
  currentVersion: number;
  corrections: SuggestCorrection[];
  spentTodayCents: number;
  capCents: number;
  /** The key the model is called with; null when a test hands the model in. */
  apiKey: string | null;
};

type GateResult = { ok: true; gate: Gate } | { ok: false; error: SuggestError };

const sameExpectation = (a: PromptExpectation, b: PromptExpectation) =>
  a.draftVersion === b.draftVersion &&
  a.draftUpdatedAt === b.draftUpdatedAt &&
  a.latestVersion === b.latestVersion;

/** Everything that decides whether the model is asked. It only reads. */
async function openGate(
  call: AdminCall,
  raw: unknown,
  deps: SuggestDeps,
): Promise<GateResult> {
  const input = inputSchema.safeParse(raw);
  if (!input.success) return { ok: false, error: "invalid" };
  // Before anything else is read or spent: with no key there is nothing to
  // ask. The stored key (else the server's own) is read here, behind the role
  // check; a model handed in by a test needs none.
  const apiKey =
    deps.model !== undefined ? null : await resolveAgentApiKey(call);
  if (deps.model === undefined && apiKey === null) {
    return { ok: false, error: "not_configured" };
  }
  const adminId = call.admin.userId;
  if (!(deps.limiter ?? suggestLimiter).take(adminId)) {
    return { ok: false, error: "rate_limited" };
  }

  const found = await readFeedbackByIds(call, input.data.feedbackIds);
  if (
    found.length !==
    new Set(input.data.feedbackIds.map((id) => id.toLowerCase())).size
  ) {
    return { ok: false, error: "not_found" };
  }
  if (
    found.some(
      (correction) =>
        correction.rating !== "bad" || !correction.expectedText?.trim(),
    )
  ) {
    return { ok: false, error: "not_a_correction" };
  }

  const view = await loadPromptView(call);
  if (!sameExpectation(view.expected, input.data.expected)) {
    return { ok: false, error: "stale" };
  }

  const now = deps.now?.() ?? new Date();
  const capCents = dailyCapCents(deps.env);
  const spentTodayCents = await readDailySpend(call, now);
  if (spentTodayCents >= capCents) return { ok: false, error: "daily_cap" };

  return {
    ok: true,
    gate: {
      adminId,
      expected: input.data.expected,
      currentBody: view.working.body,
      currentVersion: view.working.version,
      corrections: found.map((correction) => ({
        expectedText: correction.expectedText,
        reason: correction.reason,
        note: correction.note,
        context: correction.context,
      })),
      spentTodayCents,
      capCents,
      apiKey,
    },
  };
}

const toError = (error: AdminReadFailure): SuggestError =>
  error === "too_large" ? "failed" : error;

const modelFailure = (error: ModelFailure): SuggestError =>
  error === "not_configured"
    ? "not_configured"
    : error === "timeout"
      ? "timeout"
      : "model_error";

/** What the model said, as a text, or why it said nothing usable. */
function answerOf(
  response: ModelResponse,
): { ok: true; text: string } | { ok: false; error: SuggestError } {
  switch (response.stopReason) {
    case "refusal":
      return { ok: false, error: "refused" };
    case "max_tokens":
      return { ok: false, error: "max_tokens" };
    case "end_turn":
    case "stop_sequence": {
      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("\n")
        .trim();
      return text ? { ok: true, text } : { ok: false, error: "empty_reply" };
    }
    // The call asked for no tools: anything else is not an answer.
    default:
      return { ok: false, error: "model_error" };
  }
}

/**
 * Proposes a change to the editable prompt from some corrections and saves it
 * as the draft. `raw` is `{ feedbackIds, expected }`. Never throws.
 */
export async function suggestChangeCore(
  accessToken: string | null,
  raw: unknown,
  deps: SuggestDeps = {},
): Promise<SuggestReply> {
  const clock = deps.clock ?? Date.now;
  const began = clock();
  const timing = { ...SUGGEST_TIMING, ...deps.timing };
  try {
    // 1. The gate.
    const gated = await asAdmin(
      accessToken,
      deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
      "begin a prompt suggestion",
      (call) => openGate(call, raw, deps),
    );
    if (!gated.done) return { ok: false, error: toError(gated.error) };
    if (!gated.value.ok) return { ok: false, error: gated.value.error };
    const gate = gated.value.gate;

    // 2. The model, outside the door and under a hard wall.
    const left = timing.budgetMs - (clock() - began) - timing.persistReserveMs;
    const callMs = left - timing.overshootMs;
    if (callMs < (deps.minCallMs ?? MIN_CALL_MS)) {
      return { ok: false, error: "timeout" };
    }
    const model =
      deps.model ?? createAnthropicModel({ apiKey: gate.apiKey ?? undefined });
    const request = buildSuggestionRequest({
      currentPrompt: gate.currentBody,
      corrections: gate.corrections,
    });

    let wall: ReturnType<typeof setTimeout> | undefined;
    const answered = await Promise.race([
      model.complete({
        system: request.system,
        tools: [],
        messages: request.messages,
        maxTokens: request.maxTokens,
        timeoutMs: callMs,
      }),
      new Promise<"wall">((resolve) => {
        wall = setTimeout(() => resolve("wall"), left);
      }),
    ]).finally(() => clearTimeout(wall));
    if (answered === "wall") {
      // The call was left running and its cost is unknown: say so loudly.
      console.error(
        "[whatsapp-agent] a prompt suggestion passed its hard wall; its cost is not recorded",
      );
      return { ok: false, error: "timeout" };
    }
    if (!answered.ok) {
      return { ok: false, error: modelFailure(answered.error) };
    }

    // 3. The save.
    return await save(accessToken, gate, answered.response, deps);
  } catch (error) {
    console.error(
      "[whatsapp-agent] a prompt suggestion failed:",
      loggable(error),
    );
    return { ok: false, error: "failed" };
  }
}

async function save(
  accessToken: string | null,
  gate: Gate,
  response: ModelResponse,
  deps: SuggestDeps,
): Promise<SuggestReply> {
  const spent = attemptsCost(response.attempts);
  const usage: SuggestUsage = {
    costCents: spent.cents,
    dailyCostCents: gate.spentTodayCents + spent.cents,
    dailyCapCents: gate.capCents,
  };

  const run = await asAdmin(
    accessToken,
    deps.persistDeadlineMs ?? SUGGEST_PERSIST_DEADLINE_MS,
    "save the suggested draft",
    async (call): Promise<SuggestReply> => {
      // The same person who asked (the token is checked afresh).
      if (call.admin.userId !== gate.adminId) {
        return { ok: false, error: "forbidden" };
      }
      const at = (deps.now?.() ?? new Date()).toISOString();
      // The money is gone whatever the text turns out to be.
      await recordSpend(call, {
        costCents: spent.cents,
        promptVersion: gate.currentVersion,
        at,
      });

      const answer = answerOf(response);
      if (!answer.ok) return { ok: false, error: answer.error, usage };
      const parsed = parseSuggestion(answer.text, gate.currentBody);
      if (!parsed.ok) {
        return {
          ok: false,
          error: parsed.reason === "no_change" ? "no_change" : "bad_format",
          usage,
        };
      }

      const written = await proposeDraft(call, {
        body: parsed.prompt,
        note: suggestedNote(gate.corrections.length),
        expected: gate.expected,
        at,
      });
      if (written === "stale") return { ok: false, error: "stale", usage };
      if (written === "invalid") {
        return { ok: false, error: "bad_format", usage };
      }
      return {
        ok: true,
        view: await loadPromptView(call),
        summary: parsed.summary,
        previousBody: gate.currentBody,
        corrections: gate.corrections.length,
        usage,
      };
    },
  );
  if (!run.done) {
    // The model answered and its answer could not be kept.
    console.error(
      `[whatsapp-agent] a suggestion that cost ${spent.cents} cents could not be saved (${run.error})`,
    );
    return { ok: false, error: toError(run.error), usage };
  }
  return run.value;
}
