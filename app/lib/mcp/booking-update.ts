import { updateBookingByAdmin } from "@/actions/booking-draft";
import { notifyBooking } from "@/actions/booking-notifications";
import {
  pushBookingToCalendarsAction,
  syncBookingToCalendars,
} from "@/actions/calendar-propagate";
import { notifyStaffWhatsApp } from "@/actions/staff-whatsapp";
import { SLOT_TAKEN } from "@/lib/bookings/slot-taken";
import { getAdminClient } from "@/lib/insforge-admin";
import {
  getTimeSlotsForDashboard,
  isAvailableDay,
} from "@/utils/calendar-helpers";
import { parseDurationMinutes } from "@/utils/format";

/**
 * An assistant's change of a booking: what the dashboard's edit screen does
 * (`bookings/[id]/edit/save-booking.ts`), in the same order and through the
 * same actions, for the fields that move no money. The session type, the
 * place, the price, the payment and cancelling are not changed here.
 */

export type BookingChange = {
  date?: string;
  time?: string;
  staffId?: string;
  status?: "pending" | "confirmed" | "completed";
  notes?: string;
  client?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
  };
};

/** The booking as the assistant last read it. */
export type BookingSeen = { date: string; time: string; status: string };

type Row = {
  service_id: string;
  service_title: string | null;
  tier_id: string | null;
  duration: string | null;
  date: string | null;
  time: string | null;
  location: string | null;
  location_address: unknown;
  notes: string | null;
  staff_id: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  service_tiers: { label: string | null } | null;
};

export type BookingUpdateResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "not_found"
        | "changed"
        | "not_editable"
        | "not_assigned"
        | "slot_taken"
        | "not_offered"
        | "invalid"
        | "failed";
    };

export async function updateBookingFromAssistant(
  token: string,
  id: string,
  seen: BookingSeen,
  change: BookingChange,
): Promise<BookingUpdateResult> {
  const db = getAdminClient().database;
  const { data, error } = await db
    .from("bookings")
    .select(
      "service_id, service_title, tier_id, duration, date, time, location, location_address, notes, staff_id, first_name, last_name, email, phone, status, service_tiers(label)",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, error: "failed" };
  const row = data as unknown as Row | null;
  if (!row) return { ok: false, error: "not_found" };
  // A cancelled one comes back, and a draft is finished, in the panel: each
  // settles money there.
  if (row.status === "cancelled" || row.status === "draft") {
    return { ok: false, error: "not_editable" };
  }
  const day = row.date?.slice(0, 10) ?? null;
  const hour = row.time?.slice(0, 5) ?? null;
  if (day !== seen.date || hour !== seen.time || row.status !== seen.status) {
    return { ok: false, error: "changed" };
  }

  const next = {
    date: change.date ?? day,
    time: change.time ?? hour,
    staffId: change.staffId ?? row.staff_id,
    status: change.status ?? row.status,
    notes: change.notes === undefined ? row.notes : change.notes || null,
    firstName: change.client?.firstName ?? row.first_name ?? "",
    lastName: change.client?.lastName ?? row.last_name ?? "",
    email: change.client?.email ?? row.email ?? "",
    phone: change.client?.phone ?? row.phone,
  };

  // A new day or hour is one the edit screen would offer: a day of its
  // calendar (tomorrow to sixty days on) and a time of its grid.
  if (next.date !== day || next.time !== hour) {
    const [year, month, date] = (next.date ?? "").split("-").map(Number);
    const picked = new Date(year!, month! - 1, date);
    const offered = getTimeSlotsForDashboard(
      picked,
      undefined,
      parseDurationMinutes(row.duration),
    );
    if (
      (next.date !== day && !isAvailableDay(picked)) ||
      !offered.some((slot) => slot.time === next.time)
    ) {
      return { ok: false, error: "not_offered" };
    }
  }

  if (next.staffId && next.staffId !== row.staff_id && row.tier_id) {
    const { data: assigned } = await db
      .from("staff_tiers")
      .select("staff_id")
      .eq("tier_id", row.tier_id)
      .eq("staff_id", next.staffId)
      .maybeSingle();
    if (!assigned) return { ok: false, error: "not_assigned" };
  }

  const address =
    row.location_address === null || typeof row.location_address === "string"
      ? row.location_address
      : JSON.stringify(row.location_address);
  const saved = await updateBookingByAdmin(token, id, {
    service_id: row.service_id,
    service_title: row.service_title ?? row.service_id,
    tier_id: row.tier_id,
    duration: row.duration,
    date: next.date,
    time: next.time,
    location: row.location,
    location_address: address,
    staff_id: next.staffId,
    notes: next.notes,
    first_name: next.firstName,
    last_name: next.lastName,
    email: next.email,
    phone: next.phone,
    status: next.status,
  });
  if (saved.error) {
    // The action may hand back the database's text: only its own keys pass.
    if (saved.error === "not_found" || saved.error === "invalid") {
      return { ok: false, error: saved.error };
    }
    return {
      ok: false,
      error: saved.error === SLOT_TAKEN ? "slot_taken" : "failed",
    };
  }

  // The booking is saved: telling people never undoes it.
  const moved = next.date !== day || next.time !== hour;
  const confirmed = next.status !== row.status && next.status === "confirmed";
  const holderChanged = (next.staffId ?? "") !== (row.staff_id ?? "");
  const tell = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch {
      console.error("[mcp] a notice of a changed booking failed");
    }
  };
  const event = confirmed
    ? "confirmed"
    : next.status === row.status && moved
      ? "rescheduled"
      : null;
  if (event && next.email && next.date && next.time) {
    await tell(() =>
      notifyBooking(token, {
        bookingId: id,
        event,
        clientName: [next.firstName, next.lastName].filter(Boolean).join(" "),
        clientEmail: next.email,
        service: row.service_title ?? row.service_id,
        serviceId: row.service_id,
        sessionType: row.service_tiers?.label ?? null,
        date: next.date!,
        time: next.time!,
        duration: row.duration,
      }),
    );
  }
  if (holderChanged) {
    for (const [staffId, staffEvent] of [
      [row.staff_id, "unassigned"],
      [next.staffId, "assigned"],
    ] as const) {
      if (staffId) {
        await tell(() =>
          notifyStaffWhatsApp(token, {
            bookingId: id,
            staffId,
            event: staffEvent,
          }),
        );
      }
    }
  } else if (moved && next.staffId) {
    const staffId = next.staffId;
    await tell(() =>
      notifyStaffWhatsApp(token, {
        bookingId: id,
        staffId,
        event: "rescheduled",
      }),
    );
  }
  await tell(() => syncBookingToCalendars(token, id, "updated"));
  await tell(() => pushBookingToCalendarsAction(token, id));
  return { ok: true };
}
