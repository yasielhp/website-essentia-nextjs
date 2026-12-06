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
import { chainDb, has, type Step } from "@/lib/campaigns/fake-db";
import {
  bookingPaymentIncompleteEmail,
  bookingPaymentIncompleteSubject,
} from "@/emails/templates/booking-payment-incomplete";
import { formatLongDate } from "@/lib/format-date";
import { emailOffSummary } from "@/lib/messages/off-note";
import { verifyResumeToken } from "./resume-token";

/**
 * The «payment not completed» email, run for real with its edges replaced: the
 * database (an answer per table), the mailer and the history. What reaches the
 * mailer with nothing edited is the legacy template, byte for byte, in the
 * contact's language, with a link that resumes THIS booking.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const BOOKING = "0f8b6c1e-3d2a-4b5c-9e7f-1a2b3c4d5e6f";
const APP = "https://app.example.test";
const NOW = new Date("2026-12-06T12:00:00Z");

type Sent = { to: string; subject: string; html: string };
type Entry = Record<string, unknown>;

let sent: Sent[] = [];
let recorded: Entry[] = [];
let mailer: (
  m: Sent,
) => Promise<{ error: { message: string } | null; id?: string }>;
let booking: Record<string, unknown> | null;
let bookingError: unknown = null;
let history: unknown[] = [];
let historyError: unknown = null;
let contact: Record<string, unknown> | null;
let template: Record<string, unknown> | null = null;
let reads: { table: string; chain: Step[] }[] = [];

const respond = (table: string, chain: Step[]) => {
  reads.push({ table, chain: [...chain] });
  switch (table) {
    case "bookings":
      return { data: booking, error: bookingError };
    case "booking_events":
      return { data: history, error: historyError };
    case "contacts":
      return { data: contact, error: null };
    case "service_tiers":
      return { data: { label: "Sesión individual" }, error: null };
    case "message_templates":
      return { data: template, error: null };
    default:
      return { data: null, error: null };
  }
};

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
  record: { ...(await import("@/lib/booking-events/record")) },
};
const saved = {
  secret: process.env.BOOKING_CLAIM_SECRET,
  app: process.env.NEXT_PUBLIC_APP_URL,
};
let notifyPaymentIncomplete: typeof import("./payment-incomplete").notifyPaymentIncomplete;

beforeAll(async () => {
  process.env.BOOKING_CLAIM_SECRET = "test-resume-secret";
  process.env.NEXT_PUBLIC_APP_URL = APP;
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: chainDb(respond).db }),
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmail: async (m: Sent) => {
      sent.push(m);
      return mailer(m);
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: Entry) => {
      recorded.push(e);
    },
  }));
  ({ notifyPaymentIncomplete } = await import("./payment-incomplete"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  mock.module("@/lib/booking-events/record", () => real.record);
  if (saved.secret === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved.secret;
  if (saved.app === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = saved.app;
});

beforeEach(() => {
  sent = [];
  recorded = [];
  reads = [];
  mailer = async () => ({ error: null, id: "re_1" });
  booking = {
    status: "cancelled",
    email: "ana@example.test",
    first_name: "Ana",
    service_title: "Drenaje linfático",
    tier_id: "tier-1",
    date: "2099-08-20",
    time: "10:30:00",
    contact_id: "contact-1",
  };
  bookingError = null;
  history = [];
  historyError = null;
  contact = { preferred_language: "es" };
  template = null;
});

/** The resume link the email carries, and the booking its token names. */
function linkOf(html: string): { url: string; booking: string | null } {
  const url = /href="([^"]*resume=[^"]*)"/.exec(html)?.[1] ?? "";
  const token = new URL(url).searchParams.get("resume");
  return { url, booking: verifyResumeToken(token, NOW) };
}

describe("with nothing edited", () => {
  test("Spanish: the legacy email, byte for byte, to the booking's address, with a link that resumes THIS booking on the Spanish page", async () => {
    expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("sent");
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail!.to).toBe("ana@example.test");
    expect(mail!.subject).toBe(bookingPaymentIncompleteSubject("es"));
    const link = linkOf(mail!.html);
    expect(link.url.startsWith(`${APP}/es/reserva?resume=`)).toBe(true);
    expect(link.booking).toBe(BOOKING);
    expect(mail!.html).toBe(
      bookingPaymentIncompleteEmail({
        name: "Ana",
        service: "Drenaje linfático",
        date: formatLongDate("2099-08-20", "es"),
        time: "10:30",
        resumeUrl: link.url,
        locale: "es",
      }),
    );
    expect(mail!.html).toContain("Retomar mi reserva");
  });

  test("the history says it went, with the subject she saw and Resend's id", async () => {
    await notifyPaymentIncomplete(BOOKING, NOW);
    expect(recorded).toEqual([
      {
        bookingId: BOOKING,
        channel: "email",
        event: "payment_incomplete",
        recipient: "ana@example.test",
        actorRole: "system",
        summary: bookingPaymentIncompleteSubject("es"),
        status: "sent",
        providerId: "re_1",
      },
    ]);
  });

  test("English when her contact says so, on the English page", async () => {
    contact = { preferred_language: "en" };
    await notifyPaymentIncomplete(BOOKING, NOW);
    expect(sent[0]!.subject).toBe(bookingPaymentIncompleteSubject("en"));
    expect(linkOf(sent[0]!.html).url.startsWith(`${APP}/booking?resume=`)).toBe(
      true,
    );
    expect(sent[0]!.html).toContain("Resume my booking");
  });

  test("Spanish when the contact is not there or says nothing", async () => {
    for (const answer of [null, { preferred_language: null }]) {
      sent = [];
      contact = answer;
      await notifyPaymentIncomplete(BOOKING, NOW);
      expect(sent[0]!.subject).toBe(bookingPaymentIncompleteSubject("es"));
    }
  });

  test("the service, stored in English, is named in her language", async () => {
    booking = {
      ...booking,
      service_id: "manual-therapies",
      service_title: "Manual Therapies",
    };
    await notifyPaymentIncomplete(BOOKING, NOW);
    expect(sent[0]!.html).toContain("Terapias manuales");
    expect(sent[0]!.html).not.toContain("Manual Therapies");

    sent = [];
    contact = { preferred_language: "en" };
    await notifyPaymentIncomplete(BOOKING, NOW);
    expect(sent[0]!.html).toContain("Manual Therapies");
  });

  test("the link expires 72 hours after the email is built", async () => {
    await notifyPaymentIncomplete(BOOKING, NOW);
    const token = new URL(linkOf(sent[0]!.html).url).searchParams.get("resume");
    const at = (hours: number) =>
      new Date(NOW.getTime() + hours * 60 * 60 * 1000);
    expect(verifyResumeToken(token, at(71))).toBe(BOOKING);
    expect(verifyResumeToken(token, at(72))).toBeNull();
  });
});

describe("once per booking, and only for a booking that is released", () => {
  test("a booking whose history already has one is not written to again, and nothing is recorded", async () => {
    history = [{ id: "e-1" }];
    expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("none");
    expect(sent).toEqual([]);
    expect(recorded).toEqual([]);
    const ask = reads.find((r) => r.table === "booking_events")!;
    expect(has(ask.chain, "eq")).toBe(true);
    expect(JSON.stringify(ask.chain)).toContain("payment_incomplete");
  });

  test("a history that cannot be read sends nothing: a second email is worse than none", async () => {
    historyError = { message: "down" };
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("none");
    } finally {
      error.mockRestore();
    }
    expect(sent).toEqual([]);
  });

  test("a booking that is no longer cancelled (money revived it) or has no address gets nothing", async () => {
    for (const row of [
      { ...booking, status: "confirmed" },
      { ...booking, status: "pending" },
      { ...booking, email: null },
      { ...booking, email: "  " },
      null,
    ]) {
      booking = row;
      expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("none");
    }
    expect(sent).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test("a booking that cannot be read: nothing, and nothing thrown", async () => {
    bookingError = { message: "down" };
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("none");
    } finally {
      error.mockRestore();
    }
    expect(sent).toEqual([]);
  });
});

describe("the switch and the mailer", () => {
  test("switched off in Settings: nothing is sent, and the history says so as every sender writes it", async () => {
    template = {
      subject: null,
      preheader: null,
      title: null,
      doc: null,
      enabled: false,
    };
    expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("skipped");
    expect(sent).toEqual([]);
    expect(recorded).toEqual([
      {
        bookingId: BOOKING,
        channel: "email",
        event: "payment_incomplete",
        recipient: "ana@example.test",
        actorRole: "system",
        summary: emailOffSummary("booking_payment_incomplete"),
        status: "skipped",
        error: "message_off",
      },
    ]);
    expect(String(recorded[0]!.summary)).toContain("Pago no completado");
  });

  test("an edited message goes out with the admin's subject, and still carries the resume button", async () => {
    template = {
      subject: "Tu cita no se completó, {{first_name}}",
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
    expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("sent");
    expect(sent[0]!.subject).toBe("Tu cita no se completó, Ana");
    expect(linkOf(sent[0]!.html).booking).toBe(BOOKING);
  });

  test("a refusal of the mailer is a `failed` entry with its reason; a mailer that throws too; neither throws", async () => {
    mailer = async () => ({ error: { message: "invalid address" } });
    expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("failed");
    expect(recorded[0]).toMatchObject({
      status: "failed",
      error: "invalid address",
      event: "payment_incomplete",
    });
    recorded = [];
    mailer = async () => {
      throw new Error("network");
    };
    expect(await notifyPaymentIncomplete(BOOKING, NOW)).toBe("failed");
    expect(recorded[0]).toMatchObject({ status: "failed", error: "network" });
  });
});
