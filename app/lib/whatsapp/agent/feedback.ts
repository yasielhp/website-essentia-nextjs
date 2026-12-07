import { z } from "zod";
import {
  AGENT_CALL_DEADLINE_MS,
  asAdmin,
  Broke,
  databaseAnswered,
  type AdminCall,
  type AdminFailure,
  type AdminReadFailure,
} from "./admin-call";
import { checkPlainText, type PlainTextProblem } from "./plain-text";
import { readOwnSession } from "./playground";
import {
  FEEDBACK_REASONS,
  type FeedbackContext,
  type FeedbackRating,
  type FeedbackReason,
  type FeedbackSource,
  type FeedbackStatus,
  type PlaygroundPersona,
} from "./types";

/**
 * The ratings of the agent's answers: «Bien» and «Mal» on each reply of a test
 * conversation (`whatsapp_agent_feedback`), and the list of corrections the
 * «Mal» ones make. What the Server Actions of `app/actions/whatsapp-agent.ts`
 * run.
 *
 * SERVER ONLY, and deliberately not a `"use server"` module (the actions are a
 * thin door onto this). THE ONLY MODULE THAT NAMES THE TABLE
 * (`agent-writes.test.ts` fails if another does); it reads a conversation
 * through `readOwnSession` of the playground, which owns that table.
 *
 * WHO. Administrators only (`asAdmin`). A rating is of the administrator's OWN
 * conversation: somebody else's id, like one that does not exist, is
 * `not_found`. The LIST of corrections is the team's, not one person's: every
 * administrator sees all of them (that is what a correction is for), with who
 * wrote each.
 *
 * WHAT IS RATED, AND WHAT IS KEPT. Only a line of the agent can be rated, and
 * the snapshot is built HERE from the conversation as the server stores it,
 * never from anything the browser sends: the transcript up to and including
 * that line, with the traces (the tool calls and their results), the persona,
 * the hash of the prompt that answered, and the prompt's version. The browser
 * sends the rating, the correction and the note, and the id and position of
 * the line, and nothing that decides what is stored: not the source (always
 * `playground` here; `real` is for the inbox's conversations, phase 2b), not
 * the author, not the status, not the version.
 *
 * «BIEN» needs nothing but an optional note. «MAL» REQUIRES `expectedText`,
 * what the agent should have said (trimmed, 1 to 2000 characters, plain text:
 * a line break is allowed, because a WhatsApp reply has them, and every other
 * control character is refused), enforced here and by the table's CHECK. A
 * reason from `FEEDBACK_REASONS` is optional and only for a «Mal». The
 * snapshot may carry a real client's bookings (a conversation with an existing
 * contact), and it is kept without an end date: see the report of this stage
 * for the retention that is still to be decided.
 *
 * ONE RATING PER PERSON PER LINE (UNIQUE `session_id, message_index,
 * created_by`): rating again REPLACES the earlier one in one statement (an
 * upsert on that key), whole: a change from «Mal» to «Bien» clears the
 * correction and the reason, and the correction goes back to `open` (it is a
 * new opinion, not the one somebody already resolved).
 *
 * THE CORRECTIONS ARE NEVER APPLIED BY THIS CODE. Nothing here, and nothing
 * else in the agent, reads a correction to change the prompt: an administrator
 * reads them and edits the prompt (`prompts.ts`) herself.
 */

const SUMMARY_COLUMNS =
  "id, session_id, message_index, rating, expected_text, reason, note, prompt_version, source, status, created_by, created_at";
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, context`;

export const EXPECTED_TEXT_MAX = 2000;
export const FEEDBACK_NOTE_MAX = 2000;
export const FEEDBACK_PAGE_DEFAULT = 25;
export const FEEDBACK_PAGE_MAX = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_MAX = 2_147_483_647;

// ---------------------------------------------------------------------------
// What the screen is given
// ---------------------------------------------------------------------------

export type FeedbackSummary = {
  id: string;
  sessionId: string;
  messageIndex: number;
  rating: FeedbackRating;
  expectedText: string | null;
  reason: FeedbackReason | null;
  note: string | null;
  promptVersion: number;
  source: FeedbackSource;
  status: FeedbackStatus;
  createdBy: string;
  /** The administrator who is asking wrote it. */
  mine: boolean;
  createdAt: string;
};

/** A line of the list: the rating, and the exchange it is about (no snapshot). */
export type FeedbackListItem = FeedbackSummary & {
  /** What the agent said. */
  agentText: string | null;
  /** What the client had written just before. */
  clientText: string | null;
  /** How many lines of the conversation the snapshot holds. */
  contextLines: number;
};

export type FeedbackDetail = FeedbackSummary & {
  /** The conversation up to the rated line, with its traces. */
  context: FeedbackContext;
};

export type FeedbackField =
  | "sessionId"
  | "messageIndex"
  | "rating"
  | "expectedText"
  | "reason"
  | "note"
  | "id"
  | "status"
  | "filter";

export type FeedbackError =
  | AdminFailure
  /** The input is not what the screen sends; see `field`, and `reason` for the text. */
  | "invalid"
  /** No such conversation (or not the administrator's), line, or correction. */
  | "not_found"
  /** That line is the client's: only the agent's answers are rated. */
  | "not_rateable";

export type FeedbackReply<T> =
  | ({ ok: true } & T)
  | {
      ok: false;
      error: FeedbackError;
      field?: FeedbackField;
      reason?: PlainTextProblem;
    };

export type RateReply = FeedbackReply<{ feedback: FeedbackSummary }>;
export type FeedbackDetailReply = FeedbackReply<{ feedback: FeedbackDetail }>;
export type StatusReply = FeedbackReply<{ feedback: FeedbackSummary }>;

export type FeedbackListReply =
  | {
      ok: true;
      items: FeedbackListItem[];
      /** Hand it back as `before` for the next page; null when this was the last. */
      nextBefore: string | null;
    }
  | { ok: false; error: AdminReadFailure | "invalid"; field?: FeedbackField };

type Options = { deadlineMs?: number; now?: () => Date };

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const RATINGS: readonly FeedbackRating[] = ["good", "bad"];
const STATUSES: readonly FeedbackStatus[] = ["open", "resolved", "dismissed"];
const SOURCES: readonly FeedbackSource[] = ["playground", "real"];
const asArray = (data: unknown): unknown[] => (Array.isArray(data) ? data : []);

function readSummary(raw: unknown, adminId: string): FeedbackSummary {
  const row = raw as Record<string, unknown> | null;
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.session_id !== "string" ||
    typeof row.message_index !== "number" ||
    !RATINGS.includes(row.rating as FeedbackRating) ||
    typeof row.prompt_version !== "number" ||
    !SOURCES.includes(row.source as FeedbackSource) ||
    !STATUSES.includes(row.status as FeedbackStatus) ||
    typeof row.created_by !== "string" ||
    typeof row.created_at !== "string"
  ) {
    throw new Error("a row of the feedback table is not what it should be");
  }
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const reason = text(row.reason);
  return {
    id: row.id,
    sessionId: row.session_id,
    messageIndex: row.message_index,
    rating: row.rating as FeedbackRating,
    expectedText: text(row.expected_text),
    reason: FEEDBACK_REASONS.includes(reason as FeedbackReason)
      ? (reason as FeedbackReason)
      : null,
    note: text(row.note),
    promptVersion: row.prompt_version,
    source: row.source as FeedbackSource,
    status: row.status as FeedbackStatus,
    createdBy: row.created_by,
    mine: row.created_by === adminId,
    createdAt: row.created_at,
  };
}

function readContext(raw: unknown): FeedbackContext {
  const context = raw as Record<string, unknown> | null;
  if (
    !context ||
    !Array.isArray(context.transcript) ||
    typeof context.prompt_hash !== "string"
  ) {
    throw new Error("a rating has a snapshot that is not what it should be");
  }
  return context as unknown as FeedbackContext;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** Text from the screen: trimmed first, then judged as plain text. */
function plain(raw: unknown, max: number, required: boolean) {
  return checkPlainText(typeof raw === "string" ? raw.trim() : raw, {
    max,
    multiline: true,
    required,
  });
}

const rateSchema = z.strictObject({
  sessionId: z.string().regex(UUID),
  messageIndex: z.number().int().min(0).max(INT_MAX),
  rating: z.enum(["good", "bad"]),
  expectedText: z.string().nullish(),
  reason: z.enum(FEEDBACK_REASONS).nullish(),
  note: z.string().nullish(),
});

const FIELDS: readonly FeedbackField[] = [
  "sessionId",
  "messageIndex",
  "rating",
  "expectedText",
  "reason",
  "note",
  "id",
  "status",
  "filter",
];

function fieldOf(error: z.ZodError): FeedbackField | undefined {
  const head = error.issues[0]?.path[0];
  return FIELDS.find((field) => field === head);
}

const refused = <T>(
  error: FeedbackError,
  field?: FeedbackField,
  reason?: PlainTextProblem,
): FeedbackReply<T> => ({
  ok: false,
  error,
  ...(field ? { field } : {}),
  ...(reason ? { reason } : {}),
});

const failed = <T>(error: AdminReadFailure): FeedbackReply<T> =>
  refused(error === "too_large" ? "failed" : error);

// ---------------------------------------------------------------------------
// Rate
// ---------------------------------------------------------------------------

/**
 * Rates one answer of one of the administrator's own test conversations.
 * `raw` is `{ sessionId, messageIndex, rating, expectedText?, reason?, note? }`.
 */
export async function rateAgentMessageCore(
  accessToken: string | null,
  raw: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS, now = () => new Date() }: Options = {},
): Promise<RateReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "rate an agent message",
    async (call): Promise<RateReply> => {
      const input = rateSchema.safeParse(raw);
      if (!input.success) return refused("invalid", fieldOf(input.error));
      const { rating } = input.data;

      let expectedText: string | null = null;
      let reason: FeedbackReason | null = null;
      if (rating === "bad") {
        // What the agent should have said is the point of a «Mal».
        const text = plain(input.data.expectedText, EXPECTED_TEXT_MAX, true);
        if (!text.ok) return refused("invalid", "expectedText", text.reason);
        expectedText = text.text;
        reason = input.data.reason ?? null;
      } else if (input.data.expectedText != null || input.data.reason != null) {
        // A «Bien» needs nothing else, and carries nothing else.
        return refused(
          "invalid",
          input.data.expectedText != null ? "expectedText" : "reason",
        );
      }
      let note: string | null = null;
      if (input.data.note != null) {
        const text = plain(input.data.note, FEEDBACK_NOTE_MAX, false);
        if (!text.ok) return refused("invalid", "note", text.reason);
        note = text.text === "" ? null : text.text;
      }

      const session = await readOwnSession(call, input.data.sessionId);
      if (!session) return refused("not_found", "sessionId");
      const line = session.transcript[input.data.messageIndex];
      if (!line) return refused("not_found", "messageIndex");
      if (line.role !== "agent") {
        return refused("not_rateable", "messageIndex");
      }

      // The snapshot is the conversation as the server holds it, up to and
      // including the line that was rated.
      const context: FeedbackContext = {
        transcript: session.transcript.slice(0, input.data.messageIndex + 1),
        persona: session.persona as PlaygroundPersona,
        prompt_hash: session.promptHash,
      };

      call.wrote = true;
      const { data, error } = (await call.run(
        "save the rating",
        call.db
          .from("whatsapp_agent_feedback")
          .upsert(
            {
              session_id: session.id,
              message_index: input.data.messageIndex,
              rating,
              expected_text: expectedText,
              reason,
              note,
              prompt_version: session.promptVersion,
              context,
              source: "playground",
              // A new opinion, not the one somebody already resolved.
              status: "open",
              created_by: call.admin.userId,
              created_at: now().toISOString(),
            },
            { onConflict: "session_id,message_index,created_by" },
          )
          .select(SUMMARY_COLUMNS)
          .single(),
      )) as { data: unknown; error: unknown };
      if (error) {
        if (databaseAnswered(error)) call.wrote = false;
        throw new Broke("save the rating", error);
      }
      return { ok: true, feedback: readSummary(data, call.admin.userId) };
    },
  );
  return run.done ? run.value : failed(run.error);
}

// ---------------------------------------------------------------------------
// List, read, and change the status of a correction
// ---------------------------------------------------------------------------

const listSchema = z.strictObject({
  status: z.enum(["open", "resolved", "dismissed"]).optional(),
  /** The corrections are the «Mal» ones: that is the default. */
  rating: z.enum(["good", "bad", "all"]).optional(),
  limit: z.number().int().min(1).max(FEEDBACK_PAGE_MAX).optional(),
  /** `created_at` of the last item of the previous page. */
  before: z
    .string()
    .max(40)
    .refine(
      (value) =>
        /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value)),
    )
    .optional(),
});

/** The last two lines of a snapshot: what the agent said, and what it answered. */
function exchangeOf(context: FeedbackContext) {
  const lines = context.transcript;
  const agent = lines.at(-1);
  const client = lines.at(-2);
  return {
    agentText: agent?.role === "agent" ? agent.text : null,
    clientText: client?.role === "client" ? client.text : null,
    contextLines: lines.length,
  };
}

/**
 * The ratings, newest first: by default only the «Mal» ones (the corrections),
 * of any status, a page at a time. The snapshot itself is not in the list (it
 * is long): `getFeedbackCore` has it.
 */
export async function listFeedbackCore(
  accessToken: string | null,
  raw: unknown = {},
  { deadlineMs = AGENT_CALL_DEADLINE_MS }: Options = {},
): Promise<FeedbackListReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "list the agent's feedback",
    async (call): Promise<FeedbackListReply> => {
      const input = listSchema.safeParse(raw ?? {});
      if (!input.success) {
        return { ok: false, error: "invalid", field: "filter" };
      }
      const { status, before } = input.data;
      const rating = input.data.rating ?? "bad";
      const limit = input.data.limit ?? FEEDBACK_PAGE_DEFAULT;

      let query = call.db
        .from("whatsapp_agent_feedback")
        .select(DETAIL_COLUMNS);
      if (status) query = query.eq("status", status);
      if (rating !== "all") query = query.eq("rating", rating);
      if (before) query = query.lt("created_at", before);
      const rows = asArray(
        await call.rows(
          "read the feedback",
          query
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(limit + 1),
        ),
      );
      const page = rows.slice(0, limit);
      const items = page.map((row): FeedbackListItem => {
        const summary = readSummary(row, call.admin.userId);
        return {
          ...summary,
          ...exchangeOf(readContext((row as { context: unknown }).context)),
        };
      });
      return {
        ok: true,
        items,
        nextBefore: rows.length > limit ? items.at(-1)!.createdAt : null,
      };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

/** One rating with its snapshot. */
export async function getFeedbackCore(
  accessToken: string | null,
  id: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS }: Options = {},
): Promise<FeedbackDetailReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read a rating",
    async (call): Promise<FeedbackDetailReply> => {
      const parsed = z.string().regex(UUID).safeParse(id);
      if (!parsed.success) return refused("invalid", "id");
      const rows = asArray(
        await call.rows(
          "read the rating",
          call.db
            .from("whatsapp_agent_feedback")
            .select(DETAIL_COLUMNS)
            .eq("id", parsed.data)
            .limit(1),
        ),
      );
      if (rows[0] === undefined) return refused("not_found", "id");
      return {
        ok: true,
        feedback: {
          ...readSummary(rows[0], call.admin.userId),
          context: readContext((rows[0] as { context: unknown }).context),
        },
      };
    },
  );
  return run.done ? run.value : failed(run.error);
}

const statusSchema = z.strictObject({
  id: z.string().regex(UUID),
  status: z.enum(["open", "resolved", "dismissed"]),
});

/**
 * Sets a correction's status (`{ id, status }`): resolved once the prompt was
 * edited for it, dismissed when it is not wanted, open again if either was a
 * mistake. Only the status changes. An id that matches nothing is `not_found`
 * (a conditional update that touches no row is not an error to the database,
 * so the rows it touched are read back).
 */
export async function setFeedbackStatusCore(
  accessToken: string | null,
  raw: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS }: Options = {},
): Promise<StatusReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "change a correction's status",
    async (call): Promise<StatusReply> => {
      const input = statusSchema.safeParse(raw);
      if (!input.success) return refused("invalid", fieldOf(input.error));
      call.wrote = true;
      const { data, error } = (await call.run(
        "set the status",
        call.db
          .from("whatsapp_agent_feedback")
          .update({ status: input.data.status })
          .eq("id", input.data.id)
          .select(SUMMARY_COLUMNS),
      )) as { data: unknown; error: unknown };
      if (error) {
        if (databaseAnswered(error)) call.wrote = false;
        throw new Broke("set the status", error);
      }
      const rows = asArray(data);
      if (rows.length === 0) {
        call.wrote = false;
        return refused("not_found", "id");
      }
      return { ok: true, feedback: readSummary(rows[0], call.admin.userId) };
    },
  );
  return run.done ? run.value : failed(run.error);
}

/**
 * Several ratings with their snapshots, by id, for the suggestion of a change
 * (the model reads them): in the order the ids were given, a repeated id once.
 * An id that is no rating is simply not in the answer, so the caller can tell
 * how many it was given and how many exist. Inside the caller's `asAdmin` call
 * (who is asking and the deadline are its), so it is not an entry point.
 */
export async function readFeedbackByIds(
  call: AdminCall,
  ids: readonly string[],
): Promise<FeedbackDetail[]> {
  const wanted = [...new Set(ids.filter((id) => UUID.test(id)))];
  if (wanted.length === 0) return [];
  const rows = asArray(
    await call.rows(
      "read the ratings to suggest from",
      call.db
        .from("whatsapp_agent_feedback")
        .select(DETAIL_COLUMNS)
        .in("id", wanted),
    ),
  );
  const found = new Map(
    rows.map((row) => {
      const detail: FeedbackDetail = {
        ...readSummary(row, call.admin.userId),
        context: readContext((row as { context: unknown }).context),
      };
      return [detail.id, detail] as const;
    }),
  );
  return wanted.flatMap((id) => {
    const detail = found.get(id);
    return detail ? [detail] : [];
  });
}
