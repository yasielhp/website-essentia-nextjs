import type { getAdminClient } from "@/lib/insforge-admin";
import type { Storage } from "@/lib/supabase-client";
import {
  sendUnansweredAlert,
  type AlertDeps,
  type AlertOutcome,
} from "@/lib/whatsapp/inbox/alert";
import {
  findPendingMedia,
  MEDIA_START_BUDGET_MS,
  storeMediaWithin,
} from "@/lib/whatsapp/inbox/media";
import {
  purgeExpiredConversations,
  type RetentionOutcome,
} from "@/lib/whatsapp/inbox/retention";

/**
 * What the cron of the inbox does on each run (`/api/cron/whatsapp-inbox`,
 * every five minutes), three independent jobs, in this order:
 *
 *  1. the email to the office about clients who wait (`alert.ts`): first,
 *     because it is the one that is late if the run is;
 *  2. the files whose copy never finished (`media.ts`): `pending` ones are
 *     copied again, a few at a time and within a time budget;
 *  3. the retention (`retention.ts`): conversations whose last message is more
 *     than 12 months old, with their messages and files, are deleted.
 *
 * SERVER ONLY. The route holds the secret, makes the client and wires the
 * mailer; this takes them, so every job can be run with a fake in a test and
 * the route names no table. A job that throws (none should: they all catch)
 * does not stop the ones after it, and is `error` in the answer. The answer is
 * COUNTS AND WORDS ONLY: the route returns it as it is, and the log of a
 * scheduler keeps it, so it holds no name, number or message.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export type MediaOutcomeCounts = {
  /** Files looked at in this run. */
  looked: number;
  stored: number;
  /** Not finished: tried again at the next run. */
  pending: number;
  /** Ended for good: Meta no longer has them, or what it sent was not what it said. */
  failed: number;
  tooLarge: number;
};

export type InboxCronResult = {
  alert: AlertOutcome | { status: "error" };
  media: MediaOutcomeCounts | { status: "error" };
  retention: RetentionOutcome | { status: "error" };
};

export type InboxCronDeps = {
  db: Db;
  storage: Storage;
  now?: () => Date;
  /** What the alert needs besides the instant. */
  alert: Omit<AlertDeps, "now">;
  /** Time to START copying files; the default is the media module's own. */
  mediaBudgetMs?: number;
};

export async function runInboxCron(
  deps: InboxCronDeps,
): Promise<InboxCronResult> {
  const clock = deps.now ?? (() => new Date());

  let alert: InboxCronResult["alert"];
  try {
    alert = await sendUnansweredAlert(deps.db, { ...deps.alert, now: clock() });
  } catch (err) {
    console.error("[cron/whatsapp-inbox] the alert failed:", messageOf(err));
    alert = { status: "error" };
  }

  let media: InboxCronResult["media"];
  try {
    const ids = await findPendingMedia(deps.db, clock());
    const done = await storeMediaWithin(deps.db, deps.storage, ids, {
      budgetMs: deps.mediaBudgetMs ?? MEDIA_START_BUDGET_MS,
    });
    const counts: MediaOutcomeCounts = {
      looked: done.length,
      stored: 0,
      pending: 0,
      failed: 0,
      tooLarge: 0,
    };
    for (const { outcome } of done) {
      if (outcome.state === "stored") counts.stored += 1;
      else if (outcome.state === "too_large") counts.tooLarge += 1;
      else if (outcome.state === "failed") counts.failed += 1;
      else counts.pending += 1;
    }
    media = counts;
  } catch (err) {
    console.error("[cron/whatsapp-inbox] the files failed:", messageOf(err));
    media = { status: "error" };
  }

  let retention: InboxCronResult["retention"];
  try {
    retention = await purgeExpiredConversations(deps.db, deps.storage, {
      now: clock,
    });
  } catch (err) {
    console.error(
      "[cron/whatsapp-inbox] the retention failed:",
      messageOf(err),
    );
    retention = { status: "error" };
  }

  return { alert, media, retention };
}

const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : "unknown error";
