import { z } from "zod";
import { getPathname } from "../../../../i18n/navigation";
import { isAwaitingBankPayment } from "@/lib/bookings/awaiting-payment";
import { serviceNameIn } from "@/lib/services/service-name";
import { siteUrl } from "@/lib/site-url";
import { sameTreatment } from "@/lib/treatments/match";
import { isBookableService } from "@/lib/treatments/read-prices";
import { TREATMENTS_OF, isTreatmentFamily } from "@/lib/treatments/visibility";
import type { AgentLocale, AgentTool, ToolOutput, ToolParse } from "./types";
import { announcedMinutes } from "@/lib/session-types/announced";

/**
 * The agent's five tools, and ONLY these. They are READ-ONLY by construction:
 * the dependencies they are built on (`AgentToolDeps`) contain no write at all,
 * so a tool cannot write whatever it is asked, and the test that reads this
 * file's source fails if one is ever added. `handoff_to_team`, in rehearsal,
 * records "would hand off" in its output and does nothing else.
 *
 * WHO is asking comes from the SESSION (`AgentSession`: the contact linked to
 * the conversation's number, decided by the server), never from the model: no
 * tool has a contact, e-mail or phone parameter, and `my_bookings` ignores
 * every argument it is sent. What a client writes in the chat (a name, an
 * address of somebody else) cannot change whose bookings are read.
 *
 * Nothing here quotes a figure it did not read: prices and session types come
 * from `service_tiers` (the centre's price, else the web one, as the booking
 * form and the site's cards do), and only session types ON SALE are offered.
 *
 * SERVER ONLY, but the database is reached through `defaultToolDeps()`, which
 * loads its modules when it is first called: a test that hands its own
 * dependencies never loads the database client or Google.
 */

// ---------------------------------------------------------------------------
// What the tools read
// ---------------------------------------------------------------------------

/** One session type on sale, with the id the booking and the calendar know it by. */
export type SessionType = {
  id: string;
  /** The service (`manual-therapies`...). */
  serviceId: string;
  /** The treatment's name, as the centre wrote it. */
  label: string;
  /** The RESERVED length: what the free hours are asked with. */
  durationMinutes: number | null;
  /** The advertised one, only when it differs: what the client is told. */
  announcedMinutes?: number;
  /** The centre's price, else the web one. */
  priceEur: number;
};

/** The columns of a booking the tools read, as the database answers. */
export type BookingRow = {
  date: string | null;
  time: string | null;
  status: string | null;
  payment_status: string | null;
  payment_mode: string | null;
  service_title: string | null;
  service_tiers: { label: string | null } | null;
};

export type Availability = Record<string, string[]>;

/**
 * Everything the tools may ask of the world: reads, and nothing else. `null`
 * means the read failed (the tool then says it could not look, never that
 * there is nothing).
 */
export type AgentToolDeps = {
  /** Every session type on sale. */
  listSessionTypes(): Promise<SessionType[] | null>;
  availability(args: {
    tierId: string;
    from: string;
    to: string;
    durationMinutes: number;
  }): Promise<Availability | null>;
  /** The bookings of one contact from a day on, drafts excluded. */
  readBookings(args: {
    contactId: string;
    sinceDay: string;
  }): Promise<BookingRow[] | null>;
  /** The public origin of the site: fixed, never taken from the model. */
  siteUrl(): string;
};

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The service the agent never books: IV goes through a medical assessment. */
export const IV_SERVICE_ID = "intravenous-therapy";

/** The longest range of days one availability call answers. */
export const MAX_AVAILABILITY_DAYS = 14;
/** How far ahead a day may be asked about. */
export const MAX_DAYS_AHEAD = 180;
const MAX_DAYS_IN_ANSWER = 7;
const MAX_TIMES_PER_DAY = 6;
const PAST_BOOKINGS_DAYS = 30;
const MAX_UPCOMING = 8;
const MAX_PAST = 4;
const MAX_RESULT_CHARS = 8000;

/** The day in the Canaries as `YYYY-MM-DD`: the centre's clock, never the server's. */
export function canaryDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Atlantic/Canary",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The time in the Canaries as `HH:MM` (24 hours): the centre's clock. */
export function canaryTime(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Atlantic/Canary",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

function isRealDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day)
  );
}

export function addDays(day: string, days: number): string {
  const moved = new Date(`${day}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

const positive = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};

/**
 * The rows of `service_tiers` as the session types on sale, with their ids.
 * The same rules as the site's own prices (`toTierPrices`): a row is on sale
 * only when it says `active: true`, it needs a name and a price, and the price
 * is the centre's, falling back to the web one. The rows come from the
 * database and are checked, not trusted.
 */
export function toSessionTypes(rows: unknown): SessionType[] {
  if (!Array.isArray(rows)) return [];
  const types: SessionType[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (r.active !== true) continue;
    if (typeof r.id !== "string" || !UUID.test(r.id)) continue;
    if (!isBookableService(r.service_id)) continue;
    if (typeof r.label !== "string" || r.label.trim() === "") continue;
    const priceEur = positive(r.price_center_eur) ?? positive(r.price_eur);
    if (priceEur === null) continue;
    const minutes = positive(r.duration_minutes);
    const shown = announcedMinutes(r);
    types.push({
      id: r.id,
      serviceId: r.service_id,
      label: r.label,
      durationMinutes:
        minutes !== null && Number.isInteger(minutes) ? minutes : null,
      ...(shown !== null && shown !== minutes
        ? { announcedMinutes: shown }
        : {}),
      priceEur,
    });
  }
  return types;
}

/**
 * The bookings a client may be told about: not a draft (nobody made it), not
 * one still waiting at the bank (the dashboard's calendar does not draw it
 * either: until the money arrives it is not an appointment), with a real day.
 * Upcoming first, soonest first, then the last few weeks, most recent first.
 * Only the treatment, the day, the time and the status: no notes, no names, no
 * address, no payment, nothing a third party typed.
 */
export function shapeBookings(
  rows: readonly BookingRow[],
  locale: AgentLocale,
  today: string,
): {
  upcoming: {
    service: string;
    date: string;
    time: string | null;
    status: string;
  }[];
  recent_past: {
    service: string;
    date: string;
    time: string | null;
    status: string;
  }[];
} {
  const shown = rows
    .filter(
      (row) =>
        row.status !== "draft" &&
        !isAwaitingBankPayment(row) &&
        typeof row.date === "string" &&
        isRealDay(row.date.slice(0, 10)) &&
        typeof row.status === "string",
    )
    .map((row) => ({
      service:
        row.service_tiers?.label?.trim() ||
        serviceNameIn(locale, { title: row.service_title }),
      date: row.date!.slice(0, 10),
      time:
        row.time && /^\d{1,2}:\d{2}/.test(row.time)
          ? row.time.slice(0, 5)
          : null,
      status: row.status!,
    }));
  const byMoment = (a: { date: string; time: string | null }, b: typeof a) =>
    `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`);
  return {
    upcoming: shown
      .filter((b) => b.date >= today)
      .sort(byMoment)
      .slice(0, MAX_UPCOMING),
    recent_past: shown
      .filter((b) => b.date < today)
      .sort((a, b) => byMoment(b, a))
      .slice(0, MAX_PAST),
  };
}

/** A result as the text the model reads, bounded. */
function result(body: unknown, isError = false): ToolOutput {
  let content = JSON.stringify(body);
  if (content.length > MAX_RESULT_CHARS) {
    content = JSON.stringify({
      error: "result_too_long",
      note: "The answer was too long to show. Ask a person.",
    });
    return { content, isError: true };
  }
  return { content, isError };
}

const fail = (error: string, note?: string): ToolOutput =>
  result(note ? { error, note } : { error }, true);

const parseWith =
  (schema: z.ZodType) =>
  (input: unknown): ToolParse => {
    const parsed = schema.safeParse(input);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, error: "The arguments do not match the tool's schema." };
  };

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

/** A tool's schema: strict, every property required, nothing else allowed. */
function strictSchema(
  properties: Record<string, Record<string, unknown>>,
): Record<string, unknown> {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const dayArg = z.string().refine(isRealDay, "A day as YYYY-MM-DD.");

const availabilityArgs = z.strictObject({
  session_type_id: z.string().regex(UUID),
  from_date: dayArg,
  to_date: dayArg,
});

const bookingLinkArgs = z.strictObject({
  session_type_id: z.string().regex(UUID),
});

const handoffArgs = z.strictObject({
  reason: z
    .string()
    .transform((reason) => reason.trim())
    .pipe(z.string().min(1).max(300)),
});

/** The tools, in a fixed order: the list is part of the cached prefix. */
export function createAgentTools(deps: AgentToolDeps): AgentTool[] {
  const listServices: AgentTool = {
    name: "list_services",
    description:
      "List the treatments the centre sells today, grouped by service, with the session_type_id of each one, its duration in minutes and its price in euros. The only source of treatments and prices: never quote one from memory. IV therapy appears without prices because it needs a medical assessment.",
    inputSchema: strictSchema({}),
    parse: () => ({ ok: true, value: {} }),
    async run(_value, session) {
      const types = await deps.listSessionTypes();
      if (!types) {
        return fail(
          "could_not_read",
          "Could not read the treatments right now.",
        );
      }
      const services = new Map<string, SessionType[]>();
      for (const type of types) {
        if (type.serviceId === IV_SERVICE_ID) continue;
        services.set(type.serviceId, [
          ...(services.get(type.serviceId) ?? []),
          type,
        ]);
      }
      const bookable = [...services.entries()].map(([id, group]) => ({
        service: serviceNameIn(session.locale, { id }),
        session_types: group.map((type) => ({
          session_type_id: type.id,
          name: type.label,
          duration_minutes: type.announcedMinutes ?? type.durationMinutes,
          price_eur: type.priceEur,
        })),
      }));
      const iv = types.some((type) => type.serviceId === IV_SERVICE_ID)
        ? [
            {
              service: serviceNameIn(session.locale, { id: IV_SERVICE_ID }),
              requires_medical_assessment: true,
              note: "IV therapy is always preceded by a medical assessment: it is arranged by a person from the team. Hand the conversation over.",
            },
          ]
        : [];
      return result({ services: [...bookable, ...iv] });
    },
  };

  const getAvailability: AgentTool = {
    name: "get_availability",
    description:
      "The free start times for one session type between two days (YYYY-MM-DD, at most 14 days apart, from today on, in the centre's time). Returns the first free times of the first days that have any. Take the session_type_id from list_services.",
    inputSchema: strictSchema({
      session_type_id: {
        type: "string",
        description: "The session_type_id returned by list_services.",
      },
      from_date: { type: "string", description: "First day, YYYY-MM-DD." },
      to_date: {
        type: "string",
        description: "Last day, YYYY-MM-DD, at most 14 days after from_date.",
      },
    }),
    parse: parseWith(availabilityArgs),
    async run(value, session) {
      const args = value as z.infer<typeof availabilityArgs>;
      const types = await deps.listSessionTypes();
      if (!types)
        return fail("could_not_read", "Could not read the treatments.");
      const type = types.find(
        (t) =>
          t.id === args.session_type_id.toLowerCase() &&
          t.serviceId !== IV_SERVICE_ID,
      );
      if (!type) {
        return fail(
          "unknown_session_type",
          "Use a session_type_id returned by list_services.",
        );
      }
      if (type.durationMinutes === null) {
        return fail(
          "no_duration",
          "This treatment has no length set. Ask a person.",
        );
      }

      const today = canaryDay(session.now());
      const from = args.from_date < today ? today : args.from_date;
      if (args.to_date < from) {
        return fail(
          "past_dates",
          `Today is ${today}. Ask about today or later.`,
        );
      }
      if (from > addDays(today, MAX_DAYS_AHEAD)) {
        return fail("too_far_ahead", "Too far ahead to check. Ask a person.");
      }
      const lastAllowed = addDays(from, MAX_AVAILABILITY_DAYS - 1);
      const to = args.to_date > lastAllowed ? lastAllowed : args.to_date;

      const free = await deps.availability({
        tierId: type.id,
        from,
        to,
        durationMinutes: type.durationMinutes,
      });
      if (!free) {
        return fail(
          "could_not_read",
          "Could not check the calendar right now.",
        );
      }
      // An hour of today that has already begun is not on offer. The calendar
      // judges "today" and "now" with the clock of the server, which is not
      // the Canaries' in summer (an hour behind), so the same rule it applies
      // (strictly later than now) is applied here, on the centre's clock.
      const now = canaryTime(session.now());
      const offered = (day: string): string[] =>
        (free[day] ?? []).filter((time) => day !== today || time > now);
      const days = Object.keys(free)
        .filter((day) => day >= from && day <= to && offered(day).length > 0)
        .sort();
      return result({
        treatment: type.label,
        duration_minutes: type.announcedMinutes ?? type.durationMinutes,
        range: { from_date: from, to_date: to },
        days: days.slice(0, MAX_DAYS_IN_ANSWER).map((day) => ({
          date: day,
          free_times: [...offered(day)].sort().slice(0, MAX_TIMES_PER_DAY),
          free_count: offered(day).length,
        })),
        more_days_with_free_times: Math.max(
          0,
          days.length - MAX_DAYS_IN_ANSWER,
        ),
        ...(days.length === 0 ? { note: "No free times in this range." } : {}),
      });
    },
  };

  const myBookings: AgentTool = {
    name: "my_bookings",
    description:
      "The upcoming bookings, and the last few weeks', of the client who is writing, found by the phone number of this conversation. It takes no arguments: it cannot look anybody else up.",
    inputSchema: strictSchema({}),
    // Whatever the model sends is ignored: it cannot choose whose bookings.
    parse: () => ({ ok: true, value: {} }),
    async run(_value, session) {
      if (!session.contactId) {
        return result({
          linked_to_a_client: false,
          upcoming: [],
          recent_past: [],
          note: "No client record is linked to this number.",
        });
      }
      const today = canaryDay(session.now());
      const rows = await deps.readBookings({
        contactId: session.contactId,
        sinceDay: addDays(today, -PAST_BOOKINGS_DAYS),
      });
      if (!rows)
        return fail("could_not_read", "Could not read her bookings right now.");
      return result({
        linked_to_a_client: true,
        ...shapeBookings(rows, session.locale, today),
      });
    },
  };

  const bookingLink: AgentTool = {
    name: "booking_link",
    description:
      "The link where the client books and pays online for one session type, in her language. Take the session_type_id from list_services. IV therapy has no link: it needs a medical assessment.",
    inputSchema: strictSchema({
      session_type_id: {
        type: "string",
        description: "The session_type_id returned by list_services.",
      },
    }),
    parse: parseWith(bookingLinkArgs),
    async run(value, session) {
      const args = value as z.infer<typeof bookingLinkArgs>;
      const types = await deps.listSessionTypes();
      if (!types)
        return fail("could_not_read", "Could not read the treatments.");
      const type = types.find(
        (t) => t.id === args.session_type_id.toLowerCase(),
      );
      if (!type) {
        return fail(
          "unknown_session_type",
          "Use a session_type_id returned by list_services.",
        );
      }
      if (type.serviceId === IV_SERVICE_ID) {
        return fail(
          "medical_assessment_required",
          "IV therapy is arranged by a person after a medical assessment. Hand the conversation over.",
        );
      }
      const treatment = isTreatmentFamily(type.serviceId)
        ? TREATMENTS_OF[type.serviceId].find((t) =>
            sameTreatment(type.label, t.title),
          )
        : undefined;
      const path = getPathname({
        locale: session.locale,
        href: {
          pathname: "/booking",
          query: {
            service: type.serviceId,
            ...(treatment ? { treatment: treatment.id } : {}),
          },
        },
      });
      return result({
        treatment: type.label,
        url: `${deps.siteUrl().replace(/\/+$/, "")}${path}`,
        note: "She picks the length, the day and the hour there and pays online.",
      });
    },
  };

  const handoff: AgentTool = {
    name: "handoff_to_team",
    description:
      "Hand the conversation over to a person from the team. Give the reason in one short sentence, written for the team. Afterwards tell the client in one sentence that a person will write to her.",
    inputSchema: strictSchema({
      reason: {
        type: "string",
        description:
          "Why a person must take over, in one short sentence, for the team.",
      },
    }),
    parse: parseWith(handoffArgs),
    async run(value) {
      const { reason } = value as z.infer<typeof handoffArgs>;
      return {
        // What the model reads is what production will say too.
        content: JSON.stringify({ ok: true, status: "handed_over" }),
        isError: false,
        handoff: { reason },
      };
    },
  };

  return [listServices, getAvailability, myBookings, bookingLink, handoff];
}

/** The names of the tools, in the order they are declared. */
export const AGENT_TOOL_NAMES = [
  "list_services",
  "get_availability",
  "my_bookings",
  "booking_link",
  "handoff_to_team",
] as const;

// ---------------------------------------------------------------------------
// The real dependencies
// ---------------------------------------------------------------------------

const SESSION_TYPE_COLUMNS =
  "id, service_id, label, duration_minutes, announced_minutes, price_eur, price_center_eur, active";

/**
 * The tools' reads against the real database. Every module is loaded the first
 * time it is needed, so building the tools touches nothing, and every read
 * answers `null` rather than throwing.
 */
export function defaultToolDeps(): AgentToolDeps {
  return {
    async listSessionTypes() {
      try {
        // The anonymous client: these rows are what the booking form already
        // reads for anyone.
        const { insforgePublic } = await import("@/lib/insforge-public");
        const { data, error } = await insforgePublic.database
          .from("service_tiers")
          .select(SESSION_TYPE_COLUMNS)
          .eq("active", true)
          .order("service_id")
          .order("sort_order");
        return error ? null : toSessionTypes(data);
      } catch {
        return null;
      }
    },
    async availability({ tierId, from, to, durationMinutes }) {
      try {
        const { fetchAvailability } = await import("@/actions/availability");
        return await fetchAvailability({
          tierId,
          from,
          to,
          durationMinutes,
        });
      } catch {
        return null;
      }
    },
    async readBookings({ contactId, sinceDay }) {
      try {
        const { getAdminClient } = await import("@/lib/insforge-admin");
        const { data, error } = await getAdminClient()
          .database.from("bookings")
          .select(
            "date, time, status, payment_status, payment_mode, service_title, service_tiers(label)",
          )
          .eq("contact_id", contactId)
          .neq("status", "draft")
          .gte("date", sinceDay)
          .order("date", { ascending: true })
          .limit(60);
        return error ? null : ((data ?? []) as unknown as BookingRow[]);
      } catch {
        return null;
      }
    },
    siteUrl: () => siteUrl,
  };
}
