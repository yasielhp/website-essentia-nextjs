import { getAdminClient } from "@/lib/insforge-admin";
import { selectInChunks } from "@/lib/chunk-ids";
import { removeBookingFromCalendars } from "@/lib/calendar-propagate";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { normalizeEmail } from "@/utils/contact";
import {
  AWAITING_PAYMENT_STATUSES,
  ONLINE_PAYMENT_MODES,
} from "./awaiting-payment";
import {
  UNPAID_EXPIRY_MS,
  isExpiredUnpaid,
  type ExpirableBooking,
} from "./expire-unpaid";
import { notifyPaymentIncomplete } from "./payment-incomplete";
import { DESK_ROLES, payLinkDeadline } from "./payment-link";
import { sessionStartsAt } from "./cancellation-window";
import { RELEASE_SUMMARY } from "./release-abandoned";

/**
 * How long, from the start of a run, new «payment not completed» emails may
 * still be begun. The route may run 60 seconds; a backlog of releases (the
 * job stopped for a while) must not take it past that with half its emails
 * unsent and the rest of the job (the sign-in records' purge) undone. What is
 * left is logged.
 */
export const EMAIL_BUDGET_MS = 40_000;

/**
 * A booking she let go at the bank (`releaseAbandonedBooking`: «Cancelar» on
 * the bank's page, or «Empezar de nuevo») is released at once, but her email
 * waits as long as the cron gives a booking left at the bank: half an hour, so
 * one who tries again and pays is not told her payment failed.
 */
export const BANK_RETURN_EMAIL_DELAY_MS = UNPAID_EXPIRY_MS;

/**
 * How far back the cron looks for released bookings still owed their email:
 * those let go at the bank, and its own releases whose email was not begun
 * (out of time, or the check before it could not be read), which the next
 * runs take up. The job runs every fifteen minutes, so this only matters after
 * it stopped for a while (or on the first run after a deploy): a release older
 * than this gets no email, rather than a late one.
 */
export const EMAIL_LOOKBACK_MS = 6 * 60 * 60 * 1000;

/** The history line of a booking this cron released. */
export const EXPIRED_SUMMARY = "Caducada: no se completó el pago";

/**
 * The history line of a booking made at the desk with a payment link that was
 * not paid in time. Its own words on purpose: `releasedOwingEmail` finds the
 * web bookings owed an email by `RELEASE_SUMMARY` and `EXPIRED_SUMMARY`, and a
 * desk booking must never be among them (its link would be dead).
 */
export const PAY_LINK_EXPIRED_SUMMARY =
  "Caducada: no se pagó el enlace de pago a tiempo";

/** The roles of a booking made on the website. */
const WEB_ROLES = ["client", "anonymous"];

export type ExpireDeps = {
  /** The client's email for one released booking; never throws. */
  notify?: (bookingId: string, now: Date) => Promise<unknown>;
  /** The clock of the email budget, for tests. */
  elapsedMs?: () => number;
};

/**
 * Cancels the web bookings whose payment was never completed, freeing the slot.
 *
 * The query only narrows; `isExpiredUnpaid` decides. The update repeats the
 * `pending` + unpaid guard so a payment that lands between the read and the
 * write is not cancelled underneath the client.
 *
 * Then, and only once EVERY release of the run is written, the «payment not
 * completed» email (`notifyPaymentIncomplete`, with a link to resume the
 * booking) goes to each client whose booking this run released AND to each
 * whose booking was let go at the bank half an hour ago or more
 * (`releasedOwingEmail`, owner's decision of 2026-12-06): best effort, one at
 * a time, never throwing, so an email can neither undo nor hold up a release.
 * Neither is written to when the same address has made a booking SINCE (paid,
 * waiting for the bank, released in its turn, or made by the team): only her
 * latest attempt is hers to resume (`bookedAgain`).
 */
export async function expireUnpaidBookings(
  now: Date = new Date(),
  deps: ExpireDeps = {},
): Promise<{ expired: string[] }> {
  const started = Date.now();
  const elapsed = deps.elapsedMs ?? (() => Date.now() - started);
  const db = getAdminClient().database;
  const cutoff = new Date(now.getTime() - UNPAID_EXPIRY_MS).toISOString();

  const { data } = await db
    .from("bookings")
    .select(
      "id, status, payment_status, payment_mode, created_by_role, created_at, email",
    )
    .eq("status", "pending")
    .in("payment_status", [...AWAITING_PAYMENT_STATUSES])
    .in("payment_mode", [...ONLINE_PAYMENT_MODES])
    .lt("created_at", cutoff);

  const rows = (data ?? []) as (ExpirableBooking & Owed)[];
  const expired = rows.length === 0 ? [] : await release(db, rows, now);
  const released = await releasedOwingEmail(db, now);

  // The emails, after every release is written.
  const owed = [
    ...rows.filter((r) => expired.includes(r.id)),
    ...released.filter((b) => !expired.includes(b.id)),
  ];
  const notify = deps.notify ?? notifyPaymentIncomplete;
  for (const [index, booking] of owed.entries()) {
    if (elapsed() > EMAIL_BUDGET_MS) {
      console.error(
        "[expire-unpaid] out of time: no payment-not-completed email for",
        owed
          .slice(index)
          .map((b) => b.id)
          .join(", "),
      );
      break;
    }
    try {
      const again = await bookedAgain(db, booking);
      // Unreadable: nothing this time; the next run asks again.
      if (again !== false) continue;
      await notify(booking.id, now);
    } catch (err) {
      // It does not throw; this is for the day it does.
      console.error(
        "[expire-unpaid] payment-not-completed email failed:",
        err instanceof Error ? err.message : "unknown",
      );
    }
  }
  // The desk's bookings with a payment link, by their own deadline (24 hours
  // from the link, or the start of the session). They are released but never
  // emailed, and never counted among the web's.
  const linkExpired = await releaseExpiredPayLinks(db, now);
  return { expired: [...expired, ...linkExpired] };
}

/** A booking that may be owed the email: who to, and since when she has not booked again. */
type Owed = { id: string; email?: string | null; created_at: string };

type Db = ReturnType<typeof getAdminClient>["database"];

async function release(
  db: Db,
  rows: (ExpirableBooking & Owed)[],
  now: Date,
): Promise<string[]> {
  // When each one's payment was last opened, and when the last step made it a
  // booking: the window runs from the later of those and its own creation.
  // Unreadable, nothing is released this time (a client may be at the bank);
  // the next run decides.
  //
  // How many bookings wait unpaid is bounded by nothing but the traffic (a
  // burst of abandoned ones, or the backlog after the job was stopped), and
  // their ids travel in the address of the request, so the history is read a
  // hundred bookings at a time. One chunk that fails is a history that cannot
  // be read: nothing is released.
  const { data: opened, error: openedError } = await selectInChunks<
    { booking_id: string; channel: string; event: string; created_at: string },
    { message: string }
  >(
    rows.map((r) => r.id),
    (ids) =>
      db
        .from("booking_events")
        .select("booking_id, channel, event, created_at")
        .in("booking_id", ids)
        .in("channel", ["payment", "system"])
        .in("event", ["checkout", "created"]),
  );
  if (openedError) {
    console.error("[expire-unpaid] checkout history unreadable:", openedError);
    return [];
  }
  const lastCheckout = new Map<string, string>();
  const lastPromoted = new Map<string, string>();
  for (const e of (opened ?? []) as {
    booking_id: string;
    channel: string;
    event: string;
    created_at: string;
  }[]) {
    const into =
      e.channel === "payment" && e.event === "checkout"
        ? lastCheckout
        : e.channel === "system" && e.event === "created"
          ? lastPromoted
          : null;
    if (!into) continue;
    const seen = into.get(e.booking_id);
    if (!seen || e.created_at > seen) into.set(e.booking_id, e.created_at);
  }

  const candidates = rows.filter((row) =>
    isExpiredUnpaid(
      row,
      now,
      lastCheckout.get(row.id) ?? null,
      lastPromoted.get(row.id) ?? null,
    ),
  );

  const expired: string[] = [];
  for (const { id } of candidates) {
    const { data: updated } = await db
      .from("bookings")
      .update({ status: "cancelled" })
      .eq("id", id)
      .eq("status", "pending")
      .in("payment_status", ["pending", "failed"])
      .select("id");
    if (((updated ?? []) as unknown[]).length === 0) continue;

    expired.push(id);
    await recordBookingEvent({
      bookingId: id,
      channel: "system",
      event: "cancelled",
      actorRole: "system",
      summary: EXPIRED_SUMMARY,
    });
    // Unpaid bookings are not meant to reach a calendar, but the hourly sync
    // may have copied one before it was cancelled.
    try {
      await removeBookingFromCalendars(id);
    } catch {
      // fail-open: the slot is already free in the database
    }
  }

  return expired;
}

/**
 * Releases the hour of the bookings the team made «pendiente de pago» whose
 * payment link ran out without a payment (point 2.5 of the corrections).
 *
 * WHICH: still `pending` and unpaid, made by the desk, AND with a `payment_link`
 * entry in the history: the deadline is the latest link's expiry, pushed back to
 * half an hour after the newest checkout opened (`payLinkDeadline`), so a client
 * at the bank is not released mid-payment. A desk booking with no link has no
 * deadline and is never touched, and neither is a web booking (its own half
 * hour is `release`'s).
 *
 * The history that holds the deadlines is read in chunks; one that cannot be
 * read releases NOTHING this time (a client may be at the bank): the next run
 * decides. The update repeats the `pending` + unpaid guard, so a payment that
 * lands between the read and the write is not cancelled underneath her. No
 * email goes out: she never had a booking confirmed, and a resume link is for
 * web bookings.
 */
async function releaseExpiredPayLinks(db: Db, now: Date): Promise<string[]> {
  const { data, error } = await db
    .from("bookings")
    .select("id, date, time")
    .eq("status", "pending")
    .in("payment_status", [...AWAITING_PAYMENT_STATUSES])
    .in("created_by_role", [...DESK_ROLES]);
  if (error) {
    console.error("[expire-unpaid] payment link bookings unreadable");
    return [];
  }
  const rows = (data ?? []) as {
    id: string;
    date: string | null;
    time: string | null;
  }[];
  // A session brought forward after its link was made is held only until it
  // starts (`payLinkDeadline`).
  const startOf = new Map(
    rows.map((row) => [row.id, sessionStartsAt(row.date, row.time)]),
  );
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return [];

  const { data: history, error: historyError } = await selectInChunks<
    {
      booking_id: string;
      channel: string;
      event: string;
      created_at: string;
      payload: unknown;
    },
    { message: string }
  >(ids, (chunk) =>
    db
      .from("booking_events")
      .select("booking_id, channel, event, created_at, payload")
      .in("booking_id", chunk)
      .eq("channel", "payment")
      .in("event", ["payment_link", "checkout"]),
  );
  if (historyError) {
    console.error("[expire-unpaid] payment link history unreadable");
    return [];
  }
  const byBooking = new Map<string, NonNullable<typeof history>>();
  for (const entry of history ?? []) {
    const list = byBooking.get(entry.booking_id) ?? [];
    list.push(entry);
    byBooking.set(entry.booking_id, list);
  }

  const released: string[] = [];
  for (const id of ids) {
    const deadline = payLinkDeadline(
      byBooking.get(id) ?? [],
      startOf.get(id) ?? null,
    );
    if (!deadline || deadline.getTime() > now.getTime()) continue;
    // The team may have made a NEW link since the history was read above
    // («Generar enlace nuevo» on the booking's page): read this booking's
    // entries again right before releasing it, and keep it if the new
    // deadline has not passed. Unreadable: keep it (the next run decides).
    const { data: fresh, error: freshError } = await db
      .from("booking_events")
      .select("booking_id, channel, event, created_at, payload")
      .eq("booking_id", id)
      .eq("channel", "payment")
      .in("event", ["payment_link", "checkout"]);
    if (freshError) continue;
    const freshDeadline = payLinkDeadline(
      (fresh ?? []) as Parameters<typeof payLinkDeadline>[0],
      startOf.get(id) ?? null,
    );
    if (!freshDeadline || freshDeadline.getTime() > now.getTime()) continue;
    const { data: updated } = await db
      .from("bookings")
      .update({ status: "cancelled" })
      .eq("id", id)
      .eq("status", "pending")
      .in("payment_status", ["pending", "failed"])
      .select("id");
    if (((updated ?? []) as unknown[]).length === 0) continue;

    released.push(id);
    await recordBookingEvent({
      bookingId: id,
      channel: "system",
      event: "cancelled",
      actorRole: "system",
      summary: PAY_LINK_EXPIRED_SUMMARY,
    });
    try {
      await removeBookingFromCalendars(id);
    } catch {
      // fail-open: the slot is already free in the database
    }
  }
  return released;
}

/**
 * The released web bookings that may still be owed the email, from the last
 * `EMAIL_LOOKBACK_MS`: those let go at the bank (`releaseAbandonedBooking`
 * writes `RELEASE_SUMMARY`) `BANK_RETURN_EMAIL_DELAY_MS` ago or more, and
 * those this cron released (`EXPIRED_SUMMARY`) on an earlier run, whose email
 * may not have been begun. Still released and never paid. The query only
 * narrows; the times and the booking's own state decide. Unreadable, none this
 * time (the next run asks again).
 *
 * Every run inside the window hands the same booking on again:
 * `notifyPaymentIncomplete` writes to a booking ONCE (its history line).
 */
export async function releasedOwingEmail(db: Db, now: Date): Promise<Owed[]> {
  const from = now.getTime() - EMAIL_LOOKBACK_MS;
  const bankUntil = now.getTime() - BANK_RETURN_EMAIL_DELAY_MS;
  const { data, error } = await db
    .from("booking_events")
    .select("booking_id, summary, created_at")
    .eq("channel", "system")
    .eq("event", "cancelled")
    .in("summary", [RELEASE_SUMMARY, EXPIRED_SUMMARY])
    .gte("created_at", new Date(from).toISOString());
  if (error) {
    console.error("[expire-unpaid] released bookings unreadable:", error);
    return [];
  }
  const ids = (
    (data ?? []) as {
      booking_id: string | null;
      summary: string | null;
      created_at: string;
    }[]
  )
    .filter((e) => {
      const at = Date.parse(e.created_at);
      if (!Number.isFinite(at) || at < from || at > now.getTime()) return false;
      if (e.summary === RELEASE_SUMMARY) return at <= bankUntil;
      return e.summary === EXPIRED_SUMMARY;
    })
    .map((e) => e.booking_id)
    .filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return [];

  const { data: bookings, error: bookingsError } = await selectInChunks<
    {
      id: string;
      status: string | null;
      payment_status: string | null;
      payment_mode: string | null;
      created_by_role: string | null;
      created_at: string;
      email: string | null;
    },
    { message: string }
  >(ids, (chunk) =>
    db
      .from("bookings")
      .select(
        "id, status, payment_status, payment_mode, created_by_role, created_at, email",
      )
      .in("id", chunk),
  );
  if (bookingsError) {
    console.error("[expire-unpaid] released bookings unreadable");
    return [];
  }
  return (bookings ?? [])
    .filter(
      (b) =>
        b.status === "cancelled" &&
        WEB_ROLES.includes(b.created_by_role ?? "") &&
        (AWAITING_PAYMENT_STATUSES as readonly string[]).includes(
          b.payment_status ?? "",
        ) &&
        (ONLINE_PAYMENT_MODES as readonly string[]).includes(
          b.payment_mode ?? "",
        ),
    )
    .map(({ id, email, created_at }) => ({ id, email, created_at }));
}

/** `%address%` with ILIKE's wildcards escaped: a candidate list, decided in JS. */
const containing = (email: string) =>
  `%${email.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Whether the same address has made a booking SINCE this one: any status but a
 * draft (paid, waiting for the bank, released in its turn, made by the team).
 * Then the email is not hers to get for this one: she paid, or her latest
 * attempt gets its own. A draft does not count (she began again and left
 * before the payment, and this link is what brings her back).
 *
 * `false`: nothing since, write to her. `"unreadable"`: do not. An address
 * that is not one is `false` (`notifyPaymentIncomplete` sends nothing to it).
 * The query only narrows (the desk's rows are not normalised); the decision is
 * made on the normalised address.
 */
export async function bookedAgain(
  db: Db,
  booking: Owed,
): Promise<boolean | "unreadable"> {
  const email = normalizeEmail(booking.email);
  if (!email) return false;
  const { data, error } = await db
    .from("bookings")
    .select("id, email, status, created_at")
    .ilike("email", containing(email))
    .neq("status", "draft")
    .gt("created_at", booking.created_at);
  if (error) return "unreadable";
  const since = Date.parse(booking.created_at);
  return (
    (data ?? []) as {
      id: string;
      email: string | null;
      status: string | null;
      created_at: string;
    }[]
  ).some(
    (b) =>
      b.id !== booking.id &&
      b.status !== "draft" &&
      normalizeEmail(b.email) === email &&
      Date.parse(b.created_at) > since,
  );
}
