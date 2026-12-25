import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { bookingCancelledEmail } from "@/emails/templates/booking-cancelled";
import { bookingConfirmedEmail } from "@/emails/templates/booking-confirmed";
import { bookingRescheduledEmail } from "@/emails/templates/booking-rescheduled";
import { formatLongDate } from "@/lib/format-date";
import { fakeDb, type Row } from "@/lib/whatsapp/fake-contacts-db";
import type { notifyBooking as NotifyBooking } from "@/actions/booking-notifications";
import type {
  BookingNotificationEvent,
  readBookingNotification as ReadNotification,
  notifyBookingCore as NotifyCore,
} from "./notify";

/**
 * The real `notifyBookingCore`, with its edges replaced: the database, the
 * mailer, the booking history, the consent lookup and the session check. What
 * it proves is the promise that matters on a booking somebody has already
 * paid for: with no edited message — or with one that cannot be read — the
 * client receives exactly the email the legacy template builds, same subject,
 * same HTML. And the Server Action in front of it: every event is the team's,
 * and the retired request-received event is no event at all.
 *
 * The modules are put back afterwards: `mock.module` is process-wide, and
 * other test files import the real ones.
 */

type Sent = { to: string; subject: string; html: string };
type Recorded = {
  summary?: string;
  status?: string;
  channel?: string;
  bookingId?: string;
  event?: string;
  error?: string | null;
  recipient?: string | null;
};

const CONSENT = "https://example.test/consent?token=c1";
const TOKEN = "tok-123";
/** The access token of a member of the team; any other is no session. */
const STAFF_TOKEN = "staff-token";
const STAFF_ID = "33333333-3333-4333-8333-333333333333";

let sent: Sent[] = [];
let recorded: Recorded[] = [];
// The provider refuses every send.
let failSend = false;
/** The booking's row: who the email goes to, and whose booking it is. */
let bookingRow: Record<string, unknown> = {};
// What the fake `message_templates` answers with.
let templates: () => { data: unknown; error: unknown } = () => ({
  data: null,
  error: null,
});

function chain(result: () => unknown): unknown {
  const handler: ProxyHandler<() => void> = {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
          try {
            return Promise.resolve(result()).then(ok, bad);
          } catch (err) {
            return Promise.reject(err).then(ok, bad);
          }
        };
      }
      return () => proxy;
    },
    apply: () => proxy,
  };
  const proxy: unknown = new Proxy(() => {}, handler);
  return proxy;
}

/** The contacts on file, for the tests of the confirmation's contact. */
let contactRows: Row[] | null = null;
/** The functions of the database the code called. */
let rpcCalls: { name: string; args: unknown }[] = [];
/** The tables the code asked for, when a test is counting them. */
let tablesAsked: string[] | null = null;

const fakeAdmin = {
  getAdminClient: () => ({
    database: {
      rpc: async (name: string, args: unknown) => {
        rpcCalls.push({ name, args });
        return { data: null, error: null };
      },
      from: (table: string) => {
        tablesAsked?.push(table);
        if (table === "contacts" && contactRows) {
          const contacts = fakeDb(contactRows).db as {
            from: (t: string) => unknown;
          };
          return contacts.from(table);
        }
        return chain(() => {
          if (table === "message_templates") return templates();
          if (table === "bookings") return { data: bookingRow, error: null };
          return { data: null, error: null };
        });
      },
    },
  }),
};

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  consent: { ...(await import("@/lib/consent/server")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};

let notifyBookingCore: typeof NotifyCore;
let readBookingNotification: typeof ReadNotification;
// The Server Action, over the same fakes: what the dashboard really calls.
let notifyBooking: typeof NotifyBooking;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test";
  mock.module("@/lib/insforge-admin", () => fakeAdmin);
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmail: async (m: Sent) => {
      if (failSend) return { error: { message: "refused" }, id: null };
      sent.push(m);
      return { error: null, id: "re_1" };
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: Recorded) => {
      recorded.push(e);
    },
    actorFromToken: async (token: unknown) =>
      token === STAFF_TOKEN
        ? { actorId: STAFF_ID, actorRole: "staff" }
        : { actorId: null, actorRole: "system" },
  }));
  mock.module("@/lib/consent/server", () => ({
    ...real.consent,
    pendingConsentUrl: async () => CONSENT,
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown) => {
      if (token !== STAFF_TOKEN) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      return {
        userId: STAFF_ID,
        email: null,
        verifiedEmail: null,
        role: "staff",
      };
    },
  }));
  ({ notifyBookingCore, readBookingNotification } = await import("./notify"));
  ({ notifyBooking } = await import("@/actions/booking-notifications"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/lib/consent/server", () => real.consent);
  mock.module("@/lib/auth-guard", () => real.guard);
});

beforeEach(() => {
  sent = [];
  recorded = [];
  failSend = false;
  templates = () => ({ data: null, error: null });
  bookingRow = {
    id: "3b7c1f6e-0d9a-4b52-8c1e-5a2f9d4e7b10",
    email: "ana@example.test",
    service_id: "svc-1",
    cancel_token: TOKEN,
    partner_id: null,
  };
});

const EVENTS: BookingNotificationEvent[] = [
  "confirmed",
  "rescheduled",
  "cancelled",
];

const SUBJECTS = {
  es: {
    confirmed: "Tu reserva ha sido confirmada — Drenaje linfático",
    cancelled: "Reserva cancelada — Drenaje linfático",
    rescheduled: "Sesión reprogramada — Drenaje linfático",
  },
  en: {
    confirmed: "Booking confirmed — Drenaje linfático",
    cancelled: "Booking cancelled — Drenaje linfático",
    rescheduled: "Booking rescheduled — Drenaje linfático",
  },
} as const;

const payload = (event: BookingNotificationEvent, locale: "en" | "es") => ({
  bookingId: "b-1",
  event,
  clientName: "Ana García",
  clientEmail: "ignored@example.test",
  service: "Drenaje linfático",
  sessionType: "Sesión individual",
  date: "2026-08-20",
  time: "10:30",
  duration: "60 min",
  locale,
});

/** The email the legacy template builds for this payload, written out by hand. */
function legacyHtml(event: BookingNotificationEvent, locale: "en" | "es") {
  const cancelUrl =
    locale === "es"
      ? `https://app.example.test/es/reserva/cancelar?token=${TOKEN}`
      : `https://app.example.test/booking/cancel?token=${TOKEN}`;
  const common = {
    name: "Ana García",
    service: "Drenaje linfático",
    sessionType: "Sesión individual",
    date: formatLongDate("2026-08-20", locale),
    time: "10:30",
    duration: "60 min",
    locale,
  };
  switch (event) {
    case "confirmed":
      return bookingConfirmedEmail({
        ...common,
        dateIso: "2026-08-20",
        cancelUrl,
        consentUrl: CONSENT,
      });
    case "rescheduled":
      return bookingRescheduledEmail({
        ...common,
        dateIso: "2026-08-20",
        cancelUrl,
      });
    case "cancelled":
      return bookingCancelledEmail(common);
  }
}

const actor = { actorId: null, actorRole: "system" } as const;

/** The email to the client: the first one, before any email to staff. */
const clientEmail = () => sent[0]!;

describe("the client email with nothing edited is the legacy email, byte for byte", () => {
  for (const locale of ["es", "en"] as const) {
    for (const event of EVENTS) {
      test(`${event}/${locale}: no saved row`, async () => {
        await notifyBookingCore(payload(event, locale), actor);
        expect(sent).toHaveLength(1);
        expect(clientEmail().to).toBe("ana@example.test");
        expect(clientEmail().subject).toBe(SUBJECTS[locale][event]);
        expect(clientEmail().html).toBe(legacyHtml(event, locale));
        expect(recorded[0]?.summary).toBe(SUBJECTS[locale][event]);
      });

      test(`${event}/${locale}: the database cannot be read`, async () => {
        const quiet = spyOn(console, "error").mockImplementation(() => {});
        templates = () => {
          throw new Error("db down");
        };
        await notifyBookingCore(payload(event, locale), actor);
        quiet.mockRestore();
        expect(sent).toHaveLength(1);
        expect(clientEmail().subject).toBe(SUBJECTS[locale][event]);
        expect(clientEmail().html).toBe(legacyHtml(event, locale));
      });

      test(`${event}/${locale}: the lookup answers with an error`, async () => {
        const quiet = spyOn(console, "error").mockImplementation(() => {});
        templates = () => ({ data: null, error: { message: "nope" } });
        await notifyBookingCore(payload(event, locale), actor);
        quiet.mockRestore();
        expect(clientEmail().subject).toBe(SUBJECTS[locale][event]);
        expect(clientEmail().html).toBe(legacyHtml(event, locale));
      });
    }
  }
});

describe("the service, stored in English, is named in the client's language", () => {
  const stored = (event: BookingNotificationEvent, locale: "en" | "es") => ({
    ...payload(event, locale),
    // What the dashboard sends: the booking's stored title.
    service: "Manual Therapies",
  });

  for (const event of EVENTS) {
    test(`${event}: a Spanish email says "Terapias manuales"`, async () => {
      bookingRow = { ...bookingRow, service_id: "manual-therapies" };
      await notifyBookingCore(stored(event, "es"), actor);
      expect(clientEmail().subject).toContain("Terapias manuales");
      expect(clientEmail().html).toContain("Terapias manuales");
      expect(clientEmail().subject).not.toContain("Manual Therapies");
      expect(clientEmail().html).not.toContain("Manual Therapies");
    });
  }

  test("an English email keeps the English name", async () => {
    bookingRow = { ...bookingRow, service_id: "manual-therapies" };
    await notifyBookingCore(stored("confirmed", "en"), actor);
    expect(clientEmail().subject).toBe("Booking confirmed — Manual Therapies");
  });

  test("with no id on the row, the stored title is enough", async () => {
    bookingRow = { ...bookingRow, service_id: null };
    await notifyBookingCore(
      { ...stored("cancelled", "es"), service: "Therapeutic Facials" },
      actor,
    );
    expect(clientEmail().subject).toBe(
      "Reserva cancelada — Faciales terapéuticos",
    );
  });
});

describe("an edited message is what the client receives", () => {
  const edited = {
    subject: "Asunto del centro para {{first_name}}",
    preheader: null,
    title: "Título {{first_name}}",
    doc: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Texto del centro sobre {{service}}." },
          ],
        },
      ],
    },
    enabled: true,
  };

  for (const event of EVENTS) {
    test(`${event}: the custom subject and body go out and are recorded`, async () => {
      templates = () => ({ data: edited, error: null });
      await notifyBookingCore(payload(event, "es"), actor);
      expect(clientEmail().subject).toBe("Asunto del centro para Ana García");
      expect(clientEmail().html).toContain(
        "Texto del centro sobre Drenaje linfático.",
      );
      expect(clientEmail().html).toContain("Detalles de la sesión");
      expect(clientEmail().html).not.toBe(legacyHtml(event, "es"));
      // The history shows what the client saw in their inbox.
      expect(recorded[0]?.summary).toBe("Asunto del centro para Ana García");
    });
  }

  for (const event of EVENTS) {
    for (const withText of [true, false]) {
      test(`${event}: switched off ${withText ? "with a text of its own" : "with no text"}, no email goes to the client, nothing throws, and the history says why`, async () => {
        templates = () => ({
          data: withText
            ? { ...edited, enabled: false }
            : {
                subject: null,
                preheader: null,
                title: null,
                doc: null,
                enabled: false,
              },
          error: null,
        });
        await notifyBookingCore(payload(event, "es"), actor);
        expect(sent.filter((e) => e.to === "ana@example.test")).toHaveLength(0);
        const note = recorded.find((e) => e.status === "skipped");
        expect(note).toMatchObject({
          bookingId: "b-1",
          channel: "email",
          event,
          status: "skipped",
          error: "message_off",
          recipient: "ana@example.test",
        });
        expect(note?.summary).toContain("apagado");
      });
    }
  }

  test("on, or with no row, or with a database that cannot be read: it is sent", async () => {
    templates = () => ({ data: { ...edited, enabled: true }, error: null });
    await notifyBookingCore(payload("confirmed", "es"), actor);
    expect(clientEmail().subject).toBe("Asunto del centro para Ana García");
    sent = [];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    templates = () => {
      throw new Error("db down");
    };
    await notifyBookingCore(payload("confirmed", "es"), actor);
    quiet.mockRestore();
    expect(clientEmail().html).toBe(legacyHtml("confirmed", "es"));
  });
});

describe("the Server Action: the team's events only, checked before anything is sent", () => {
  const ID = "3b7c1f6e-0d9a-4b52-8c1e-5a2f9d4e7b10";

  /** What the dashboard sends when the team confirms (`create-booking.ts`). */
  const fromTheDashboard = (locale: "en" | "es" = "es") => ({
    bookingId: ID,
    event: "confirmed" as const,
    clientName: "Ana García",
    clientEmail: "ana@example.test",
    clientPhone: null,
    service: "Drenaje linfático",
    serviceId: "lymphatic-drainage",
    sessionType: "Sesión individual",
    date: "2026-08-20",
    time: "10:30",
    duration: "60 min",
    locale,
  });

  const legacyConfirmed = (locale: "en" | "es") =>
    bookingConfirmedEmail({
      name: "Ana García",
      service: "Drenaje linfático",
      sessionType: "Sesión individual",
      date: formatLongDate("2026-08-20", locale),
      time: "10:30",
      duration: "60 min",
      dateIso: "2026-08-20",
      cancelUrl:
        locale === "es"
          ? `https://app.example.test/es/reserva/cancelar?token=${TOKEN}`
          : `https://app.example.test/booking/cancel?token=${TOKEN}`,
      consentUrl: CONSENT,
      locale,
    });

  for (const locale of ["es", "en"] as const) {
    test(`${locale}: what the dashboard sends goes out as the legacy email, byte for byte`, async () => {
      expect(
        await notifyBooking(STAFF_TOKEN, fromTheDashboard(locale)),
      ).toEqual({ ok: true });
      expect(clientEmail().to).toBe("ana@example.test");
      expect(clientEmail().subject).toBe(SUBJECTS[locale].confirmed);
      expect(clientEmail().html).toBe(legacyConfirmed(locale));
      // The history names the member of the team who did it.
      expect(recorded[0]).toMatchObject({
        actorId: STAFF_ID,
        actorRole: "staff",
      });
    });
  }

  test("with no session, every event is turned away, and nothing is sent", async () => {
    for (const event of EVENTS) {
      const out = await notifyBooking(null, { ...fromTheDashboard(), event });
      expect(out).toEqual({ ok: false, error: "unauthorized" });
    }
    const out = await notifyBooking("not-a-session", fromTheDashboard());
    expect(out).toEqual({ ok: false, error: "unauthorized" });
    expect(sent).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test("the retired 'received' is no event: refused with or without a session, before anything is read or sent", async () => {
    for (const token of [null, STAFF_TOKEN]) {
      const logged = spyOn(console, "error").mockImplementation(() => {});
      const tables: string[] = [];
      tablesAsked = tables;
      let out: Awaited<ReturnType<typeof notifyBooking>> | undefined;
      try {
        out = await notifyBooking(token, {
          ...fromTheDashboard(),
          event: "received",
        } as never);
      } finally {
        tablesAsked = null;
        logged.mockRestore();
      }
      expect(out).toEqual({ ok: false, error: "invalidInput" });
      expect(tables).toEqual([]);
    }
    expect(sent).toEqual([]);
    expect(recorded).toEqual([]);
  });

  // What cannot be repaired. Each is logged, with the path and the code of
  // what was wrong and nothing a client typed.
  const INVALID: [string, Record<string, unknown>, string][] = [
    ["a booking id that is not an id", { bookingId: "1 or 1=1" }, "bookingId"],
    ["no booking id", { bookingId: "" }, "bookingId"],
    ["an event nobody sends", { event: "paid" }, "event"],
    ["the retired request-received event", { event: "received" }, "event"],
    ["a service that is not text", { service: { title: "x" } }, "service"],
    ["a name that is not text", { clientName: ["Ana"] }, "clientName"],
    ["a session type that is not text", { sessionType: 7 }, "sessionType"],
    ["a time that is not text", { time: 1030 }, "time"],
    ["a duration that is not text", { duration: 60 }, "duration"],
    ["a date too long", { date: "2026-08-20".repeat(10) }, "date"],
    ["a date that is not text", { date: 20260820 }, "date"],
  ];
  for (const [label, over, path] of INVALID) {
    test(`${label}: refused, nothing sent, nothing thrown, and it is logged`, async () => {
      const logged = spyOn(console, "error").mockImplementation(() => {});
      const out = await notifyBooking(STAFF_TOKEN, {
        ...fromTheDashboard(),
        ...over,
      } as never);
      const lines = logged.mock.calls.map((call) => JSON.stringify(call));
      logged.mockRestore();
      expect(out).toEqual({ ok: false, error: "invalidInput" });
      expect(sent).toEqual([]);
      expect(recorded).toEqual([]);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(`${path}: `);
      // Where and what kind, never whose: no name, address, phone or id.
      for (const personal of [
        "Ana",
        "ana@example.test",
        "Drenaje",
        ID,
        "1 or 1=1",
        "2026-08-20",
      ]) {
        expect(lines[0]).not.toContain(personal);
      }
    });
  }

  test("something that is not a payload at all is refused the same way", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    for (const junk of [null, undefined, "received", 7, []]) {
      expect(await notifyBooking(STAFF_TOKEN, junk as never)).toEqual({
        ok: false,
        error: "invalidInput",
      });
    }
    expect(logged).toHaveBeenCalledTimes(5);
    logged.mockRestore();
    expect(sent).toEqual([]);
  });

  // What can be repaired: a refusal is an email that does not go out, and
  // nobody is told.
  const REPAIRED: [string, Record<string, unknown>][] = [
    ["a phone far too long", { clientPhone: "6".repeat(500) }],
    ["a phone that is not text", { clientPhone: 600000000 }],
    ["a service id far too long", { serviceId: "s".repeat(500) }],
    ["a service id that is not text", { serviceId: 7 }],
    ["an address that is not text", { clientEmail: null }],
    ["an address far too long", { clientEmail: "a".repeat(999) }],
    // An old page may still send the amount the retired email printed.
    ["an amount sent along", { amountDueEur: 45 }],
  ];
  for (const [label, over] of REPAIRED) {
    test(`${label}: repaired, and the email goes out as it always has`, async () => {
      const logged = spyOn(console, "error").mockImplementation(() => {});
      const out = await notifyBooking(STAFF_TOKEN, {
        ...fromTheDashboard(),
        ...over,
      } as never);
      expect(logged).not.toHaveBeenCalled();
      logged.mockRestore();
      expect(out).toEqual({ ok: true });
      expect(clientEmail().subject).toBe(SUBJECTS.es.confirmed);
      expect(clientEmail().html).toBe(legacyConfirmed("es"));
    });
  }

  test("a time or a date that is null, or missing, is an empty one: the email still goes", async () => {
    for (const over of [
      { time: null },
      { time: undefined },
      { date: null },
      { time: null, date: null },
    ]) {
      sent = [];
      const out = await notifyBooking(STAFF_TOKEN, {
        ...fromTheDashboard(),
        ...over,
      } as never);
      expect(out).toEqual({ ok: true });
      expect(clientEmail().to).toBe("ana@example.test");
    }
  });

  test("a language nobody writes in is no language: the email goes out in the default one", async () => {
    for (const locale of ["fr", "", 7, null]) {
      sent = [];
      const out = await notifyBooking(STAFF_TOKEN, {
        ...fromTheDashboard(),
        locale,
      } as never);
      expect(out).toEqual({ ok: true });
      expect(clientEmail().subject).toBe(SUBJECTS.en.confirmed);
      expect(clientEmail().html).toBe(legacyConfirmed("en"));
    }
  });

  test("the address in the payload is never the recipient, so an odd one costs nobody her email", async () => {
    const out = await notifyBooking(STAFF_TOKEN, {
      ...fromTheDashboard(),
      clientEmail: "no es un correo",
    });
    expect(out).toEqual({ ok: true });
    expect(clientEmail().to).toBe("ana@example.test");
    expect(clientEmail().html).toBe(legacyConfirmed("es"));
  });

  test("what the dashboard sends passes the check, untouched", () => {
    // New booking: `create-booking.ts`.
    const created = {
      bookingId: ID,
      event: "confirmed",
      clientName: "Ana García",
      clientEmail: "ana@example.test",
      clientPhone: "+34 600 000 000",
      service: "manual-therapy",
      serviceId: "manual-therapy",
      sessionType: null,
      date: "2026-08-20",
      time: "",
      duration: null,
      locale: "es",
    };
    // Edit: `save-booking.ts`, with no phone and no language, and a time the
    // database wrote.
    const edited = {
      bookingId: ID,
      event: "rescheduled",
      clientName: "Ana",
      clientEmail: "",
      service: "Drenaje linfático",
      serviceId: "lymphatic-drainage",
      sessionType: "Sesión individual",
      date: "",
      time: "10:30:00",
      duration: "60 min",
    };
    for (const input of [created, edited]) {
      expect(readBookingNotification(input)).toEqual(input as never);
    }
    // The team writes what it wants in a name: it is not cleaned.
    expect(
      readBookingNotification({
        ...created,
        clientName: "Ana <la de los  martes>",
      })?.clientName,
    ).toBe("Ana <la de los  martes>");
    // Too long is cut for the team as well, never refused.
    expect(
      readBookingNotification({ ...created, clientName: "a".repeat(500) })
        ?.clientName,
    ).toBe("a".repeat(200));
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(readBookingNotification({ ...created, service: 7 })).toBeNull();
    quiet.mockRestore();
  });
});

describe("what notifyBookingCore reports about the client's email", () => {
  const edited = {
    subject: "Asunto",
    preheader: null,
    title: null,
    doc: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Hola." }] },
      ],
    },
    enabled: true,
  };

  test("sent when the provider took it", async () => {
    expect(await notifyBookingCore(payload("confirmed", "es"), actor)).toBe(
      "sent",
    );
    expect(sent).toHaveLength(1);
  });

  test("skipped when the message is switched off, with or without a text", async () => {
    templates = () => ({ data: { ...edited, enabled: false }, error: null });
    expect(await notifyBookingCore(payload("confirmed", "es"), actor)).toBe(
      "skipped",
    );
    expect(sent.filter((e) => e.to === "ana@example.test")).toHaveLength(0);
  });

  test("failed when the provider refuses it, and the history says so", async () => {
    failSend = true;
    expect(await notifyBookingCore(payload("confirmed", "es"), actor)).toBe(
      "failed",
    );
    expect(recorded.some((e) => e.status === "failed")).toBe(true);
  });
});

describe("what notifyBooking tells the screen", () => {
  const ask = () =>
    notifyBooking(STAFF_TOKEN, {
      ...payload("cancelled", "es"),
      bookingId: "3b7c1f6e-0d9a-4b52-8c1e-5a2f9d4e7b10",
    });

  test("a refused email is said, without the provider's words", async () => {
    failSend = true;
    expect(await ask()).toEqual({ ok: false, error: "emailNotSent" });
  });

  test("a message switched off on purpose is not a failure", async () => {
    templates = () => ({
      data: {
        subject: "Asunto",
        preheader: null,
        title: null,
        doc: { type: "doc", content: [] },
        enabled: false,
      },
      error: null,
    });
    expect(await ask()).toEqual({ ok: true });
    expect(sent).toEqual([]);
  });
});

describe("the team's confirmation links the client's contact and never rewrites it", () => {
  /**
   * The booking's name and phone are whatever was typed in the form, maybe by
   * somebody else with this client's address. Written over her contact, her
   * notices would go to that person's phone. So the contact is only found (or
   * created when there is none) and a lead made a client.
   */
  function withContacts(contacts: Row[]) {
    contactRows = contacts;
    rpcCalls = [];
    return {
      promoted: rpcCalls,
      restore: () => {
        contactRows = null;
      },
    };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("a contact on file keeps its name and phone, and is made a client", async () => {
    const contacts: Row[] = [
      {
        id: "c-ana",
        email: "ana@example.test",
        first_name: "Ana María",
        last_name: "Pérez",
        phone: "+34611222333",
      },
    ];
    const { promoted, restore } = withContacts(contacts);
    try {
      await notifyBookingCore(
        {
          ...payload("confirmed", "es"),
          clientName: "Otra Persona",
          clientPhone: "+34 699 000 111",
        },
        actor,
      );
      await settle();
    } finally {
      restore();
    }
    expect(contacts[0]).toEqual({
      id: "c-ana",
      email: "ana@example.test",
      first_name: "Ana María",
      last_name: "Pérez",
      phone: "+34611222333",
    });
    expect(promoted).toEqual([
      { name: "promote_contact_to_client", args: { p_contact_id: "c-ana" } },
    ]);
  });

  test("an address with no contact gets one with the booking's details", async () => {
    const contacts: Row[] = [];
    const { promoted, restore } = withContacts(contacts);
    try {
      await notifyBookingCore(
        { ...payload("confirmed", "es"), clientPhone: "+34 600 000 000" },
        actor,
      );
      await settle();
    } finally {
      restore();
    }
    expect(contacts).toEqual([
      expect.objectContaining({
        email: "ana@example.test",
        first_name: "Ana",
        last_name: "García",
        phone: "+34 600 000 000",
      }),
    ]);
    expect(promoted).toEqual([
      { name: "promote_contact_to_client", args: { p_contact_id: "c1" } },
    ]);
  });
});

describe("a session reserved for 150 minutes and advertised as 120", () => {
  test("the client reads 120, the team's notice 150", async () => {
    bookingRow = {
      ...bookingRow,
      service_tiers: { duration_minutes: 150, announced_minutes: 120 },
    };
    await notifyBookingCore(
      { ...payload("confirmed", "en"), duration: "150 min" },
      actor,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(clientEmail().html).toContain("120 min");
    expect(clientEmail().html).not.toContain("150 min");
    // The add-to-calendar link ends two hours after the start.
    const [, from, to] = /dates=\d{8}T(\d{4})00%2F\d{8}T(\d{4})00/.exec(
      clientEmail().html,
    )!;
    const minutes = (hhmm: string) =>
      Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(2));
    expect(minutes(to!) - minutes(from!)).toBe(120);
  });
});
