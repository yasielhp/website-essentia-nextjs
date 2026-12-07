import {
  staffInboxUnansweredEmail,
  staffInboxUnansweredSubject,
  type WaitingConversation,
} from "@/emails/templates/staff-inbox-unanswered";
import type { getAdminClient } from "@/lib/insforge-admin";
import { isCentreOpen } from "@/lib/whatsapp/inbox/hours";
import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import { TIME_ZONE } from "@/utils/format";

/**
 * The email to the office about clients who wrote on WhatsApp and have waited
 * for an answer: ONE email per run, with how many, who and since when, and the
 * way to the inbox. NEVER what they wrote.
 *
 * SERVER ONLY, run by the cron of the inbox (`/api/cron/whatsapp-inbox`, every
 * five minutes) with its own client and its own way to send: nobody is signed
 * in, so the door of `admin-call.ts` is not here; the secret of the cron is.
 *
 * WHO IS DUE (the plan's rule): an open conversation whose `unanswered_since`
 * is 15 minutes old or more, never alerted about (`alerted_at` empty), WHILE THE
 * CENTRE IS OPEN (`OPENING_HOURS`, the Canary clock). What came in at night is
 * alerted about at the first run after the centre opens: the wait is old by
 * then, and the rule is the same. An answer or closing the conversation clears
 * both marks (`send.ts`, `state.ts`), so a client who writes again later waits
 * and is alerted about again.
 *
 * THE ORDER IS THE POINT, as in the reminders' cron: the conversations are
 * CLAIMED (`alerted_at` stamped, in one update conditioned on the same rule,
 * so a reply that landed in between takes its conversation out of the claim)
 * BEFORE the email goes, and only the claimed ones are named in it. Two runs
 * cannot name one conversation twice, and a crash after the stamp loses an
 * alert instead of repeating it every five minutes. If Resend explicitly
 * REFUSES the email (an answer, an error in it), the stamps are taken back so
 * the next run tries again; if the send throws (no answer: it may have gone)
 * they are kept, never to risk a second copy. With no way to send email at all
 * (no key) nothing is stamped.
 *
 * WHAT IT READS: ids, the number, the contact's link, the profile name and the
 * start of the wait, and the contacts' names. It does not select the text of a
 * message, or the conversation's preview, so the email cannot carry it.
 *
 * Nothing here throws; a database error is an outcome, logged with a count and
 * never with a name or a number.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** How long a client must have waited before the office is told. */
export const UNANSWERED_AFTER_MS = 15 * 60_000;
/** The most conversations one run claims (and one email names). */
export const ALERT_BATCH = 50;
/** Where the inbox lives in the dashboard (`INBOX_PATH` of its screen; a test keeps the two together). */
export const INBOX_ROUTE = "/dashboard/whatsapp";

const COLUMNS = "id, phone, contact_id, profile_name, unanswered_since";

type Due = {
  id: string;
  phone: string;
  contact_id: string | null;
  profile_name: string | null;
  unanswered_since: string;
};

export type AlertOutcome =
  /** The centre is closed: nothing was read, the wait is judged at opening. */
  | { status: "closed" }
  /** No way to send email: nothing was read or stamped. */
  | { status: "not_configured" }
  /** Nobody has waited long enough. */
  | { status: "none" }
  /** The email went; `count` conversations are in it. */
  | { status: "sent"; count: number }
  /** Resend refused it: the stamps were taken back, the next run tries again. */
  | { status: "refused"; count: number }
  /** The send may or may not have gone: the stamps are kept. */
  | { status: "unconfirmed"; count: number }
  /** A database step failed; see the log. */
  | { status: "failed" };

export type AlertDeps = {
  now: Date;
  /** Where the email goes: the centre's own address. */
  to: string;
  /** The site's address, for the link (`getAppUrl()`). */
  appUrl: string;
  isConfigured: () => boolean;
  /** Sends one email; resolves with Resend's error (null when there is none), rejects when there was no answer. */
  send: (mail: {
    to: string;
    subject: string;
    html: string;
  }) => Promise<{ error: unknown }>;
};

/** When a client's wait began, as the office reads it: the Canary day and hour. */
export function sinceLabel(instant: string): string {
  const time = Date.parse(instant);
  if (!Number.isFinite(time)) return "?";
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(time));
}

/** The name an alert uses: her contact's, else her WhatsApp profile's, else her number. One line. */
export function alertName(
  contact: { first_name: string | null; last_name: string | null } | undefined,
  row: Pick<Due, "profile_name" | "phone">,
): string {
  const own = cleanLine(
    [contact?.first_name, contact?.last_name]
      .filter((part): part is string => typeof part === "string")
      .join(" "),
    60,
  );
  return (
    own ?? cleanLine(row.profile_name, 60) ?? cleanLine(row.phone, 30) ?? "?"
  );
}

const rowsOf = <T>(data: unknown): T[] =>
  Array.isArray(data) ? (data as T[]) : [];

export async function sendUnansweredAlert(
  db: Db,
  deps: AlertDeps,
): Promise<AlertOutcome> {
  try {
    if (!isCentreOpen(deps.now)) return { status: "closed" };
    if (!deps.isConfigured()) return { status: "not_configured" };

    const nowIso = deps.now.toISOString();
    const cutoff = new Date(
      deps.now.getTime() - UNANSWERED_AFTER_MS,
    ).toISOString();

    const found = await db
      .from("whatsapp_conversations")
      .select(COLUMNS)
      .eq("status", "open")
      .not("unanswered_since", "is", null)
      .lte("unanswered_since", cutoff)
      .is("alerted_at", null)
      .order("unanswered_since", { ascending: true })
      .limit(ALERT_BATCH);
    if (found.error) {
      console.error(
        "[inbox alert] could not read who waits:",
        found.error.message,
      );
      return { status: "failed" };
    }
    const candidates = rowsOf<Due>(found.data);
    if (candidates.length === 0) return { status: "none" };

    // The claim: the same rule, again, in the statement that stamps. A reply
    // that cleared a wait since the read above is not in what comes back.
    const claimedRows = await db
      .from("whatsapp_conversations")
      .update({ alerted_at: nowIso })
      .in(
        "id",
        candidates.map((row) => row.id),
      )
      .eq("status", "open")
      .not("unanswered_since", "is", null)
      .lte("unanswered_since", cutoff)
      .is("alerted_at", null)
      .select(COLUMNS);
    if (claimedRows.error) {
      console.error(
        "[inbox alert] could not claim the alert:",
        claimedRows.error.message,
      );
      return { status: "failed" };
    }
    const claimed = rowsOf<Due>(claimedRows.data).sort((a, b) =>
      a.unanswered_since < b.unanswered_since ? -1 : 1,
    );
    if (claimed.length === 0) return { status: "none" };
    const ids = claimed.map((row) => row.id);

    // The names. If they cannot be read the email still goes, with what the
    // conversation itself knows (her profile name, her number).
    const names = new Map<
      string,
      { first_name: string | null; last_name: string | null }
    >();
    const contactIds = [
      ...new Set(
        claimed
          .map((row) => row.contact_id)
          .filter((id): id is string => typeof id === "string"),
      ),
    ];
    if (contactIds.length > 0) {
      const contacts = await db
        .from("contacts")
        .select("id, first_name, last_name")
        .in("id", contactIds);
      if (contacts.error) {
        console.error(
          "[inbox alert] could not read the names:",
          contacts.error.message,
        );
      } else {
        for (const contact of rowsOf<{
          id: string;
          first_name: string | null;
          last_name: string | null;
        }>(contacts.data)) {
          names.set(contact.id, contact);
        }
      }
    }
    const waiting: WaitingConversation[] = claimed.map((row) => ({
      name: alertName(
        row.contact_id ? names.get(row.contact_id) : undefined,
        row,
      ),
      since: sinceLabel(row.unanswered_since),
    }));

    const base = deps.appUrl.replace(/\/+$/, "");
    const panelUrl =
      claimed.length === 1
        ? `${base}${INBOX_ROUTE}?c=${claimed[0]!.id}`
        : `${base}${INBOX_ROUTE}`;

    let answer: { error: unknown };
    try {
      answer = await deps.send({
        to: deps.to,
        subject: staffInboxUnansweredSubject(claimed.length),
        html: staffInboxUnansweredEmail({
          locale: "es",
          total: claimed.length,
          waiting,
          minutes: UNANSWERED_AFTER_MS / 60_000,
          panelUrl,
        }),
      });
    } catch (err) {
      // No answer: it may have gone. The stamps stay: a second copy is worse.
      console.error(
        `[inbox alert] the email to the office got no answer (${claimed.length} conversation(s)); stamps kept:`,
        err instanceof Error ? err.message : "unknown error",
      );
      return { status: "unconfirmed", count: claimed.length };
    }

    if (answer.error) {
      // Resend said no: nothing left. The stamps are taken back, but only the
      // ones this run wrote, so a stamp of somebody else's is never undone.
      const undone = await db
        .from("whatsapp_conversations")
        .update({ alerted_at: null })
        .in("id", ids)
        .eq("alerted_at", nowIso);
      if (undone.error) {
        console.error(
          "[inbox alert] the email was refused and the stamps could not be taken back:",
          undone.error.message,
        );
      }
      console.error(
        `[inbox alert] the email to the office was refused (${claimed.length} conversation(s)); it is tried again at the next run`,
      );
      return { status: "refused", count: claimed.length };
    }
    return { status: "sent", count: claimed.length };
  } catch (err) {
    console.error(
      "[inbox alert] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return { status: "failed" };
  }
}
