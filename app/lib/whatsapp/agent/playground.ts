import { z } from "zod";
import { canaryWallClockToUtc } from "@/lib/campaigns/visit-time";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import {
  AGENT_CALL_DEADLINE_MS,
  asAdmin,
  Broke,
  databaseAnswered,
  type AdminCall,
  type AdminFailure,
  type AdminReadFailure,
} from "./admin-call";
import { runAgentTurn } from "./loop";
import { resolveAgentApiKey } from "./api-key";
import { createAnthropicModel } from "./model";
import { checkPlainText } from "./plain-text";
import { assemblePrompt, type AssembledPrompt } from "./prompt";
import { resolveRunPrompt } from "./prompts";
import {
  canaryDay,
  createAgentTools,
  defaultToolDeps,
  type AgentToolDeps,
} from "./tools";
import type {
  AgentLocale,
  AgentModel,
  AgentSession,
  PromptSource,
  TokenUsage,
  TranscriptEntry,
  TurnTrace,
} from "./types";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * The agent's playground (phase 2a): a test conversation with the real loop
 * and the real tools in rehearsal, as a pretend client. Nothing here talks to
 * a client, sends anything to WhatsApp or touches a conversation, a booking
 * or a contact: the tools only read, and `handoff_to_team` only says it
 * WOULD hand over. What is written is the test conversation itself
 * (`whatsapp_agent_playground_sessions`).
 *
 * SERVER ONLY, and deliberately not a `"use server"` module: the Server
 * Actions of `app/actions/whatsapp-agent.ts` are a thin door onto the quick
 * operations here, and a TURN is the route `POST
 * /api/dashboard/whatsapp-agent/turn` (it can take most of a minute, and Next
 * runs a page's actions one at a time, so a turn would hold up every save and
 * rating queued behind it). Everything that is not a database or a model call
 * is a parameter (`PlaygroundDeps`) so a test hands in a scripted model, fake
 * tools, a clock and a limiter.
 *
 * THE ONLY MODULE THAT NAMES THE SESSIONS TABLE (`agent-writes.test.ts` fails
 * if another does); the ratings read a session through `readOwnSession`.
 *
 * WHO. Administrators only (`asAdmin`), and each test conversation is its
 * creator's: another administrator's id is `not_found`, for a turn, a list, a
 * read and a rating alike. The conversation may carry a real client's
 * bookings (a persona that is an existing contact), so it is not a shared
 * page.
 *
 * A TURN IN THREE PHASES, because the door's deadline is a few seconds and a
 * turn is a model call:
 *
 *   1. THE GATE (inside the door): the input, whether the model is
 *      configured, the caller's brake, the session (its own, under 30 turns,
 *      nobody running it, the prompt still the one it was made with), the
 *      day's spending under the cap, who the pretend client is. It only reads.
 *   2. THE MODEL (outside the door, under a hard wall): `runAgentTurn`, with a
 *      deadline that leaves room for the third phase inside the route's 60
 *      seconds.
 *   3. THE SAVE (inside the door again): the two lines of the conversation,
 *      their trace, the turn count and the cost, written on the instant the
 *      gate read (compare-and-set). A turn that FAILED appends nothing but
 *      still adds what it cost to the session, because the daily cap is the
 *      sum of those costs and a failed call that was billed must count.
 *
 * ONE PROMPT PER CONVERSATION. A session stores which prompt it was made with
 * (`prompt_source`, `prompt_version`, `prompt_hash` of the stable text: the
 * limits and the editable text). The draft can be edited between two turns;
 * if the text that would answer now is not the one the conversation began
 * with, the turn is `prompt_changed` and NOTHING is spent: the screen offers
 * «Nueva conversación» (`newConversationCore`, which makes a fresh session
 * with the same pretend client on the text as it is now). Otherwise a rating
 * on an early line would be stamped with a prompt that did not write it.
 *
 * COST. `cost_cents` is fractional cents. The daily cap
 * (`AGENT_PLAYGROUND_DAILY_CAP_CENTS`, default 500, only a positive finite
 * number is taken) is checked BEFORE the call against the sum of
 * `cost_cents` of the sessions touched today in the Canaries' day, everybody's;
 * a turn that starts under the cap can end over it by what one turn costs. A
 * read of the spending that fails refuses the turn (fail closed). Sessions
 * are summed whole by the day they were last touched, so one that crosses
 * midnight counts all its cost on the second day: the cap errs on the safe
 * side.
 *
 * CONCURRENCY. Two turns on one conversation would both read the same
 * transcript. Within an instance the second is `busy` (an in-memory guard);
 * across instances the save is a compare-and-set on `updated_at`, so a
 * turn that lost the race writes nothing to the conversation and is `stale`.
 * The gap that remains and is accepted: such a turn was paid for and, losing,
 * has its cost added in a second attempt that can itself fail (it is logged).
 * The conversation is one person's, so this needs two tabs on two instances.
 */

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** Turns (one client message and its reply) in one conversation. */
export const MAX_PLAYGROUND_TURNS = 30;
/** The longest message the pretend client sends: a WhatsApp message's own. */
export const MAX_PLAYGROUND_TEXT = 4096;
/** Conversations the list shows. */
export const SESSION_LIST_LIMIT = 20;

export const DAILY_CAP_ENV = "AGENT_PLAYGROUND_DAILY_CAP_CENTS";
export const DEFAULT_DAILY_CAP_CENTS = 500;

/** Turns per minute per administrator: a brake on a stuck button, not a budget. */
export const TURN_RATE = { max: 12, windowMs: 60_000 } as const;
/** New conversations per ten minutes per administrator. */
export const SESSION_RATE = { max: 20, windowMs: 600_000 } as const;

const turnLimiter = createRateLimiter(TURN_RATE);
const sessionLimiter = createRateLimiter(SESSION_RATE);

/**
 * How a turn is fitted into the route's 60 seconds (`maxDuration`): the
 * model gets what is left after the gate, minus the room the save needs
 * (`persistReserveMs`), and its own deadline is `overshootMs` shorter than the
 * wall (the loop checks its deadline between calls, and the call it starts
 * just before can still run its own timeout and its single retry).
 */
export type TurnTiming = {
  budgetMs: number;
  persistReserveMs: number;
  overshootMs: number;
};
export const TURN_TIMING: TurnTiming = {
  budgetMs: 60_000,
  persistReserveMs: 8_000,
  overshootMs: 10_000,
};
/** The deadline of the save that follows the model. */
export const PERSIST_DEADLINE_MS = 5_000;

/** The cap in cents: a positive finite number of the environment, else the default. */
export function dailyCapCents(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env[DAILY_CAP_ENV]?.trim();
  if (!raw) return DEFAULT_DAILY_CAP_CENTS;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_DAILY_CAP_CENTS;
}

/** The instant today began in the Canaries (not the server's midnight), as ISO. */
export function canaryDayStartIso(now: Date): string {
  return canaryWallClockToUtc(canaryDay(now), "00:00").toISOString();
}

// ---------------------------------------------------------------------------
// What the screen is given
// ---------------------------------------------------------------------------

export type PersonaView =
  | { kind: "fictional"; locale: AgentLocale | null }
  | { kind: "contact"; contactId: string; name: string | null };

export type SessionSummary = {
  id: string;
  persona: PersonaView;
  promptSource: PromptSource;
  promptVersion: number;
  /**
   * Identity of the text that answers (the limits and the editable text, 16 hex
   * characters): a draft edited in place keeps its version number, so this is
   * what tells two conversations were made on the same text.
   */
  promptHash: string;
  turns: number;
  turnsLeft: number;
  /** Fractional cents. */
  costCents: number;
  createdAt: string;
  updatedAt: string;
};

export type SessionDetail = SessionSummary & { transcript: TranscriptEntry[] };

export type Budget = {
  /** Cents spent today, in the Canaries, by everybody's conversations. */
  spentCents: number;
  capCents: number;
};

export type SessionError =
  | AdminFailure
  | "invalid"
  | "rate_limited"
  | "not_found"
  | "no_prompt"
  | "contact_not_found";

export type SessionReply =
  { ok: true; session: SessionDetail } | { ok: false; error: SessionError };

export type SessionListReply =
  | { ok: true; sessions: SessionSummary[]; budget: Budget }
  | { ok: false; error: AdminReadFailure };

export type TurnUsage = TokenUsage & {
  /** What THIS turn cost, in fractional cents. */
  costCents: number;
  /** What the whole conversation has cost. */
  sessionCostCents: number;
  turns: number;
  turnsLeft: number;
  /** Today's spending, this turn included, against the cap. */
  dailyCostCents: number;
  dailyCapCents: number;
};

export type TurnError =
  | AdminFailure
  | "invalid"
  | "not_found"
  | "rate_limited"
  | "busy"
  | "stale"
  | "not_configured"
  | "turn_limit"
  | "daily_cap"
  | "no_prompt"
  | "prompt_changed"
  | "contact_not_found"
  | "refused"
  | "max_tokens"
  | "tool_limit"
  | "empty_reply"
  | "model_error";

export type TurnReply =
  | {
      ok: true;
      /** The agent's line, as it was appended to the conversation. */
      message: { index: number; text: string; at: string };
      /** The index of the pretend client's line just before it. */
      clientIndex: number;
      trace: TurnTrace;
      usage: TurnUsage;
    }
  | {
      ok: false;
      error: TurnError;
      /** A turn that reached the model and failed: what it did and cost. */
      trace?: TurnTrace;
      partialText?: string | null;
      usage?: Pick<TurnUsage, "costCents" | "dailyCostCents" | "dailyCapCents">;
    };

// ---------------------------------------------------------------------------
// Dependencies (a test hands in its own)
// ---------------------------------------------------------------------------

export type PlaygroundDeps = {
  /**
   * The model. Default: Anthropic's, with the key an administrator stored on
   * the agent's screen (else the server's `ANTHROPIC_API_KEY`, else none).
   */
  model?: AgentModel;
  /** What the tools read. Default: the real reads. */
  toolDeps?: AgentToolDeps;
  now?: () => Date;
  /** Milliseconds, for the time left of a turn. */
  clock?: () => number;
  turnLimiter?: RateLimiter;
  sessionLimiter?: RateLimiter;
  env?: Record<string, string | undefined>;
  timing?: Partial<TurnTiming>;
  /** The loop's `minAttemptMs`, which only a test changes. */
  minAttemptMs?: number;
  /** The door's deadline of the gate, and of the other quick calls. */
  deadlineMs?: number;
  persistDeadlineMs?: number;
};

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const SESSION_COLUMNS =
  "id, created_by, prompt_version, prompt_source, prompt_hash, persona, transcript, turns, cost_cents, created_at, updated_at";
const SUMMARY_COLUMNS =
  "id, created_by, prompt_version, prompt_source, prompt_hash, persona, turns, cost_cents, created_at, updated_at";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isLocale = (value: unknown): value is AgentLocale =>
  value === "es" || value === "en";
const asArray = (data: unknown): unknown[] => (Array.isArray(data) ? data : []);

/** A persona as stored, with the language a fictional client was given. */
type StoredPersona =
  | { kind: "fictional"; locale?: AgentLocale }
  | { kind: "contact"; contact_id: string };

function readPersona(raw: unknown): StoredPersona {
  const persona = raw as Record<string, unknown> | null;
  if (persona?.kind === "fictional") {
    return isLocale(persona.locale)
      ? { kind: "fictional", locale: persona.locale }
      : { kind: "fictional" };
  }
  if (
    persona?.kind === "contact" &&
    typeof persona.contact_id === "string" &&
    UUID.test(persona.contact_id)
  ) {
    return { kind: "contact", contact_id: persona.contact_id };
  }
  throw new Error("a playground session has a persona it cannot hold");
}

function readTranscript(raw: unknown): TranscriptEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error("a playground session has no transcript");
  }
  for (const [i, entry] of raw.entries()) {
    const line = entry as Record<string, unknown> | null;
    if (
      !line ||
      line.index !== i ||
      (line.role !== "client" && line.role !== "agent") ||
      typeof line.text !== "string" ||
      typeof line.at !== "string" ||
      (line.role === "agent" && typeof line.trace !== "object")
    ) {
      throw new Error(
        "a line of a playground session is not what it should be",
      );
    }
  }
  return raw as TranscriptEntry[];
}

/** A session as the server holds it (the transcript only when it was read). */
export type SessionRecord = {
  id: string;
  createdBy: string;
  promptVersion: number;
  promptSource: PromptSource;
  promptHash: string;
  persona: StoredPersona;
  transcript: TranscriptEntry[];
  turns: number;
  costCents: number;
  createdAt: string;
  updatedAt: string;
};

function readSession(raw: unknown, withTranscript: boolean): SessionRecord {
  const row = raw as Record<string, unknown> | null;
  const cost = Number(row?.cost_cents);
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.created_by !== "string" ||
    typeof row.prompt_version !== "number" ||
    (row.prompt_source !== "draft" && row.prompt_source !== "published") ||
    typeof row.prompt_hash !== "string" ||
    typeof row.turns !== "number" ||
    !Number.isFinite(cost) ||
    typeof row.created_at !== "string" ||
    typeof row.updated_at !== "string"
  ) {
    throw new Error(
      "a row of the playground sessions is not what it should be",
    );
  }
  return {
    id: row.id,
    createdBy: row.created_by,
    promptVersion: row.prompt_version,
    promptSource: row.prompt_source,
    promptHash: row.prompt_hash,
    persona: readPersona(row.persona),
    transcript: withTranscript ? readTranscript(row.transcript) : [],
    turns: row.turns,
    costCents: cost,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * The administrator's OWN conversation with this id, with its transcript, or
 * null (no such one, or somebody else's: the two are not told apart). The
 * ratings read a session through this.
 */
export async function readOwnSession(
  call: AdminCall,
  sessionId: string,
): Promise<SessionRecord | null> {
  if (!UUID.test(sessionId)) return null;
  const rows = asArray(
    await call.rows(
      "read the playground session",
      call.db
        .from("whatsapp_agent_playground_sessions")
        .select(SESSION_COLUMNS)
        .eq("id", sessionId)
        .eq("created_by", call.admin.userId)
        .limit(1),
    ),
  );
  return rows[0] === undefined ? null : readSession(rows[0], true);
}

// ---------------------------------------------------------------------------
// Who the pretend client is
// ---------------------------------------------------------------------------

/** What the server decided about the pretend client: nothing the model can change. */
type PersonaContext = {
  contactId: string | null;
  /** For names and links (`AgentSession.locale`). */
  locale: AgentLocale;
  /** What her record says, for the prompt's context. */
  clientLocale: AgentLocale | null;
  firstName: string | null;
  knownContact: boolean;
  /** For the screen. */
  view: PersonaView;
};

type ContactRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_language: string | null;
};

/** The name the screen shows for a contact, or null when her record has none. */
function contactName(contact: ContactRow): string | null {
  return (
    [contact.first_name, contact.last_name]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ") || null
  );
}

/**
 * The pretend client. A fictional one has no record and no bookings. An
 * existing contact is read from the database: her first name and language go
 * into the prompt's context, and her id into the session the tools read, so
 * `my_bookings` answers with HER real bookings, exactly as it would for her
 * number. Only an administrator can see them (the whole call is behind the
 * door), and they reach the model and are stored with the conversation.
 */
async function loadPersona(
  call: AdminCall,
  persona: StoredPersona,
): Promise<PersonaContext | "contact_not_found"> {
  if (persona.kind === "fictional") {
    return {
      contactId: null,
      locale: persona.locale ?? "es",
      clientLocale: persona.locale ?? null,
      firstName: null,
      knownContact: false,
      view: { kind: "fictional", locale: persona.locale ?? null },
    };
  }
  const rows = asArray(
    await call.rows(
      "read the contact of the persona",
      call.db
        .from("contacts")
        .select("id, first_name, last_name, preferred_language")
        .eq("id", persona.contact_id)
        .limit(1),
    ),
  );
  if (rows[0] === undefined) return "contact_not_found";
  const contact = rows[0] as ContactRow;
  // Only `es` is Spanish; English, nothing or anything else is English, as
  // everywhere else the contact's language is read.
  const locale: AgentLocale = contact.preferred_language === "es" ? "es" : "en";
  const name = contactName(contact);
  return {
    contactId: contact.id,
    locale,
    clientLocale: locale,
    firstName: contact.first_name?.trim() || null,
    knownContact: true,
    view: { kind: "contact", contactId: contact.id, name },
  };
}

/** The prompt as the loop will get it, for this pretend client at this moment. */
function assembleFor(
  body: string,
  persona: PersonaContext,
  now: Date,
): AssembledPrompt {
  return assemblePrompt({
    editable: body,
    context: {
      now,
      clientLocale: persona.clientLocale,
      knownContact: persona.knownContact,
      contactFirstName: persona.firstName,
    },
  });
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function summaryOf(
  record: SessionRecord,
  persona: PersonaView,
): SessionSummary {
  return {
    id: record.id,
    persona,
    promptSource: record.promptSource,
    promptVersion: record.promptVersion,
    promptHash: record.promptHash,
    turns: record.turns,
    turnsLeft: Math.max(0, MAX_PLAYGROUND_TURNS - record.turns),
    costCents: record.costCents,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** What the screen shows of a persona; a contact that is gone has no name. */
async function personaView(
  call: AdminCall,
  persona: StoredPersona,
): Promise<PersonaView> {
  if (persona.kind === "fictional") {
    return { kind: "fictional", locale: persona.locale ?? null };
  }
  const loaded = await loadPersona(call, persona);
  return loaded === "contact_not_found"
    ? { kind: "contact", contactId: persona.contact_id, name: null }
    : loaded.view;
}

/** Cents spent today in the Canaries by every conversation touched today. */
export async function readDailySpend(
  call: AdminCall,
  now: Date,
): Promise<number> {
  const rows = await call.paged<{ cost_cents: unknown }>(
    "read today's spending",
    "the playground's spending",
    (from, to) =>
      call.db
        .from("whatsapp_agent_playground_sessions")
        .select("cost_cents")
        .gte("updated_at", canaryDayStartIso(now))
        .order("id", { ascending: true })
        .range(from, to),
  );
  let total = 0;
  for (const row of rows) {
    const cost = Number(row.cost_cents);
    // A cost that is not a number cannot be told from a free one: refuse.
    if (!Number.isFinite(cost)) {
      throw new Error("a playground session has a cost that is not a number");
    }
    total += cost;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Spending that is not a conversation
// ---------------------------------------------------------------------------

/**
 * What a model call that is NOT a turn of a conversation (the suggestion of a
 * change to the prompt) is written down as, so the daily cap sees it: the cap
 * is the sum of `cost_cents` of the sessions touched today, and a call that
 * added its cost nowhere would be invisible to it. It is an EMPTY session (no
 * turns, no transcript) whose `prompt_hash` is this marker instead of a hash of
 * a prompt: no turn can run on it (the gate reads the hash and answers
 * `prompt_changed`) and the administrator's list of conversations leaves it
 * out. One entry per call, never updated.
 */
export const SPEND_ENTRY_HASH = "spend:suggestion";

/**
 * Writes the cost of a model call that had no conversation of its own. Inside
 * an `asAdmin` callback (it takes the `call`), so it is the signed-in
 * administrator's, within the deadline. A cost of nothing writes nothing.
 * Returns false when the database refused (the caller logs what it cost: the
 * work it paid for must not be lost with it).
 */
export async function recordSpend(
  call: AdminCall,
  entry: { costCents: number; promptVersion: number; at: string },
): Promise<boolean> {
  if (!(entry.costCents > 0)) return true;
  call.wrote = true;
  const { error } = (await call.run(
    "record the spending of a suggestion",
    call.db.from("whatsapp_agent_playground_sessions").insert({
      created_by: call.admin.userId,
      prompt_version: Math.max(1, Math.floor(entry.promptVersion)),
      prompt_source: "draft",
      prompt_hash: SPEND_ENTRY_HASH,
      persona: { kind: "fictional" },
      transcript: [],
      turns: 0,
      cost_cents: entry.costCents,
      created_at: entry.at,
      updated_at: entry.at,
    }),
  )) as { error: unknown };
  if (error) {
    if (databaseAnswered(error)) call.wrote = false;
    console.error(
      `[whatsapp-agent] a suggestion cost ${entry.costCents} cents and its spending could not be recorded`,
      loggable(error),
    );
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Quick calls: create, list, read, new conversation
// ---------------------------------------------------------------------------

const personaSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("fictional"),
    locale: z.enum(["es", "en"]).optional(),
  }),
  z.strictObject({
    kind: z.literal("contact"),
    contactId: z.string().regex(UUID),
  }),
]);

const createSchema = z.strictObject({
  persona: personaSchema,
  source: z.enum(["draft", "published"]),
});

const newConversationSchema = z.strictObject({
  fromSessionId: z.string().regex(UUID),
});
const sessionIdSchema = z.string().regex(UUID);

function storedPersonaOf(input: z.infer<typeof personaSchema>): StoredPersona {
  return input.kind === "fictional"
    ? input.locale
      ? { kind: "fictional", locale: input.locale }
      : { kind: "fictional" }
    : { kind: "contact", contact_id: input.contactId.toLowerCase() };
}

/** Makes a conversation: the prompt, the pretend client, and an empty transcript. */
async function createSession(
  call: AdminCall,
  persona: StoredPersona,
  source: PromptSource,
  deps: PlaygroundDeps,
): Promise<SessionReply> {
  const limiter = deps.sessionLimiter ?? sessionLimiter;
  if (!limiter.take(call.admin.userId)) {
    return { ok: false, error: "rate_limited" };
  }
  const now = deps.now?.() ?? new Date();
  const prompt = await resolveRunPrompt(call, source);
  if (!prompt) return { ok: false, error: "no_prompt" };
  const loaded = await loadPersona(call, persona);
  if (loaded === "contact_not_found") {
    return { ok: false, error: "contact_not_found" };
  }
  const assembled = assembleFor(prompt.body, loaded, now);

  const at = now.toISOString();
  call.wrote = true;
  const { data, error } = (await call.run(
    "start the playground session",
    call.db
      .from("whatsapp_agent_playground_sessions")
      .insert({
        created_by: call.admin.userId,
        prompt_version: prompt.version,
        prompt_source: source,
        prompt_hash: assembled.stableHash,
        persona,
        transcript: [],
        turns: 0,
        cost_cents: 0,
        created_at: at,
        updated_at: at,
      })
      .select(SESSION_COLUMNS)
      .single(),
  )) as { data: unknown; error: unknown };
  if (error) {
    if (databaseAnswered(error)) call.wrote = false;
    throw new Broke("start the playground session", error);
  }
  const record = readSession(data, true);
  return {
    ok: true,
    session: {
      ...summaryOf(record, loaded.view),
      transcript: record.transcript,
    },
  };
}

const sessionFailure = (error: AdminReadFailure): SessionReply => ({
  ok: false,
  error: error === "too_large" ? "failed" : error,
});

/**
 * Starts a conversation with a pretend client (`{ persona, source }`): a
 * fictional one, or an existing contact whose bookings the agent will read.
 */
export async function startSessionCore(
  accessToken: string | null,
  raw: unknown,
  deps: PlaygroundDeps = {},
): Promise<SessionReply> {
  const run = await asAdmin(
    accessToken,
    deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
    "start a playground session",
    async (call): Promise<SessionReply> => {
      const input = createSchema.safeParse(raw);
      if (!input.success) return { ok: false, error: "invalid" };
      return createSession(
        call,
        storedPersonaOf(input.data.persona),
        input.data.source,
        deps,
      );
    },
  );
  return run.done ? run.value : sessionFailure(run.error);
}

/**
 * «Nueva conversación» (`{ fromSessionId }`): a fresh conversation with the
 * same pretend client and the same prompt choice as one of the
 * administrator's own, on the text as it is NOW (so an edited draft is what
 * the new one tests).
 */
export async function newConversationCore(
  accessToken: string | null,
  raw: unknown,
  deps: PlaygroundDeps = {},
): Promise<SessionReply> {
  const run = await asAdmin(
    accessToken,
    deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
    "start a new playground conversation",
    async (call): Promise<SessionReply> => {
      const input = newConversationSchema.safeParse(raw);
      if (!input.success) return { ok: false, error: "invalid" };
      const from = await readOwnSession(call, input.data.fromSessionId);
      if (!from) return { ok: false, error: "not_found" };
      return createSession(call, from.persona, from.promptSource, deps);
    },
  );
  return run.done ? run.value : sessionFailure(run.error);
}

/** The administrator's recent conversations, and what has been spent today. */
export async function listSessionsCore(
  accessToken: string | null,
  deps: PlaygroundDeps = {},
): Promise<SessionListReply> {
  const run = await asAdmin(
    accessToken,
    deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
    "list the playground sessions",
    async (call): Promise<SessionListReply> => {
      const now = deps.now?.() ?? new Date();
      const rows = asArray(
        await call.rows(
          "read the playground sessions",
          call.db
            .from("whatsapp_agent_playground_sessions")
            .select(SUMMARY_COLUMNS)
            .eq("created_by", call.admin.userId)
            // The spending of a suggestion is not a conversation to open.
            .neq("prompt_hash", SPEND_ENTRY_HASH)
            .order("updated_at", { ascending: false })
            .limit(SESSION_LIST_LIMIT),
        ),
      );
      const records = rows.map((row) => readSession(row, false));

      // The names of the contacts the conversations pretend to be, in one read.
      const ids = [
        ...new Set(
          records.flatMap((record) =>
            record.persona.kind === "contact"
              ? [record.persona.contact_id]
              : [],
          ),
        ),
      ];
      const names = new Map<string, string | null>();
      if (ids.length > 0) {
        const contacts = asArray(
          await call.rows(
            "read the contacts of the personas",
            call.db
              .from("contacts")
              .select("id, first_name, last_name, preferred_language")
              .in("id", ids),
          ),
        ) as ContactRow[];
        for (const contact of contacts) {
          names.set(contact.id, contactName(contact));
        }
      }

      const sessions = records.map((record) =>
        summaryOf(
          record,
          record.persona.kind === "fictional"
            ? { kind: "fictional", locale: record.persona.locale ?? null }
            : {
                kind: "contact",
                contactId: record.persona.contact_id,
                name: names.get(record.persona.contact_id) ?? null,
              },
        ),
      );
      return {
        ok: true,
        sessions,
        budget: {
          spentCents: await readDailySpend(call, now),
          capCents: dailyCapCents(deps.env),
        },
      };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

/** One of the administrator's conversations with its transcript. */
export async function getSessionCore(
  accessToken: string | null,
  sessionId: unknown,
  deps: PlaygroundDeps = {},
): Promise<SessionReply> {
  const run = await asAdmin(
    accessToken,
    deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
    "read a playground session",
    async (call): Promise<SessionReply> => {
      const id = sessionIdSchema.safeParse(sessionId);
      if (!id.success) return { ok: false, error: "invalid" };
      const record = await readOwnSession(call, id.data);
      if (!record) return { ok: false, error: "not_found" };
      return {
        ok: true,
        session: {
          ...summaryOf(record, await personaView(call, record.persona)),
          transcript: record.transcript,
        },
      };
    },
  );
  return run.done ? run.value : sessionFailure(run.error);
}

// ---------------------------------------------------------------------------
// A turn
// ---------------------------------------------------------------------------

const turnSchema = z.strictObject({
  sessionId: z.string().regex(UUID),
  text: z.string(),
});

/** Conversations with a turn running in THIS instance. */
const running = new Set<string>();

/** What the gate hands to the model phase. */
type Gate = {
  record: SessionRecord;
  adminId: string;
  text: string;
  persona: PersonaContext;
  assembled: AssembledPrompt;
  spentTodayCents: number;
  capCents: number;
  startedAtIso: string;
  /** The key the model is called with; null when a test hands the model in. */
  apiKey: string | null;
};

type GateResult = { ok: true; gate: Gate } | { ok: false; error: TurnError };

/** Everything that decides whether a turn may begin. It only reads. */
async function openGate(
  call: AdminCall,
  raw: unknown,
  deps: PlaygroundDeps,
  claim: { id: string | null },
): Promise<GateResult> {
  const input = turnSchema.safeParse(raw);
  if (!input.success) return { ok: false, error: "invalid" };
  const text = checkPlainText(input.data.text, {
    max: MAX_PLAYGROUND_TEXT,
    multiline: true,
  });
  if (!text.ok) return { ok: false, error: "invalid" };

  // Before anything else is read or spent: with no key there is nothing to
  // run. The key is the one stored from the screen (else the server's own),
  // read here, behind the role check; a model handed in by a test needs none.
  const apiKey =
    deps.model !== undefined ? null : await resolveAgentApiKey(call);
  if (deps.model === undefined && apiKey === null) {
    return { ok: false, error: "not_configured" };
  }

  const adminId = call.admin.userId;
  if (!(deps.turnLimiter ?? turnLimiter).take(adminId)) {
    return { ok: false, error: "rate_limited" };
  }

  const record = await readOwnSession(call, input.data.sessionId);
  if (!record) return { ok: false, error: "not_found" };
  if (record.turns >= MAX_PLAYGROUND_TURNS) {
    return { ok: false, error: "turn_limit" };
  }
  if (running.has(record.id)) return { ok: false, error: "busy" };
  // Taken in the same breath as it is checked (nothing is awaited between the
  // two), and released by the caller whatever happens next, a timeout of this
  // very call included.
  running.add(record.id);
  claim.id = record.id;

  const now = deps.now?.() ?? new Date();
  const capCents = dailyCapCents(deps.env);
  const spentTodayCents = await readDailySpend(call, now);
  if (spentTodayCents >= capCents) return { ok: false, error: "daily_cap" };

  const prompt = await resolveRunPrompt(call, record.promptSource);
  if (!prompt) return { ok: false, error: "no_prompt" };
  const persona = await loadPersona(call, record.persona);
  if (persona === "contact_not_found") {
    return { ok: false, error: "contact_not_found" };
  }
  const assembled = assembleFor(prompt.body, persona, now);
  // The conversation was begun on another text: nothing is spent.
  if (assembled.stableHash !== record.promptHash) {
    return { ok: false, error: "prompt_changed" };
  }

  return {
    ok: true,
    gate: {
      record,
      adminId,
      text: text.text.trim(),
      persona,
      assembled,
      spentTodayCents,
      capCents,
      startedAtIso: now.toISOString(),
      apiKey,
    },
  };
}

const FAILURE_KEY = {
  not_configured: "not_configured",
  refused: "refused",
  max_tokens: "max_tokens",
  tool_limit: "tool_limit",
  timeout: "timeout",
  empty_reply: "empty_reply",
  model_error: "model_error",
} as const;

/**
 * Runs one turn of the conversation: the pretend client's `text` in, the
 * agent's reply (or why there is none), its trace and what it cost out.
 * `raw` is `{ sessionId, text }`. Never throws.
 */
export async function runTurnCore(
  accessToken: string | null,
  raw: unknown,
  deps: PlaygroundDeps = {},
): Promise<TurnReply> {
  const clock = deps.clock ?? Date.now;
  const began = clock();
  const timing = { ...TURN_TIMING, ...deps.timing };

  // The conversation this call put in `running`, to be released on every way out.
  const claim: { id: string | null } = { id: null };
  try {
    // 1. The gate.
    const gated = await asAdmin(
      accessToken,
      deps.deadlineMs ?? AGENT_CALL_DEADLINE_MS,
      "begin a playground turn",
      (call) => openGate(call, raw, deps, claim),
    );
    if (!gated.done) return { ok: false, error: toTurnError(gated.error) };
    if (!gated.value.ok) return { ok: false, error: gated.value.error };
    const gate = gated.value.gate;

    // 2. The model, outside the door and under a hard wall.
    const left = timing.budgetMs - (clock() - began) - timing.persistReserveMs;
    const loopDeadlineMs = left - timing.overshootMs;
    if (loopDeadlineMs <= 0) return { ok: false, error: "timeout" };

    const model =
      deps.model ?? createAnthropicModel({ apiKey: gate.apiKey ?? undefined });
    const tools = createAgentTools(deps.toolDeps ?? defaultToolDeps());
    const session: AgentSession = {
      mode: "rehearsal",
      contactId: gate.persona.contactId,
      locale: gate.persona.locale,
      now: deps.now ?? (() => new Date()),
    };

    let wall: ReturnType<typeof setTimeout> | undefined;
    const turn = await Promise.race([
      runAgentTurn({
        model,
        prompt: gate.assembled,
        tools,
        session,
        history: gate.record.transcript.map((line) => ({
          role: line.role,
          text: line.text,
        })),
        message: gate.text,
        deadlineMs: loopDeadlineMs,
        clock,
        ...(deps.minAttemptMs !== undefined
          ? { minAttemptMs: deps.minAttemptMs }
          : {}),
      }),
      new Promise<"wall">((resolve) => {
        wall = setTimeout(() => resolve("wall"), left);
      }),
    ]).finally(() => clearTimeout(wall));
    if (turn === "wall") {
      // The call was left running and its cost is unknown: say so loudly.
      console.error(
        "[whatsapp-agent] a playground turn passed its hard wall; its cost is not recorded",
      );
      return { ok: false, error: "timeout" };
    }

    // 3. The save.
    return await save(accessToken, gate, turn, deps);
  } catch (error) {
    console.error(
      "[whatsapp-agent] a playground turn failed:",
      loggable(error),
    );
    return { ok: false, error: "failed" };
  } finally {
    if (claim.id) running.delete(claim.id);
  }
}

const toTurnError = (error: AdminReadFailure): TurnError =>
  error === "too_large" ? "failed" : error;

/**
 * Writes what the turn did, on the instant the gate read the conversation.
 * Success appends the two lines and counts the turn; failure appends nothing
 * and only adds what the call cost.
 */
async function save(
  accessToken: string | null,
  gate: Gate,
  turn: Awaited<ReturnType<typeof runAgentTurn>>,
  deps: PlaygroundDeps,
): Promise<TurnReply> {
  const { record } = gate;
  const cost = turn.trace.costCents;
  const run = await asAdmin(
    accessToken,
    deps.persistDeadlineMs ?? PERSIST_DEADLINE_MS,
    "save a playground turn",
    async (call): Promise<TurnReply> => {
      // The same person who began the turn (the token is checked afresh).
      if (call.admin.userId !== gate.adminId) {
        return { ok: false, error: "forbidden" };
      }
      const at = (deps.now?.() ?? new Date()).toISOString();
      const write = async (
        patch: Record<string, unknown>,
        onToken: string,
      ): Promise<boolean> => {
        call.wrote = true;
        const { data, error } = (await call.run(
          "save the turn",
          call.db
            .from("whatsapp_agent_playground_sessions")
            .update(patch)
            .eq("id", record.id)
            .eq("created_by", gate.adminId)
            .eq("updated_at", onToken)
            .select("id"),
        )) as { data: unknown; error: unknown };
        if (error) {
          if (databaseAnswered(error)) call.wrote = false;
          throw new Broke("save the turn", error);
        }
        if (asArray(data).length === 0) {
          call.wrote = false;
          return false;
        }
        return true;
      };

      /** The cost alone, on whatever the conversation is now (one retry). */
      const chargeOnly = async (): Promise<boolean> => {
        if (cost <= 0) return true;
        const fresh = await readOwnSession(call, record.id);
        if (!fresh) return false;
        return write(
          {
            cost_cents: fresh.costCents + cost,
            updated_at: at,
          },
          fresh.updatedAt,
        );
      };

      const usageFor = (sessionCost: number, turns: number): TurnUsage => ({
        ...turn.trace.usage,
        costCents: cost,
        sessionCostCents: sessionCost,
        turns,
        turnsLeft: Math.max(0, MAX_PLAYGROUND_TURNS - turns),
        dailyCostCents: gate.spentTodayCents + cost,
        dailyCapCents: gate.capCents,
      });

      if (!turn.ok) {
        // A turn that failed leaves the conversation as it was, and its cost.
        if (cost > 0) {
          const landed = await write(
            { cost_cents: record.costCents + cost, updated_at: at },
            record.updatedAt,
          );
          if (!landed && !(await chargeOnly())) {
            console.error(
              `[whatsapp-agent] a failed turn cost ${cost} cents and could not be added to its conversation`,
            );
          }
        }
        return {
          ok: false,
          error: FAILURE_KEY[turn.error],
          trace: turn.trace,
          partialText: turn.partialText,
          usage: {
            costCents: cost,
            dailyCostCents: gate.spentTodayCents + cost,
            dailyCapCents: gate.capCents,
          },
        };
      }

      const clientIndex = record.transcript.length;
      const transcript: TranscriptEntry[] = [
        ...record.transcript,
        {
          index: clientIndex,
          role: "client",
          text: gate.text,
          at: gate.startedAtIso,
        },
        {
          index: clientIndex + 1,
          role: "agent",
          text: turn.reply,
          at,
          trace: turn.trace,
        },
      ];
      const sessionCost = record.costCents + cost;
      const turns = record.turns + 1;
      const landed = await write(
        { transcript, turns, cost_cents: sessionCost, updated_at: at },
        record.updatedAt,
      );
      if (!landed) {
        // Another instance wrote the conversation meanwhile: this turn is not
        // part of it, but it was paid for.
        if (!(await chargeOnly())) {
          console.error(
            `[whatsapp-agent] a turn cost ${cost} cents and lost its conversation to another writer`,
          );
        }
        return { ok: false, error: "stale" };
      }
      return {
        ok: true,
        message: { index: clientIndex + 1, text: turn.reply, at },
        clientIndex,
        trace: turn.trace,
        usage: usageFor(sessionCost, turns),
      };
    },
  );
  if (!run.done) {
    // The model answered and its answer could not be kept.
    console.error(
      `[whatsapp-agent] a turn that cost ${cost} cents could not be saved (${run.error})`,
    );
    return { ok: false, error: toTurnError(run.error) };
  }
  return run.value;
}

/** Whether a turn is running in this instance (for tests). */
export const turnsRunning = (): number => running.size;
