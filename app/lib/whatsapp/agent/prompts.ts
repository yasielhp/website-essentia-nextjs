import { z } from "zod";
import {
  AGENT_CALL_DEADLINE_MS,
  asAdmin,
  Broke,
  databaseAnswered,
  isUniqueViolation,
  type AdminCall,
  type AdminFailure,
  type AdminReadFailure,
} from "./admin-call";
import { checkPlainText, type PlainTextProblem } from "./plain-text";
import {
  checkEditablePrompt,
  MAX_EDITABLE_PROMPT_CHARS,
  seedPrompt,
} from "./prompt";
import type { PromptSource, PromptStatus } from "./types";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * The editable prompt of the WhatsApp agent, versioned: read it, save a
 * draft, publish it, look at the history and bring an old version back
 * (`whatsapp_agent_prompts`). What the Server Actions of
 * `app/actions/whatsapp-agent.ts` run, and what the playground asks for the
 * text it tests.
 *
 * SERVER ONLY, and deliberately not a `"use server"` module: the actions are a
 * thin door onto this, and the deadline and the clock are parameters here so a
 * test can set them while every argument of an action comes from the browser.
 *
 * THE ONLY MODULE THAT NAMES THE TABLE (`agent-writes.test.ts` fails if
 * another does): the playground gets its text from `resolveRunPrompt`.
 *
 * THE MODEL OF THE TABLE (migration `20261207_whatsapp_agent.sql`):
 *
 *  - A VERSION is a row. Its number is never reused (UNIQUE) and a new row
 *    always takes the number after the highest one in the table.
 *  - THE LIVE PROMPT is the published row with the HIGHEST version. Publishing
 *    flips the draft first and archives the older published rows afterwards,
 *    with no transaction between them (the client library has none), so a
 *    failure in between leaves two published rows and the highest still wins:
 *    every read takes it.
 *  - THE DRAFT is the draft row with the highest version. There is at most one
 *    in normal use: a new draft archives the one before it, so what was
 *    replaced stays in the history, restorable, instead of being overwritten.
 *    A draft is edited IN PLACE (its number does not change while it is being
 *    written; a version is frozen only by being published).
 *  - Nothing here deletes a row: nothing needs to. The history is the table.
 *
 * COMPARE-AND-SET, like the coupons and the welcome windows: the screen sends
 * back what it read (`PromptExpectation`: the draft's number and `updated_at`,
 * and the highest number it saw) and a write lands only on exactly that. Two
 * tabs cannot overwrite each other: the second gets `stale` and nothing is
 * written. `updated_at` is written HERE, with milliseconds (`toISOString`),
 * never by the database, so equality with what a read returned is exact; the
 * screen must hand back the string it was given, unchanged. A conditional
 * update that matches no row is not an error to the database, so every one of
 * them asks for the rows it touched and reads the count. Two writers racing to
 * create the same version end on the UNIQUE key (`23505`), which is `stale`
 * too.
 *
 * The editor's text is plain text (it is shown as text and sent to the model
 * as text): control characters other than a line break and a tab are refused,
 * a NUL would make Postgres refuse the whole row, and the limit is the
 * column's (20 000 characters).
 */

const TABLE_COLUMNS =
  "id, version, body, status, created_by, created_at, published_at, note, updated_at";
const META_COLUMNS =
  "id, version, status, created_by, created_at, published_at, note, updated_at";

/** The versions the history lists (the newest first). */
export const HISTORY_LIMIT = 50;
export const PROMPT_NOTE_MAX = 500;
/** What a restored draft says of where it came from. */
export const restoredNote = (version: number) =>
  `Restored from version ${version}`;

const STATUSES: readonly PromptStatus[] = ["draft", "published", "archived"];
const INT_MAX = 2_147_483_647;

// ---------------------------------------------------------------------------
// What the screen is given
// ---------------------------------------------------------------------------

/** One version, with its text. The seed of an empty table is one that was never saved. */
export type PromptEntry = {
  /** null only for the seed, which has not been saved. */
  id: string | null;
  version: number;
  body: string;
  status: PromptStatus;
  createdBy: string | null;
  createdAt: string | null;
  publishedAt: string | null;
  note: string | null;
  /** The token of a compare-and-set: hand back exactly this string. */
  updatedAt: string | null;
  /** False for the seed. */
  saved: boolean;
};

/** A line of the history: no text (it is read one version at a time). */
export type PromptSummary = Omit<PromptEntry, "body" | "saved" | "id"> & {
  id: string;
};

/**
 * What the next write must be conditioned on. The screen takes it from the
 * view it is showing and sends it back with the save, the publish or the
 * restore.
 */
export type PromptExpectation = {
  /** The draft the screen is editing, or null when it has no saved draft. */
  draftVersion: number | null;
  draftUpdatedAt: string | null;
  /** The highest version number in the table when the screen read it (0 if none). */
  latestVersion: number;
};

/** The text the editor opens on, and where it came from. */
export type WorkingPrompt = {
  source: "draft" | "published" | "seed" | "latest";
  version: number;
  body: string;
  note: string | null;
};

export type PromptView = {
  /** The draft; the unsaved seed while the table is empty; null when only a published prompt exists. */
  draft: PromptEntry | null;
  /** The live prompt. */
  published: PromptEntry | null;
  latestVersion: number;
  working: WorkingPrompt;
  /** Newest version first, at most `HISTORY_LIMIT`. */
  history: PromptSummary[];
  historyTruncated: boolean;
  expected: PromptExpectation;
};

export type PromptField = "body" | "note" | "expected" | "version";

export type PromptError =
  | AdminFailure
  /** The input is not what the screen sends; see `field`, and `reason` for the text. */
  | "invalid"
  /** The prompt changed since the screen read it: nothing was written. */
  | "stale"
  /** No such version. */
  | "not_found"
  /** There is no saved draft to publish. */
  | "no_draft";

export type PromptWriteReply =
  | { ok: true; view: PromptView }
  | {
      ok: false;
      error: PromptError;
      field?: PromptField;
      reason?: PlainTextProblem;
    };

export type PromptReadReply =
  { ok: true; view: PromptView } | { ok: false; error: AdminReadFailure };

export type PromptVersionReply =
  | { ok: true; entry: PromptEntry }
  | { ok: false; error: AdminFailure | "invalid" | "not_found" };

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

type Meta = Omit<PromptEntry, "body" | "saved" | "id"> & { id: string };

function readMeta(raw: unknown): Meta {
  const row = raw as Record<string, unknown> | null;
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.version !== "number" ||
    typeof row.updated_at !== "string" ||
    !STATUSES.includes(row.status as PromptStatus)
  ) {
    // A row the table cannot hold: the call fails (and logs), never guesses.
    throw new Error("a row of the prompts table is not what it should be");
  }
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    id: row.id,
    version: row.version,
    status: row.status as PromptStatus,
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
    publishedAt: text(row.published_at),
    note: text(row.note),
    updatedAt: row.updated_at,
  };
}

function readEntry(raw: unknown): PromptEntry {
  const meta = readMeta(raw);
  const body = (raw as { body?: unknown }).body;
  if (typeof body !== "string") {
    throw new Error("a row of the prompts table has no text");
  }
  return { ...meta, body, saved: true };
}

const asArray = (data: unknown): unknown[] => (Array.isArray(data) ? data : []);

/** The seed: version 1 of the editable prompt, never saved. */
function seedEntry(): PromptEntry {
  const seed = seedPrompt();
  return {
    id: null,
    version: seed.version,
    body: seed.body,
    status: "draft",
    createdBy: null,
    createdAt: null,
    publishedAt: null,
    note: seed.note,
    updatedAt: null,
    saved: false,
  };
}

/** The highest version number in the table (0 when it is empty). */
async function readLatestVersion(call: AdminCall): Promise<number> {
  const rows = asArray(
    await call.rows(
      "read the latest prompt version",
      call.db
        .from("whatsapp_agent_prompts")
        .select("version")
        .order("version", { ascending: false })
        .limit(1),
    ),
  );
  const version = (rows[0] as { version?: unknown } | undefined)?.version;
  return typeof version === "number" ? version : 0;
}

/** The newest row with this status, with its text, or null. */
async function readNewest(
  call: AdminCall,
  status: PromptStatus,
): Promise<PromptEntry | null> {
  const rows = asArray(
    await call.rows(
      `read the ${status} prompt`,
      call.db
        .from("whatsapp_agent_prompts")
        .select(TABLE_COLUMNS)
        .eq("status", status)
        .order("version", { ascending: false })
        .limit(1),
    ),
  );
  return rows[0] === undefined ? null : readEntry(rows[0]);
}

/** The row with the highest version, whatever its status, with its text. */
async function readLatestRow(call: AdminCall): Promise<PromptEntry | null> {
  const rows = asArray(
    await call.rows(
      "read the latest prompt",
      call.db
        .from("whatsapp_agent_prompts")
        .select(TABLE_COLUMNS)
        .order("version", { ascending: false })
        .limit(1),
    ),
  );
  return rows[0] === undefined ? null : readEntry(rows[0]);
}

/**
 * Everything the screen shows: the draft, the live prompt, the history and the
 * expectation. Exported for the suggestion of a change, which reads the prompt
 * it will rewrite (and what the screen must still hold) inside its own call.
 */
export async function loadPromptView(call: AdminCall): Promise<PromptView> {
  const [history, draftRow, publishedRow] = await Promise.all([
    call.rows(
      "read the prompt history",
      call.db
        .from("whatsapp_agent_prompts")
        .select(META_COLUMNS)
        .order("version", { ascending: false })
        .limit(HISTORY_LIMIT + 1),
    ),
    readNewest(call, "draft"),
    readNewest(call, "published"),
  ]);
  const metas = asArray(history).map(readMeta);
  const latestVersion = metas[0]?.version ?? 0;

  // The table is empty: the editor opens on the seed, as an unsaved draft.
  if (metas.length === 0) {
    const seed = seedEntry();
    return {
      draft: seed,
      published: null,
      latestVersion: 0,
      working: {
        source: "seed",
        version: seed.version,
        body: seed.body,
        note: seed.note,
      },
      history: [],
      historyTruncated: false,
      expected: { draftVersion: null, draftUpdatedAt: null, latestVersion: 0 },
    };
  }

  let working: WorkingPrompt;
  if (draftRow) {
    working = {
      source: "draft",
      version: draftRow.version,
      body: draftRow.body,
      note: draftRow.note,
    };
  } else if (publishedRow) {
    working = {
      source: "published",
      version: publishedRow.version,
      body: publishedRow.body,
      note: publishedRow.note,
    };
  } else {
    // Only archived rows (a restore that archived the draft and then failed
    // to write the new one): the editor opens on the last text there was.
    const latest = await readLatestRow(call);
    if (!latest) throw new Error("the prompts table changed under a read");
    working = {
      source: "latest",
      version: latest.version,
      body: latest.body,
      note: latest.note,
    };
  }

  return {
    draft: draftRow,
    published: publishedRow,
    latestVersion,
    working,
    history: metas.slice(0, HISTORY_LIMIT),
    historyTruncated: metas.length > HISTORY_LIMIT,
    expected: {
      draftVersion: draftRow?.version ?? null,
      draftUpdatedAt: draftRow?.updatedAt ?? null,
      latestVersion,
    },
  };
}

// ---------------------------------------------------------------------------
// The text a run is made with (the playground)
// ---------------------------------------------------------------------------

export type RunPrompt = {
  /** The version the text came from (1 for the seed). */
  version: number;
  body: string;
  /** Where the text came from: a draft that has fallen back to the live prompt says so. */
  from: "draft" | "published" | "seed" | "latest";
};

/**
 * The editable text a test conversation runs on: `published` is the live
 * prompt (null when nothing was ever published); `draft` is what the editor
 * opens on, in the editor's own order: the draft, else the live prompt, else
 * the last text there was, else the seed. The playground and the editor are
 * therefore never testing different things.
 */
export async function resolveRunPrompt(
  call: AdminCall,
  source: PromptSource,
): Promise<RunPrompt | null> {
  if (source === "published") {
    const published = await readNewest(call, "published");
    return published
      ? { version: published.version, body: published.body, from: "published" }
      : null;
  }
  const draft = await readNewest(call, "draft");
  if (draft) return { version: draft.version, body: draft.body, from: "draft" };
  const published = await readNewest(call, "published");
  if (published) {
    return {
      version: published.version,
      body: published.body,
      from: "published",
    };
  }
  const latest = await readLatestRow(call);
  if (latest) {
    return { version: latest.version, body: latest.body, from: "latest" };
  }
  const seed = seedEntry();
  return { version: seed.version, body: seed.body, from: "seed" };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const isInstant = (text: string) =>
  /^\d{4}-\d{2}-\d{2}T/.test(text) && !Number.isNaN(Date.parse(text));

const expectedSchema = z
  .strictObject({
    draftVersion: z.number().int().min(1).max(INT_MAX).nullable(),
    draftUpdatedAt: z.string().max(40).refine(isInstant).nullable(),
    latestVersion: z.number().int().min(0).max(INT_MAX),
  })
  // A draft has both its number and its token, or neither.
  .refine((e) => (e.draftVersion === null) === (e.draftUpdatedAt === null))
  .refine((e) => e.draftVersion === null || e.draftVersion <= e.latestVersion);
type Expected = z.infer<typeof expectedSchema>;

/**
 * What a screen hands back with a write: the draft it read and the highest
 * version it saw. The suggestion of a change checks the same thing before it
 * spends anything.
 */
export const promptExpectationSchema = expectedSchema;

const saveSchema = z.strictObject({
  body: z.string(),
  note: z.string().nullish(),
  expected: expectedSchema,
});

const publishSchema = z.strictObject({ expected: expectedSchema });

const restoreSchema = z.strictObject({
  version: z.number().int().min(1).max(INT_MAX),
  expected: expectedSchema,
});

const FIELDS: readonly PromptField[] = ["body", "note", "expected", "version"];

function fieldOf(error: z.ZodError): PromptField | undefined {
  const head = error.issues[0]?.path[0];
  return FIELDS.find((field) => field === head);
}

const refused = (
  error: PromptError,
  field?: PromptField,
  reason?: PlainTextProblem,
): PromptWriteReply => ({
  ok: false,
  error,
  ...(field ? { field } : {}),
  ...(reason ? { reason } : {}),
});

/** The editable text as it is stored: line endings made `\n`, and judged. */
export function checkPromptBody(
  raw: unknown,
): { ok: true; body: string } | { ok: false; reason: PlainTextProblem } {
  const plain = checkPlainText(raw, {
    max: MAX_EDITABLE_PROMPT_CHARS,
    multiline: true,
  });
  if (!plain.ok) return plain;
  const judged = checkEditablePrompt(plain.text);
  if (!judged.ok) {
    return {
      ok: false,
      reason: judged.error === "empty" ? "empty" : "too_long",
    };
  }
  return { ok: true, body: plain.text };
}

/**
 * A note, or null for none; refused when it is not one line of plain text.
 * `null` is a note that was emptied (the screen sends exactly that when the
 * box is blank, which is also every save of a text taken from a live prompt),
 * the same as blank text: it is not a refusal.
 */
function checkNote(
  raw: unknown,
): { ok: true; note: string | null } | { ok: false; reason: PlainTextProblem } {
  if (raw === null) return { ok: true, note: null };
  const plain = checkPlainText(raw, {
    max: PROMPT_NOTE_MAX,
    multiline: false,
    required: false,
  });
  if (!plain.ok) return plain;
  return { ok: true, note: plain.text === "" ? null : plain.text };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

type Options = { deadlineMs?: number; now?: () => Date };

/** The editor's view: draft, live prompt, history. Administrators only. */
export async function readPromptsCore(
  accessToken: string | null,
  { deadlineMs = AGENT_CALL_DEADLINE_MS }: Options = {},
): Promise<PromptReadReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read the agent's prompt",
    (call) => loadPromptView(call),
  );
  return run.done
    ? { ok: true, view: run.value }
    : { ok: false, error: run.error };
}

/** One version with its text (the history shows them one at a time). */
export async function getPromptVersionCore(
  accessToken: string | null,
  version: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS }: Options = {},
): Promise<PromptVersionReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read a prompt version",
    async (call): Promise<PromptVersionReply> => {
      const parsed = z.number().int().min(1).max(INT_MAX).safeParse(version);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const rows = asArray(
        await call.rows(
          "read the version",
          call.db
            .from("whatsapp_agent_prompts")
            .select(TABLE_COLUMNS)
            .eq("version", parsed.data)
            .limit(1),
        ),
      );
      return rows[0] === undefined
        ? { ok: false, error: "not_found" }
        : { ok: true, entry: readEntry(rows[0]) };
    },
  );
  return run.done
    ? run.value
    : { ok: false, error: run.error === "too_large" ? "failed" : run.error };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** Ends the call as `failed` for a refusal the database gave and the code has no answer for. */
function broke(step: string, error: unknown): never {
  throw new Broke(step, error);
}

/**
 * Archives the draft the screen was editing, on its token. False when it is no
 * longer that draft (somebody else wrote, published or archived it).
 */
async function archiveDraft(
  call: AdminCall,
  expected: Expected,
  at: string,
): Promise<boolean> {
  call.wrote = true;
  const { data, error } = (await call.run(
    "archive the draft",
    call.db
      .from("whatsapp_agent_prompts")
      .update({ status: "archived", updated_at: at })
      .eq("version", expected.draftVersion!)
      .eq("status", "draft")
      .eq("updated_at", expected.draftUpdatedAt!)
      .select("version"),
  )) as { data: unknown; error: unknown };
  if (error) {
    if (databaseAnswered(error)) call.wrote = false;
    broke("archive the draft", error);
  }
  if (asArray(data).length === 0) {
    call.wrote = false;
    return false;
  }
  return true;
}

/** Inserts a draft at `version`. False when somebody else took that number. */
async function insertDraft(
  call: AdminCall,
  row: { version: number; body: string; note: string | null; at: string },
): Promise<boolean> {
  call.wrote = true;
  const { error } = (await call.run(
    "insert the draft",
    call.db.from("whatsapp_agent_prompts").insert({
      version: row.version,
      body: row.body,
      status: "draft",
      created_by: call.admin.userId,
      created_at: row.at,
      updated_at: row.at,
      note: row.note,
    }),
  )) as { error: unknown };
  if (error) {
    if (databaseAnswered(error)) call.wrote = false;
    if (isUniqueViolation(error)) return false;
    broke("insert the draft", error);
  }
  return true;
}

/**
 * Saves the text as the draft. With a draft on screen it is rewritten IN PLACE
 * (only if it is still the one the screen read); with none, a new draft takes
 * the next number (only if nothing was added since).
 */
export async function savePromptDraftCore(
  accessToken: string | null,
  raw: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS, now = () => new Date() }: Options = {},
): Promise<PromptWriteReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "save the agent's draft",
    async (call): Promise<PromptWriteReply> => {
      const input = saveSchema.safeParse(raw);
      if (!input.success) return refused("invalid", fieldOf(input.error));
      const body = checkPromptBody(input.data.body);
      if (!body.ok) return refused("invalid", "body", body.reason);
      const note =
        input.data.note === undefined ? undefined : checkNote(input.data.note);
      if (note && !note.ok) return refused("invalid", "note", note.reason);

      const { expected } = input.data;
      const at = now().toISOString();

      if (expected.draftVersion === null) {
        const latest = await readLatestVersion(call);
        if (latest !== expected.latestVersion) return refused("stale");
        const written = await insertDraft(call, {
          version: latest + 1,
          body: body.body,
          note: note?.ok ? note.note : null,
          at,
        });
        if (!written) return refused("stale");
      } else {
        call.wrote = true;
        const { data, error } = (await call.run(
          "save the draft",
          call.db
            .from("whatsapp_agent_prompts")
            .update({
              body: body.body,
              ...(note?.ok ? { note: note.note } : {}),
              // Who wrote the text as it now is.
              created_by: call.admin.userId,
              updated_at: at,
            })
            .eq("version", expected.draftVersion)
            .eq("status", "draft")
            .eq("updated_at", expected.draftUpdatedAt!)
            .select("version"),
        )) as { data: unknown; error: unknown };
        if (error) {
          if (databaseAnswered(error)) call.wrote = false;
          broke("save the draft", error);
        }
        if (asArray(data).length === 0) {
          call.wrote = false;
          return refused("stale");
        }
      }
      return { ok: true, view: await loadPromptView(call) };
    },
  );
  return run.done
    ? run.value
    : refused(run.error === "too_large" ? "failed" : run.error);
}

/**
 * Puts the saved draft live. It must be the newest version in the table and
 * still the one the screen read. The draft is flipped to published FIRST and
 * the older published rows are archived after, so there is never a moment with
 * nothing live; if archiving fails the highest published version still wins.
 */
export async function publishPromptCore(
  accessToken: string | null,
  raw: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS, now = () => new Date() }: Options = {},
): Promise<PromptWriteReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "publish the agent's prompt",
    async (call): Promise<PromptWriteReply> => {
      const input = publishSchema.safeParse(raw);
      if (!input.success) return refused("invalid", fieldOf(input.error));
      const { expected } = input.data;
      if (expected.draftVersion === null) return refused("no_draft");
      const at = now().toISOString();

      // A draft that is not the newest version has been replaced (or something
      // newer was written): publishing it could put an older text live.
      const latest = await readLatestVersion(call);
      if (latest !== expected.draftVersion) return refused("stale");

      call.wrote = true;
      const { data, error } = (await call.run(
        "publish the draft",
        call.db
          .from("whatsapp_agent_prompts")
          .update({ status: "published", published_at: at, updated_at: at })
          .eq("version", expected.draftVersion)
          .eq("status", "draft")
          .eq("updated_at", expected.draftUpdatedAt!)
          .select("version"),
      )) as { data: unknown; error: unknown };
      if (error) {
        if (databaseAnswered(error)) call.wrote = false;
        broke("publish the draft", error);
      }
      if (asArray(data).length === 0) {
        call.wrote = false;
        return refused("stale");
      }

      // The old live prompts become history. Its failure is not the
      // publisher's: the new one IS live (the highest published version).
      const archived = (await call.run(
        "archive the replaced prompts",
        call.db
          .from("whatsapp_agent_prompts")
          .update({ status: "archived", updated_at: at })
          .eq("status", "published")
          .lt("version", expected.draftVersion)
          .select("version"),
      )) as { error: unknown };
      if (archived.error) {
        console.error(
          "[whatsapp-agent] the replaced prompts could not be archived (the highest published version is live):",
          loggable(archived.error),
        );
      }
      return { ok: true, view: await loadPromptView(call) };
    },
  );
  return run.done
    ? run.value
    : refused(run.error === "too_large" ? "failed" : run.error);
}

/**
 * Brings an old version back as a NEW draft (a new number, with that text).
 * A draft already there is archived first, on its token, so what is being
 * replaced stays in the history and nothing is overwritten: a restore can
 * never wipe newer unsaved work, because it only lands on the draft the
 * screen read.
 */
export async function restorePromptCore(
  accessToken: string | null,
  raw: unknown,
  { deadlineMs = AGENT_CALL_DEADLINE_MS, now = () => new Date() }: Options = {},
): Promise<PromptWriteReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "restore a prompt version",
    async (call): Promise<PromptWriteReply> => {
      const input = restoreSchema.safeParse(raw);
      if (!input.success) return refused("invalid", fieldOf(input.error));
      const { expected, version } = input.data;
      const at = now().toISOString();

      const found = asArray(
        await call.rows(
          "read the version to restore",
          call.db
            .from("whatsapp_agent_prompts")
            .select(TABLE_COLUMNS)
            .eq("version", version)
            .limit(1),
        ),
      );
      if (found[0] === undefined) return refused("not_found");
      const target = readEntry(found[0]);

      const latest = await readLatestVersion(call);
      if (latest !== expected.latestVersion) return refused("stale");

      // The draft on screen IS that version: there is nothing to bring back.
      if (
        target.status === "draft" &&
        target.version === expected.draftVersion
      ) {
        return { ok: true, view: await loadPromptView(call) };
      }

      if (expected.draftVersion !== null) {
        if (!(await archiveDraft(call, expected, at))) return refused("stale");
      }
      const written = await insertDraft(call, {
        version: latest + 1,
        body: target.body,
        note: restoredNote(target.version),
        at,
      });
      if (!written) return refused("stale");
      return { ok: true, view: await loadPromptView(call) };
    },
  );
  return run.done
    ? run.value
    : refused(run.error === "too_large" ? "failed" : run.error);
}

// ---------------------------------------------------------------------------
// A draft written by the suggestion of a change
// ---------------------------------------------------------------------------

/** What a draft that came from corrections says of where it came from. */
export const suggestedNote = (corrections: number) =>
  `Suggested from ${corrections} correction${corrections === 1 ? "" : "s"}`;

/**
 * Saves a text the MODEL proposed as the new draft: never published, never
 * over anything. A draft already there is archived first, on its token, so the
 * administrator's own words stay in the history (the same care as a restore),
 * and the proposal takes the next version number. It lands only if the prompt
 * is still exactly as the screen read it (`expected`): else `stale` and nothing
 * is written. Runs inside the caller's `asAdmin` call (the deadline and who is
 * asking are its), so it is not an entry point of its own.
 *
 * The text is judged here as a save is (plain text, 1 to 20 000 characters):
 * whatever the model wrote, the table never gets a body a person could not have
 * saved.
 */
export async function proposeDraft(
  call: AdminCall,
  input: {
    body: unknown;
    note: string;
    expected: Expected;
    at: string;
  },
): Promise<"saved" | "stale" | "invalid"> {
  const body = checkPromptBody(input.body);
  if (!body.ok) return "invalid";
  const note = checkNote(input.note);
  if (!note.ok) return "invalid";
  const { expected, at } = input;

  const latest = await readLatestVersion(call);
  if (latest !== expected.latestVersion) return "stale";
  if (expected.draftVersion !== null) {
    if (!(await archiveDraft(call, expected, at))) return "stale";
  }
  const written = await insertDraft(call, {
    version: latest + 1,
    body: body.body,
    note: note.note,
    at,
  });
  return written ? "saved" : "stale";
}
