import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type * as CreateBooking from "./create-booking";
import { formInitial } from "./form-state";

/**
 * Taking a booking at the desk, with the server's actions replaced by spies.
 * What is under test is the PAYMENT LINK wiring: that the screen sends the
 * server what it expects (pending, nothing at the counter, `payLink: true`),
 * hands back the link or why there is none, and above all that a booking
 * waiting for the client's payment is never ANNOUNCED as confirmed (no email,
 * no WhatsApp to the professional, no calendar entry): the payment webhook
 * does all of that when she pays.
 *
 * `mock.module` is process-wide: the real modules are put back afterwards.
 */

type Call = Record<string, unknown>;

let deskInputs: Call[] = [];
let deskAnswer: unknown = { ok: true, bookingId: "b-1" };
let calls: string[] = [];
let notified: Call[] = [];

const real = {
  auth: { ...(await import("@/actions/auth")) },
  desk: { ...(await import("@/actions/desk-booking")) },
  draft: { ...(await import("@/actions/booking-draft")) },
  bonuses: { ...(await import("@/actions/bonuses")) },
  notifications: { ...(await import("@/actions/booking-notifications")) },
  staffWhatsapp: { ...(await import("@/actions/staff-whatsapp")) },
  calendar: { ...(await import("@/actions/calendar-propagate")) },
};

let createBooking: typeof CreateBooking.createBooking;
let validateNewBooking: typeof CreateBooking.validateNewBooking;
let announceNewBooking: typeof CreateBooking.announceNewBooking;

beforeAll(async () => {
  mock.module("@/actions/auth", () => ({
    ...real.auth,
    getSessionUser: async () => ({ user: { id: "u-1" } }),
  }));
  mock.module("@/actions/desk-booking", () => ({
    ...real.desk,
    linkDeskContact: async () => ({ ok: true, contactId: "c-1" }),
    createDeskBooking: async (_token: unknown, input: Call) => {
      calls.push("createDeskBooking");
      deskInputs.push(input);
      return deskAnswer;
    },
  }));
  mock.module("@/actions/booking-draft", () => ({
    ...real.draft,
    recordBookingCreated: async () => {
      calls.push("recordBookingCreated");
    },
    recordBookingPaymentNote: async () => {
      calls.push("recordBookingPaymentNote");
    },
  }));
  mock.module("@/actions/bonuses", () => ({
    ...real.bonuses,
    assignBookingBonus: async () => {
      calls.push("assignBookingBonus");
      return { error: null };
    },
  }));
  mock.module("@/actions/booking-notifications", () => ({
    ...real.notifications,
    notifyBooking: async (_token: unknown, input: Call) => {
      calls.push("notifyBooking");
      notified.push(input);
    },
  }));
  mock.module("@/actions/staff-whatsapp", () => ({
    ...real.staffWhatsapp,
    notifyStaffWhatsApp: async () => {
      calls.push("notifyStaffWhatsApp");
    },
  }));
  mock.module("@/actions/calendar-propagate", () => ({
    ...real.calendar,
    pushBookingToCalendarsAction: async () => {
      calls.push("pushBookingToCalendarsAction");
    },
  }));
  ({ createBooking, announceNewBooking, validateNewBooking } =
    await import("./create-booking"));
});

afterAll(() => {
  mock.module("@/actions/auth", () => real.auth);
  mock.module("@/actions/desk-booking", () => real.desk);
  mock.module("@/actions/booking-draft", () => real.draft);
  mock.module("@/actions/bonuses", () => real.bonuses);
  mock.module("@/actions/booking-notifications", () => real.notifications);
  mock.module("@/actions/staff-whatsapp", () => real.staffWhatsapp);
  mock.module("@/actions/calendar-propagate", () => real.calendar);
});

beforeEach(() => {
  deskInputs = [];
  deskAnswer = { ok: true, bookingId: "b-1" };
  calls = [];
  notified = [];
});

const MESSAGES = {
  sessionExpired: "SESSION",
  createFailed: "FAILED",
  slotTaken: "SLOT",
  payLinkUnavailable: "UNAVAILABLE",
};

const draft = (over: Record<string, unknown> = {}) =>
  ({
    ...formInitial,
    serviceId: "svc-1",
    tierId: "11111111-1111-4111-8111-111111111111",
    staffId: "22222222-2222-4222-8222-222222222222",
    location: "centro",
    reservationNumber: "83943",
    selectedDate: new Date(2099, 5, 10),
    selectedTime: "10:30",
    firstName: "Ana",
    lastName: "García",
    email: "ana@example.test",
    phone: "+34600000000",
    language: "es",
    service: { id: "svc-1", title: "Manual therapies" },
    tier: null,
    role: "admin",
    bonusId: null,
    ...over,
  }) as Parameters<typeof CreateBooking.createBooking>[0];

const ISSUED = {
  ok: true,
  bookingId: "b-1",
  url: "https://example.test/es/pagar/abc~def",
  locale: "es",
  expiresAt: "2099-06-09T10:30:00.000Z",
} as const;

describe("a booking charged by payment link", () => {
  test("money noted at the counter makes it unavailable: refused before any write", async () => {
    const result = await createBooking(
      draft({
        payLink: true,
        payment: { status: "paid", amountPaid: "70", method: "cash" },
      }),
      MESSAGES,
    );
    expect(result).toEqual({ ok: false, error: "UNAVAILABLE" });
    expect(calls).toEqual([]);
  });

  test("it goes to the server pending, nothing at the counter, with payLink on, and the link comes back", async () => {
    deskAnswer = { ok: true, bookingId: "b-1", payLink: ISSUED };
    const result = await createBooking(draft({ payLink: true }), MESSAGES);
    expect(deskInputs).toHaveLength(1);
    expect(deskInputs[0]).toMatchObject({
      payLink: true,
      location: "centro",
      payment: { status: "pending", amountPaidEur: 0, method: null },
    });
    expect(result).toEqual({
      ok: true,
      bookingId: "b-1",
      bonusFailed: false,
      payLink: { kind: "issued", link: ISSUED },
    });
    // The history still opens with the booking; no counter payment, no bonus.
    expect(calls).toEqual(["createDeskBooking", "recordBookingCreated"]);
  });

  test("a link that could not be made: the booking stands, with the reason", async () => {
    deskAnswer = {
      ok: true,
      bookingId: "b-1",
      payLink: { ok: false, error: "failed" },
    };
    const result = await createBooking(draft({ payLink: true }), MESSAGES);
    expect(result).toEqual({
      ok: true,
      bookingId: "b-1",
      bonusFailed: false,
      payLink: { kind: "error", error: "failed" },
    });
  });

  test("an answer with no link at all is read as a failure to make one", async () => {
    deskAnswer = { ok: true, bookingId: "b-1" };
    const result = await createBooking(draft({ payLink: true }), MESSAGES);
    expect(result).toMatchObject({
      ok: true,
      payLink: { kind: "error", error: "failed" },
    });
  });

  test("it is refused, before anything is written, where the server would refuse it", async () => {
    for (const over of [
      { location: "habitacion" },
      { location: "domicilio" },
      { tierId: "" },
      { selectedTime: "" },
      { selectedDate: null },
      { bonusId: "bonus-1" },
    ]) {
      calls = [];
      const result = await createBooking(
        draft({ payLink: true, ...over }),
        MESSAGES,
      );
      expect({ over, result }).toEqual({
        over,
        result: { ok: false, error: "UNAVAILABLE" },
      });
      expect(calls).toEqual([]);
    }
  });

  test("a refusal of the server is said as it always was", async () => {
    deskAnswer = { ok: false, error: "slot_taken" };
    expect(await createBooking(draft({ payLink: true }), MESSAGES)).toEqual({
      ok: false,
      error: "SLOT",
    });
    deskAnswer = { ok: false, error: "session" };
    expect(await createBooking(draft({ payLink: true }), MESSAGES)).toEqual({
      ok: false,
      error: "SESSION",
    });
  });
});

describe("any other booking is made as before", () => {
  test("no payLink key reaches the server, and the counter's money is written", async () => {
    const result = await createBooking(
      draft({
        payment: { status: "paid", amountPaid: "70", method: "cash" },
      }),
      MESSAGES,
    );
    expect(deskInputs[0]).not.toHaveProperty("payLink");
    expect(deskInputs[0]).toMatchObject({
      payment: { status: "paid", amountPaidEur: 70, method: "cash" },
    });
    expect(result).toEqual({
      ok: true,
      bookingId: "b-1",
      bonusFailed: false,
      payLink: null,
    });
    expect(calls).toEqual([
      "createDeskBooking",
      "recordBookingCreated",
      "recordBookingPaymentNote",
    ]);
  });
});

describe("announcing a new booking", () => {
  test("a booking charged by link is announced to nobody", async () => {
    await announceNewBooking(
      "b-1",
      draft({ payLink: true, staffId: "22222222-2222-4222-8222-222222222222" }),
    );
    expect(calls).toEqual([]);
    expect(notified).toEqual([]);
  });

  test("any other booking still gets its email, the professional's WhatsApp and its calendar entry", async () => {
    await announceNewBooking("b-1", draft());
    expect(calls).toEqual([
      "notifyBooking",
      "notifyStaffWhatsApp",
      "pushBookingToCalendarsAction",
    ]);
    expect(notified[0]).toMatchObject({
      bookingId: "b-1",
      event: "confirmed",
      clientEmail: "ana@example.test",
      locale: "es",
    });
  });
});

describe("the selects that start empty", () => {
  const messages = {
    serviceRequired: "SERVICE",
    clientRequired: "CLIENT",
    firstNameRequired: "NAME",
    emailRequired: "EMAIL",
    emailInvalid: "EMAIL_INVALID",
    reservationRequired: "RESERVATION",
    languageRequired: "LANGUAGE",
    paymentStatusRequired: "PAYMENT",
  };
  const fresh = (over: Record<string, unknown> = {}) =>
    draft({
      newClient: true,
      language: formInitial.language,
      payment: formInitial.payment,
      ...over,
    });

  test("a new booking opens with no language and no payment status", () => {
    expect(formInitial.language).toBe("");
    expect(formInitial.payment.status).toBe("");
  });

  test("it is not saved until both are chosen", () => {
    expect(validateNewBooking(fresh(), messages)).toBe("LANGUAGE");
    expect(validateNewBooking(fresh({ language: "es" }), messages)).toBe(
      "PAYMENT",
    );
    expect(
      validateNewBooking(
        fresh({
          language: "es",
          payment: { status: "pending", amountPaid: "", method: "" },
        }),
        messages,
      ),
    ).toBeNull();
  });

  test("a select that is not on screen asks for nothing", () => {
    for (const over of [{ bonusId: "bonus-1" }, { payLink: true }]) {
      expect(
        validateNewBooking(fresh({ language: "es", ...over }), messages),
      ).toBeNull();
    }
    expect(
      validateNewBooking(fresh({ selectedTime: "" }), messages),
    ).toBeNull();
  });

  test("no status chosen leaves the payment link available", async () => {
    deskAnswer = { ok: true, bookingId: "b-1", payLink: ISSUED };
    const result = await createBooking(
      fresh({ language: "es", payLink: true }),
      MESSAGES,
    );
    expect(result.ok).toBe(true);
  });
});
