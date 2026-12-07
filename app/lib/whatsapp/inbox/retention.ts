import type { getAdminClient } from "@/lib/insforge-admin";
import type { Storage } from "@/lib/supabase-client";
import { mediaBucket } from "@/lib/whatsapp/inbox/bucket";

/**
 * How long the centre keeps what clients wrote on WhatsApp: 12 months from the
 * LAST message of the conversation (owner's decision, 2026-12-06; the Privacy
 * Policy says so). Past that, the conversation, its messages and the files of
 * those messages are deleted for good. The cron of the inbox runs it.
 *
 * SERVER ONLY, handed its client and its storage by the cron (nobody is signed
 * in; the secret of the cron is the proof). THE ONLY MODULE OF THE INBOX THAT
 * DELETES (`inbox-writes.test.ts` fails if another does): a deletion is the one
 * thing here that cannot be taken back.
 *
 * THE ORDER, and why it is this one: the FILES of a conversation go first, and
 * only when they are gone is its row deleted (which takes its messages with it:
 * `ON DELETE CASCADE`). If removing the files fails, the row stays and the next
 * run tries again; the other way round would leave files in the bucket with
 * nothing in the database that points at them, and nobody to ever retry from.
 * The files are found by LISTING the conversation's folder, not by the rows
 * that name them: a file that was uploaded but never recorded (the row's write
 * failed after the upload) is in the folder all the same.
 *
 * THE ROW IS DELETED ONLY IF IT IS STILL OLD: the statement carries the same
 * condition that chose it (`last_message_at` before the cutoff), so a client
 * who wrote again between the choice and the deletion keeps her conversation.
 * (Her older files, removed a moment before, are then gone from a conversation
 * that stays: they were past the retention anyway, and the thread shows them as
 * a file that could not be opened.)
 *
 * WHAT IS KEPT FOR MORE: nothing, in the live database. The encrypted backups
 * of the server hold what was there when they were made, until they rotate
 * (the Privacy Policy says so).
 *
 * One run does at most `RETENTION_BATCH` conversations and stops starting new
 * ones when its time is up: what is left is the next run's. Nothing here
 * throws; a log line carries ids and counts, never a name, a number or a
 * message.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export const RETENTION_MONTHS = 12;
/** Conversations one run looks at: what fits in its time, a few hundred files at most. */
export const RETENTION_BATCH = 25;
/** No new conversation is started once a run has used this much of its time. */
export const RETENTION_BUDGET_MS = 25_000;
/** Names in one listing of a folder; and in one removal, the most a request carries. */
const LIST_PAGE = 100;
const REMOVE_CHUNK = 100;
/** A ceiling on a folder: a conversation does not hold this many files. */
const LIST_MAX_PAGES = 50;

/**
 * The instant a conversation must be older than to be deleted: `months`
 * calendar months before `now`, on the UTC calendar. The day is kept, and
 * clamped to the length of the month it lands in (12 months before 29
 * February is 28 February), so the answer never jumps over a month end.
 */
export function retentionCutoff(
  now: Date,
  months: number = RETENTION_MONTHS,
): Date {
  const total = now.getUTCFullYear() * 12 + now.getUTCMonth() - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(now.getUTCDate(), lastDay),
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
}

export type RetentionOutcome = {
  /** Conversations deleted, with their messages. */
  deleted: number;
  /** Files removed from the bucket. */
  files: number;
  /** Conversations left for the next run: their files or their row could not be removed. */
  kept: number;
  /** Whether the run stopped for time with more old conversations to look at. */
  more: boolean;
};

/** Every file name in a conversation's folder, or null when it cannot be listed. */
async function filesOf(
  storage: Storage,
  conversationId: string,
): Promise<string[] | null> {
  const names: string[] = [];
  for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
    const { data, error } = await mediaBucket(storage).list(conversationId, {
      limit: LIST_PAGE,
      offset: page * LIST_PAGE,
    });
    if (error) return null;
    const found = (data ?? []).map((item) => item.name);
    names.push(...found);
    if (found.length < LIST_PAGE) return names;
  }
  // A folder past the ceiling is not understood: leave it alone.
  return null;
}

export async function purgeExpiredConversations(
  db: Db,
  storage: Storage,
  options: { now?: () => Date; batch?: number; budgetMs?: number } = {},
): Promise<RetentionOutcome> {
  const clock = options.now ?? (() => new Date());
  const started = clock().getTime();
  const outcome: RetentionOutcome = {
    deleted: 0,
    files: 0,
    kept: 0,
    more: false,
  };
  try {
    const cutoff = retentionCutoff(clock()).toISOString();
    const batch = options.batch ?? RETENTION_BATCH;
    const { data, error } = await db
      .from("whatsapp_conversations")
      .select("id")
      .lt("last_message_at", cutoff)
      .order("last_message_at", { ascending: true })
      .limit(batch + 1);
    if (error) {
      console.error(
        "[inbox retention] could not read what is old:",
        error.message,
      );
      return outcome;
    }
    const old = (Array.isArray(data) ? (data as { id: string }[]) : []).map(
      (row) => row.id,
    );
    outcome.more = old.length > batch;

    for (const id of old.slice(0, batch)) {
      if (
        clock().getTime() - started >=
        (options.budgetMs ?? RETENTION_BUDGET_MS)
      ) {
        outcome.more = true;
        break;
      }

      const names = await filesOf(storage, id);
      if (names === null) {
        console.error(
          `[inbox retention] could not list the files of ${id}; kept`,
        );
        outcome.kept += 1;
        continue;
      }
      let removed = true;
      for (let at = 0; at < names.length; at += REMOVE_CHUNK) {
        const paths = names
          .slice(at, at + REMOVE_CHUNK)
          .map((name) => `${id}/${name}`);
        const gone = await mediaBucket(storage).remove(paths);
        if (gone.error) {
          console.error(
            `[inbox retention] could not remove files of ${id}; kept`,
          );
          removed = false;
          break;
        }
        outcome.files += paths.length;
      }
      if (!removed) {
        outcome.kept += 1;
        continue;
      }

      const dropped = await db
        .from("whatsapp_conversations")
        .delete()
        .eq("id", id)
        .lt("last_message_at", cutoff)
        .select("id");
      if (dropped.error) {
        console.error(
          `[inbox retention] could not delete the conversation ${id}:`,
          dropped.error.message,
        );
        outcome.kept += 1;
      } else if (Array.isArray(dropped.data) && dropped.data.length > 0) {
        outcome.deleted += 1;
      }
      // Nothing deleted and no error: she wrote again meanwhile. It stays.
    }
  } catch (err) {
    console.error(
      "[inbox retention] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
  }
  return outcome;
}
