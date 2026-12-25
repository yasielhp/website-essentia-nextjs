"use server";

import { getAdminClient } from "@/lib/insforge-admin";
import { AuthError, requireRole, type AuthContext } from "@/lib/auth-guard";
import { removeBookingFromCalendars } from "@/lib/calendar-propagate";
import {
  recordBookingEvent,
  recordBookingEvents,
} from "@/lib/booking-events/record";
import type {
  BookingEventActorRole,
  BookingEventInput,
} from "@/lib/booking-events/types";
import { formatPrice, parseIsoDate } from "@/utils/format";
import { amountOwed } from "@/lib/payments/amounts";
import {
  readRefundContext,
  settleRefundOnCancel,
  withdrawRefundOnReactivation,
} from "@/lib/bookings/refunds";
import { cancelErasesOnlinePayment } from "@/lib/bookings/refund-rules";
import { settleBonusOnCancel } from "@/lib/bonuses/settle";
import { reactivationProblem } from "@/lib/bonuses/reactivation";
import {
  retakeGiftOnReactivation,
  settleGiftOnCancel,
} from "@/lib/gifts/settle";
import { isSlotTaken, SLOT_TAKEN } from "@/lib/bookings/slot-taken";
import { freeBookingProblem } from "@/lib/bookings/free-booking";
import {
  COUNTER_METHODS,
  FREE_METHOD,
  canGiveFree,
} from "@/lib/payments/methods";
import { bookingAccess, partnerMayEdit } from "@/lib/bookings/booking-access";
import { readEditPayload } from "@/lib/bookings/edit-payload";
import type { UpdateBookingPayload } from "@/types/booking";

/**
 * Booking mutations of the dashboard. Each requires a role of the team via the
 * caller's access token, and a partner reaches only her own bookings
 * (`partner_id`), as she does on her screens.
 *
 * The public booking form's writes (its draft, the day and hour, the booking)
 * are no longer here: they take strict input and decide price, status and
 * account on the server, in `app/actions/public-booking.ts`.
 *
 * Every mutation here also writes its own line into the booking history, for
 * the same reason the notifications are sent from where the change happens: an
 * entry composed anywhere else could describe a change that never landed, and
 * the trail is what the centre reads to settle who moved a session to Thursday.
 */

/**
 * `jueves 20 ago, 14:00` — a moment as the person reading the history says it.
 *
 * The trail is prose, and an ISO date dropped into the middle of a sentence is
 * the one thing on that screen nobody can read at a glance.
 */
function humanMoment(
  date: string | null | undefined,
  time: string | null | undefined,
): string {
  const parsed = parseIsoDate(date);
  if (!parsed) return time || "sin fecha";

  // Spanish puts a comma after the weekday, which would collide with the one
  // separating the day from the hour: `jueves, 20 ago, 14:00`.
  const day = parsed
    .toLocaleDateString("es-ES", {
      weekday: "long",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    })
    .replace(",", "");

  return time ? `${day}, ${time}` : day;
}

/** `Reserva creada · Terapias manuales · jueves 20 ago, 14:00`. */
function bookingLine(
  prefix: string,
  serviceTitle: string | null | undefined,
  date: string | null | undefined,
  time: string | null | undefined,
): string {
  return [prefix, serviceTitle?.trim(), humanMoment(date, time)]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The first names of the people a booking changed hands between.
 *
 * The first name and not the full one: the summary is a sentence about a
 * colleague, and `Profesional cambiado de Yuliana Pérez a Dolores Ramírez` is
 * not how anyone at the centre refers to them.
 */
async function staffFirstNames(
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (wanted.length === 0) return names;

  const { data } = await getAdminClient()
    .database.from("profiles")
    .select("id, first_name, full_name")
    .in("id", wanted);

  for (const profile of (data ?? []) as {
    id: string;
    first_name: string | null;
    full_name: string | null;
  }[]) {
    const name =
      profile.first_name?.trim() || profile.full_name?.trim().split(" ")[0];
    if (name) names.set(profile.id, name);
  }
  return names;
}

/**
 * Records a booking taken at the desk, once its row exists.
 *
 * It lives here rather than beside the form that creates it because that form
 * runs in the browser, and `recordBookingEvent` writes with the service key —
 * so the entry has to be written on this side of the wire. A role is required
 * for the same reason every other action here requires one: a Server Action is
 * a public endpoint, and an unguarded one would let anybody invent entries in
 * the record the centre trusts.
 *
 * The wording is built from the stored row rather than from the form, so the
 * history can only ever describe a booking that was really written.
 */
export async function recordBookingCreated(
  accessToken: string | null,
  bookingId: string,
): Promise<void> {
  let actor: AuthContext;
  try {
    actor = await requireRole(accessToken);
  } catch (err) {
    // A missing entry is not worth failing a booking that is already saved.
    if (err instanceof AuthError) return;
    throw err;
  }

  // A uuid, and a booking this member of the team may act on (a partner's
  // own): an entry is never invented on somebody else's booking.
  if (!(await bookingAccess(actor, bookingId)).ok) return;

  const { data } = await getAdminClient()
    .database.from("bookings")
    .select("service_title, date, time")
    .eq("id", bookingId)
    .maybeSingle();

  const row = data as {
    service_title: string | null;
    date: string | null;
    time: string | null;
  } | null;

  await recordBookingEvent({
    bookingId,
    channel: "system",
    event: "created",
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
    summary: bookingLine(
      "Reserva creada",
      row?.service_title,
      row?.date,
      row?.time,
    ),
  });
}

/**
 * Records the money already collected when a booking was taken at the desk.
 *
 * The amount is read from the stored row, not from the caller, so the history
 * can only describe what was really written. It adds an entry and nothing
 * else: adding to `amount_paid_eur` here too would count the money twice.
 */
export async function recordBookingPaymentNote(
  accessToken: string | null,
  bookingId: string,
  method: string,
): Promise<void> {
  let actor: AuthContext;
  try {
    actor = await requireRole(accessToken);
  } catch (err) {
    if (err instanceof AuthError) return;
    throw err;
  }
  if (!(await bookingAccess(actor, bookingId)).ok) return;

  const { data } = await getAdminClient()
    .database.from("bookings")
    .select("amount_paid_eur, price_eur")
    .eq("id", bookingId)
    .maybeSingle();
  const row = data as {
    amount_paid_eur: number | string | null;
    price_eur: number | string | null;
  } | null;
  const paid = Number(row?.amount_paid_eur ?? 0);
  if (method === FREE_METHOD && paid === 0) {
    await recordBookingEvent({
      bookingId,
      channel: "payment",
      event: "paid",
      actorId: actor.userId,
      actorRole: actor.role as BookingEventActorRole,
      summary: `Gratis al crear · no se cobra (precio ${formatPrice(Number(row?.price_eur ?? 0), "es")})`,
      payload: { amountEur: 0, method, owedEur: 0 },
    });
    return;
  }
  if (paid <= 0) return;

  const owed = amountOwed(Number(row?.price_eur ?? 0), paid);
  const label = (COUNTER_METHODS as readonly string[]).includes(method)
    ? ` (${method})`
    : "";
  await recordBookingEvent({
    bookingId,
    channel: "payment",
    event: "paid",
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
    summary:
      `Cobrado al crear · ${formatPrice(paid, "es")}${label}` +
      (owed > 0 ? ` · pendiente ${formatPrice(owed, "es")}` : ""),
    payload: { amountEur: paid, method: method || null, owedEur: owed },
  });
}

/**
 * Deletes a booking outright. Administrators and staff only: a partner's
 * screen offers no delete, and with the browser's key nobody could ever
 * delete a booking (there was never a DELETE policy).
 */
export async function deleteBooking(
  accessToken: string | null,
  bookingId: string,
): Promise<{ error: string | null }> {
  let actor: AuthContext;
  try {
    actor = await requireRole(accessToken, ["admin", "staff"]);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    throw err;
  }

  if (!bookingId) return { error: "Falta el identificador de la reserva." };
  const access = await bookingAccess(actor, bookingId);
  if (!access.ok) return { error: access.error };

  // Before the row goes: the event ids live on it and on its mirror rows, and
  // once they are deleted there is nothing left to find the events by.
  await removeBookingFromCalendars(bookingId);

  // Also before the row goes, and for the same kind of reason: the entry points
  // at the booking through a foreign key, so an insert once it is gone would be
  // refused. The column is `ON DELETE SET NULL`, so the entry outlives what it
  // describes — which is why the summary names the session rather than leaving
  // a reader to follow a link that no longer goes anywhere.
  const { data } = await getAdminClient()
    .database.from("bookings")
    .select("service_title, date, time")
    .eq("id", bookingId)
    .maybeSingle();

  const removed = data as {
    service_title: string | null;
    date: string | null;
    time: string | null;
  } | null;

  await recordBookingEvent({
    bookingId,
    channel: "system",
    event: "deleted",
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
    summary: bookingLine(
      "Reserva eliminada",
      removed?.service_title,
      removed?.date,
      removed?.time,
    ),
  });

  const { error } = await getAdminClient()
    .database.from("bookings")
    .delete()
    .eq("id", bookingId);

  return { error: (error as { message?: string } | null)?.message ?? null };
}

/**
 * The booking as it stood before an edit.
 *
 * It arrives as the whole row now that `update_booking_returning_previous`
 * hands it back, rather than the hand-written column list this used to keep in
 * step with the payload — a list that went stale the moment either side gained
 * a field.
 */
type EditedColumns = Partial<UpdateBookingPayload>;

/**
 * One line per thing the person at the desk actually did.
 *
 * A single save can move a session, hand it to somebody else and correct the
 * client's phone number, and each of those is a different question a reader of
 * the history is trying to answer — but a save that touches six fields of the
 * address is still one edit. So the moves that have their own vocabulary get
 * their own entry, and everything else is gathered into one `edited`.
 *
 * The comparison is the same one the client's email and the professional's
 * WhatsApp are decided by, applied to the row as stored rather than to the copy
 * the screen loaded — if somebody else moved the booking in the meantime, the
 * history is right about what this save changed.
 */
async function recordBookingEdit(
  bookingId: string,
  before: EditedColumns,
  after: UpdateBookingPayload,
  actor: AuthContext,
): Promise<void> {
  const base = {
    bookingId,
    channel: "system" as const,
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
  };
  const entries: BookingEventInput[] = [];

  const statusChanged = after.status !== before.status;
  // Confirming and cancelling are the two the history has words of its own for;
  // any other change of state is just another edited field.
  const statusIsItsOwnEvent =
    statusChanged &&
    (after.status === "confirmed" || after.status === "cancelled");
  if (statusIsItsOwnEvent) {
    entries.push({
      ...base,
      event: after.status === "confirmed" ? "confirmed" : "cancelled",
      summary:
        after.status === "confirmed"
          ? "Reserva confirmada"
          : "Reserva cancelada",
      payload: {
        status: { before: before.status ?? null, after: after.status },
      },
    });
  }

  const dateTimeChanged =
    after.date !== (before.date ?? null) ||
    (after.time ?? "") !== (before.time ?? "");
  if (dateTimeChanged) {
    entries.push({
      ...base,
      event: "rescheduled",
      summary: `Hora cambiada de ${humanMoment(before.date, before.time)} a ${humanMoment(after.date, after.time)}`,
      payload: {
        date: { before: before.date ?? null, after: after.date },
        time: { before: before.time ?? null, after: after.time },
      },
    });
  }

  // `staff_id` is optional on the payload, and a caller that omits it is not
  // saying the booking has nobody — it is saying it did not touch that.
  const staffChanged =
    after.staff_id !== undefined &&
    (after.staff_id ?? "") !== (before.staff_id ?? "");
  if (staffChanged) {
    const names = await staffFirstNames([before.staff_id, after.staff_id]);
    const from = before.staff_id ? (names.get(before.staff_id) ?? "—") : null;
    const to = after.staff_id ? (names.get(after.staff_id) ?? "—") : null;
    entries.push({
      ...base,
      // A swap is an assignment: somebody holds this booking now.
      event: to ? "assigned" : "unassigned",
      summary: to
        ? from
          ? `Profesional cambiado de ${from} a ${to}`
          : `Profesional asignado: ${to}`
        : `Profesional retirado: ${from}`,
      payload: {
        staffId: {
          before: before.staff_id ?? null,
          after: after.staff_id ?? null,
        },
      },
    });
  }

  // Everything the vocabulary above has no word for, named once.
  const changed: string[] = [];
  const rest: Record<string, unknown> = {};
  const note = (label: string, field: string, was: unknown, now: unknown) => {
    if (was === now) return;
    if (!changed.includes(label)) changed.push(label);
    rest[field] = { before: was ?? null, after: now ?? null };
  };

  note("servicio", "service_id", before.service_id, after.service_id);
  note("servicio", "service_title", before.service_title, after.service_title);
  // The duration comes from the session type, so a change of one is a change of
  // the other and naming both would read as two edits.
  note("tipo de sesión", "tier_id", before.tier_id ?? null, after.tier_id);
  note("tipo de sesión", "duration", before.duration ?? null, after.duration);
  // A `numeric` column can come back as `"45.00"` where the payload writes 45,
  // and compared as they are that would report a price change on every save.
  // An omitted price means "keep the one stored" (a web booking may carry a
  // discount), which is not a change.
  if (after.price_eur !== undefined) {
    const priceBefore =
      before.price_eur == null ? null : Number(before.price_eur);
    note("precio", "price_eur", priceBefore, after.price_eur);
  }
  if (after.amount_paid_eur !== undefined) {
    note(
      "pago",
      "amount_paid_eur",
      Number(before.amount_paid_eur ?? 0),
      after.amount_paid_eur,
    );
  }
  if (after.payment_status !== undefined) {
    note("pago", "payment_status", before.payment_status, after.payment_status);
  }
  note("lugar", "location", before.location ?? null, after.location);
  note(
    "lugar",
    "location_address",
    before.location_address ?? null,
    after.location_address,
  );
  note("notas", "notes", before.notes ?? null, after.notes);
  note("datos del cliente", "first_name", before.first_name, after.first_name);
  note("datos del cliente", "last_name", before.last_name, after.last_name);
  note("datos del cliente", "email", before.email, after.email);
  note("datos del cliente", "phone", before.phone ?? null, after.phone);
  // Back to `pending`, say: a real change of state with no entry of its own.
  if (statusChanged && !statusIsItsOwnEvent) {
    note("estado", "status", before.status, after.status);
  }

  if (changed.length > 0) {
    entries.push({
      ...base,
      event: "edited",
      summary: `Reserva editada: ${changed.join(", ")}`,
      payload: rest,
    });
  }

  // One insert, so a save never shows up half-recorded.
  await recordBookingEvents(entries);
}

/** The answer to a save that cancels and also undoes an online payment. */
const REFUND_PAYMENT_CONFLICT = "refund_payment_conflict";

/** The answer to a partner saving a booking that is not hers. */
const PARTNER_NOT_OWN = "Insufficient permissions for this operation";

/** The answer to a partner saving one of hers inside the last 24 hours. */
const PARTNER_WINDOW = "partner_window";

/**
 * Full booking edit from the dashboard. Staff only.
 *
 * `options.refundLate` is the team's answer, for a booking paid online that
 * they cancel inside the last 24 hours, to "return the money anyway?". It is
 * read only from an administrator or a member of staff, and only as `true`;
 * anything else is "no refund", which is what the Terms say for a late
 * cancellation. At least 24 hours before, the refund is owed whatever it says.
 * `options.bonusReturnLate` is the same answer for a session drawn from a
 * bonus: "give the session back to the bonus?", lost otherwise.
 */
export async function updateBookingByAdmin(
  accessToken: string | null,
  bookingId: string,
  input: UpdateBookingPayload,
  options?: { refundLate?: boolean; bonusReturnLate?: boolean },
): Promise<{ error: string | null }> {
  let actor: AuthContext;
  try {
    actor = await requireRole(accessToken);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    throw err;
  }

  if (!bookingId) return { error: "Falta el identificador de la reserva." };
  // What the edit screen sends, checked before anything is read: an hour
  // `HH:MM`, a status of its own, no key the screen does not send.
  const payload = readEditPayload(input);
  if (!payload) return { error: "invalid" };

  // A partner edits her own bookings and nobody else's, as her screens show
  // her only those. With the browser's key that was the database's rule
  // (`partner_id = auth.uid()`); through the service key it has to be this one
  // (`bookingAccess`). And only while the session is more than 23 hours and 59
  // minutes away, on the Canary clock, judged on the booking as it stands
  // before this save: her screen has always sent her back from the edit
  // inside that window, and now the server says the same.
  const access = await bookingAccess(actor, bookingId);
  if (!access.ok) {
    return {
      error:
        access.error === "forbidden"
          ? PARTNER_NOT_OWN
          : access.error === "not_found"
            ? "not_found"
            : access.error === "invalid"
              ? "invalid"
              : "failed",
    };
  }
  // And the day and hour it is moved to: a partner cannot bring one of hers
  // into the last 24 hours either.
  if (
    actor.role === "partner" &&
    (!partnerMayEdit(access.booking.date, access.booking.time) ||
      !partnerMayEdit(payload.date, payload.time))
  ) {
    return { error: PARTNER_WINDOW };
  }

  // A save that cancels AND sets the payment back (to "Pendiente", or a lower
  // amount) would wipe the online payment before the refund owed on it is
  // recorded. Read before writing, and refused: the money paid online goes
  // back through "Marcar como reembolsado".
  if (
    payload.status === "cancelled" &&
    (payload.payment_status !== undefined ||
      payload.amount_paid_eur !== undefined)
  ) {
    const ctx = await readRefundContext(bookingId);
    if (
      ctx &&
      ctx.booking.status !== "cancelled" &&
      cancelErasesOnlinePayment(ctx.booking, ctx.entries, payload)
    ) {
      return { error: REFUND_PAYMENT_CONFLICT };
    }
  }

  // Giving a booking away is the centre's call, and only for one that has
  // taken no money (`freeBookingProblem`).
  if (payload.payment_mode === FREE_METHOD) {
    if (!canGiveFree(actor.role)) return { error: PARTNER_NOT_OWN };
    const refused = await freeBookingProblem(bookingId);
    if (refused) return { error: refused };
    if (Number(payload.amount_paid_eur ?? 0) > 0) return { error: "invalid" };
  }

  // Bringing a booking back draws its bonus session again.
  if (payload.status !== "cancelled" && payload.status !== "draft") {
    const refused = await reactivationProblem(bookingId);
    if (refused) return { error: refused };
  }

  const db = getAdminClient().database;

  // One call that writes the row and returns what it was.
  //
  // The history has to say what the session was moved *from*, and that value is
  // gone the instant the update lands — which is why this used to be a read
  // followed by a write, one waiting on the other. They are not independent
  // work that happens to be sequential: they are the same row, and racing them
  // would let the read land after the write and report "de las 16:00 a las
  // 16:00". `update_booking_returning_previous` settles both in one statement,
  // under `FOR UPDATE`, so the trip is halved and two people saving at once can
  // no longer read the same "before".
  const { data: before, error } = await db.rpc(
    "update_booking_returning_previous",
    { p_id: bookingId, p_payload: payload },
  );

  if (error) {
    // The professional already has another booking at that hour: the
    // database refuses it (`bookings_no_overlap`), and the screen says so in
    // words rather than with Postgres' message.
    if (isSlotTaken(error)) return { error: SLOT_TAKEN };
    return { error: (error as { message?: string }).message ?? null };
  }

  if (before) {
    try {
      await recordBookingEdit(
        bookingId,
        before as EditedColumns,
        payload,
        actor,
      );
    } catch {
      // fail-open: resolving the professionals' names is a second request, and
      // a booking that saved must not come back as an error because the line
      // describing it could not be written.
    }

    // Cancelled by this save: money paid online may be owed back. Judged on
    // the session as it stood before the save, which may also have moved it.
    const was = before as EditedColumns;
    if (was.status !== "cancelled" && payload.status === "cancelled") {
      await settleRefundOnCancel({
        bookingId,
        source: "dashboard",
        actorId: actor.userId,
        actorRole: actor.role as BookingEventActorRole,
        date: was.date ?? null,
        time: was.time ?? null,
        teamRefundsLate:
          options?.refundLate === true &&
          (actor.role === "admin" || actor.role === "staff"),
      });
      // A bonus session: back to the bonus in time; inside the last 24 hours
      // lost unless the team ticked "Devolver la sesión al bono" (never a
      // partner's call).
      await settleBonusOnCancel({
        bookingId,
        source: "dashboard",
        actorId: actor.userId,
        actorRole: actor.role as BookingEventActorRole,
        date: was.date ?? null,
        time: was.time ?? null,
        teamReturnsLate:
          options?.bonusReturnLate === true &&
          (actor.role === "admin" || actor.role === "staff"),
      });
      await settleGiftOnCancel({
        bookingId,
        actorId: actor.userId,
        actorRole: actor.role as BookingEventActorRole,
        date: was.date ?? null,
        time: was.time ?? null,
      });
    } else if (
      (was.status === "cancelled" || was.status === "draft") &&
      payload.status !== "cancelled" &&
      payload.status !== "draft"
    ) {
      // Brought back, or a paid draft whose hour was taken given another
      // one and confirmed: a refund still pending is no longer owed.
      await withdrawRefundOnReactivation({
        bookingId,
        actorId: actor.userId,
        actorRole: actor.role as BookingEventActorRole,
      });
      await retakeGiftOnReactivation({
        bookingId,
        actorId: actor.userId,
        actorRole: actor.role as BookingEventActorRole,
      });
    }
  }

  return { error: null };
}
