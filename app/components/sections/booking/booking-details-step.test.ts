import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { DetailsState } from "@/types";

/**
 * `saveDetailsStep`, run for real with the server actions replaced. What is
 * under test is WHO gets written when the visitor presses "next" on her
 * details: the contact, the draft and the consents, for a guest, for a member
 * who chose to go on as a guest, and for a signed-in client. The browser's
 * database client is not used at all any more: every write, the contact's
 * included, is a server action.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

type Call = { name: string; args: unknown[] };
let calls: Call[] = [];
let role: string | null = "lead";
/** What the server says when the form asks it to confirm the booking. */
let promotion: unknown = { kind: "promoted", bookingId: "booking-1" };

const record =
  (name: string, result: unknown = undefined) =>
  (...args: unknown[]) => {
    calls.push({ name, args });
    return Promise.resolve(result);
  };

/**
 * The contact's action, as the server answers it: "member" when asked to
 * check an address that is a member's, the contact's id otherwise.
 */
let contactAnswer: "answer" | "failed" | "throws" = "answer";
const savePublicContact = (input: { checkMember: boolean }) => {
  calls.push({ name: "savePublicContact", args: [input] });
  if (contactAnswer === "throws") return Promise.reject(new Error("network"));
  if (contactAnswer === "failed") return Promise.resolve({ kind: "failed" });
  if (input.checkMember && role === "member") {
    return Promise.resolve({ kind: "member" });
  }
  return Promise.resolve({ kind: "saved", contactId: "contact-1" });
};

/**
 * The browser's client, replaced by one that throws: nothing in the form may
 * reach the database with the browser's key. It cannot be loaded for real
 * without the project's keys, which the tests deliberately do not have, so
 * there is no real module to keep or to put back.
 */
const noBrowserClient = () => {
  throw new Error("the browser's database client was used");
};
const realFetch = globalThis.fetch;

const real = {
  publicContact: { ...(await import("@/actions/public-contact")) },
  session: { ...(await import("@/lib/client-session")) },
  publicBooking: { ...(await import("@/actions/public-booking")) },
  notifications: { ...(await import("@/actions/booking-notifications")) },
  consent: { ...(await import("@/actions/whatsapp-consent")) },
};

let saveDetailsStep: typeof import("./booking-submit").saveDetailsStep;
let confirmBooking: typeof import("./booking-submit").confirmBooking;

beforeAll(async () => {
  // No `from` and no `rpc`: the form writes nothing with the browser's key.
  // A call to either would throw here, and the test with it.
  mock.module("@/lib/insforge", () => ({
    insforge: { database: { from: noBrowserClient, rpc: noBrowserClient } },
  }));
  mock.module("@/actions/public-contact", () => ({
    ...real.publicContact,
    savePublicContact,
  }));
  mock.module("@/lib/client-session", () => ({
    ...real.session,
    getAccessToken: () => "token",
  }));
  mock.module("@/actions/public-booking", () => ({
    ...real.publicBooking,
    savePublicDraft: (token: unknown, input: { draftId: string | null }) => {
      calls.push({ name: "savePublicDraft", args: [token, input] });
      return Promise.resolve({
        ok: true,
        bookingId: input.draftId ?? "booking-1",
      });
    },
    setPublicDraftTime: record("setPublicDraftTime", { ok: true }),
    confirmPublicBooking: (...args: unknown[]) => {
      calls.push({ name: "confirmPublicBooking", args });
      return Promise.resolve(promotion);
    },
  }));
  mock.module("@/actions/booking-notifications", () => ({
    ...real.notifications,
    notifyBooking: record("notifyBooking"),
  }));
  mock.module("@/actions/whatsapp-consent", () => ({
    ...real.consent,
    saveBookingConsents: record("saveBookingConsents", { ok: true }),
  }));
  ({ saveDetailsStep, confirmBooking } = await import("./booking-submit"));
});

afterAll(() => {
  globalThis.fetch = realFetch;
  mock.module("@/actions/public-contact", () => real.publicContact);
  mock.module("@/lib/client-session", () => real.session);
  mock.module("@/actions/public-booking", () => real.publicBooking);
  mock.module("@/actions/booking-notifications", () => real.notifications);
  mock.module("@/actions/whatsapp-consent", () => real.consent);
});

beforeEach(() => {
  calls = [];
  role = "lead";
  contactAnswer = "answer";
  promotion = { kind: "promoted", bookingId: "booking-1" };
  // The checkout: refused, so a confirmation that gets that far ends "unpaid".
  globalThis.fetch = ((...args: unknown[]) => {
    calls.push({ name: "fetch", args });
    return Promise.resolve(new Response("{}", { status: 500 }));
  }) as unknown as typeof fetch;
});

const DETAILS: DetailsState = {
  firstName: "Ana",
  lastName: "García",
  email: "ana@example.com",
  phone: "600000000",
  consent: true,
  newsletter: true,
  notes: "",
};

const SERVICE = {
  id: "manual-therapies",
  title: "Manual Therapies",
} as NonNullable<Parameters<typeof confirmBooking>[0]["draft"]["service"]>;

const draft = (details: DetailsState = DETAILS) => ({
  service: null as typeof SERVICE | null,
  tierId: "tier-1",
  tierLabel: "Drenaje",
  tierPrice: 60,
  tierPriceOnline: 55,
  duration: "60 min",
  staffId: null,
  date: null,
  time: null,
  details,
});

const names = () => calls.map((c) => c.name);
/** What the details step sent the server for the draft. */
const draftSent = () =>
  calls.find((c) => c.name === "savePublicDraft")?.args[1] as Record<
    string,
    unknown
  >;
const argsOf = (name: string) =>
  calls.find((c) => c.name === name)?.args[0] as Record<string, unknown>;
/** The consent writes are not awaited by the step: let them start. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("saveDetailsStep, a guest", () => {
  test("her contact, her draft and her consents are written", async () => {
    const result = await saveDetailsStep({
      user: null,
      locale: "es",
      draft: draft(),
      contactId: null,
      bookingId: null,
    });
    await settle();
    expect(result).toEqual({
      kind: "saved",
      contactId: "contact-1",
      bookingId: "booking-1",
    });
    expect(names()).toEqual([
      "savePublicContact",
      "savePublicDraft",
      "saveBookingConsents",
    ]);
    // What the form has, and the member check, in ONE call: no role is
    // asked for, and no consent but "news and offers".
    expect(argsOf("savePublicContact")).toEqual({
      email: "ana@example.com",
      firstName: "Ana",
      lastName: "García",
      phone: "600000000",
      language: "es",
      gender: null,
      marketing: true,
      checkMember: true,
    });
    // What she chose and nothing else: no status, price or account.
    expect(draftSent()).toEqual({
      draftId: null,
      contactId: "contact-1",
      serviceId: "",
      tierId: "tier-1",
      staffId: null,
      firstName: "Ana",
      lastName: "García",
      email: "ana@example.com",
      phone: "600000000",
      notes: null,
    });
    // One consent action, with no token: a guest has no session.
    expect(calls.at(-1)?.args).toEqual([
      null,
      {
        email: "ana@example.com",
        firstName: "Ana",
        lastName: "García",
        phone: "600000000",
        language: "es",
        marketing: true,
        termsAccepted: true,
      },
    ]);
  });

  test("an address that belongs to a member stops at the notice, with nothing written", async () => {
    role = "member";
    const result = await saveDetailsStep({
      user: null,
      locale: "es",
      draft: draft(),
      contactId: null,
      bookingId: null,
    });
    await settle();
    expect(result).toEqual({ kind: "member" });
    expect(names()).toEqual(["savePublicContact"]);
  });
});

describe("saveDetailsStep, a contact the server could not write", () => {
  test.each(["failed", "throws"] as const)(
    "(%s) costs her nothing: the draft goes on with no contact, and her consents still go",
    async (answer) => {
      contactAnswer = answer;
      const errors: unknown[][] = [];
      const realError = console.error;
      console.error = (...args: unknown[]) => void errors.push(args);
      try {
        const result = await saveDetailsStep({
          user: null,
          locale: "es",
          draft: draft(),
          contactId: null,
          bookingId: null,
        });
        await settle();
        expect(result).toEqual({
          kind: "saved",
          contactId: null,
          bookingId: "booking-1",
        });
      } finally {
        console.error = realError;
      }
      expect(names()).toEqual([
        "savePublicContact",
        "savePublicDraft",
        "saveBookingConsents",
      ]);
      expect(draftSent().contactId).toBeNull();
      // Said out loud, with the reason only: never her name or address.
      expect(errors).toEqual([
        [
          "[booking] the contact could not be saved; the draft will have no contact:",
          "failed",
        ],
      ]);
    },
  );
});

describe("saveDetailsStep, a booking picked up again", () => {
  test("with the draft this visit had started, that draft is rewritten and no second one is created", async () => {
    const result = await saveDetailsStep({
      user: null,
      locale: "es",
      draft: draft(),
      contactId: null,
      bookingId: "booking-0",
    });
    await settle();
    expect(result).toEqual({
      kind: "saved",
      contactId: "contact-1",
      bookingId: "booking-0",
    });
    expect(names()).toEqual([
      "savePublicContact",
      "savePublicDraft",
      "saveBookingConsents",
    ]);
    expect(draftSent().draftId).toBe("booking-0");
  });
});

describe("saveDetailsStep, a member who goes on as a guest", () => {
  test("she is saved like any other guest and not asked again", async () => {
    role = "member";
    const result = await saveDetailsStep({
      user: null,
      locale: "es",
      draft: draft(),
      contactId: null,
      bookingId: null,
      asGuest: true,
    });
    await settle();
    expect(result).toEqual({
      kind: "saved",
      contactId: "contact-1",
      bookingId: "booking-1",
    });
    expect(names()).toEqual([
      "savePublicContact",
      "savePublicDraft",
      "saveBookingConsents",
    ]);
    // Not asked again whether she is a member, and her "news and offers"
    // tick is not lost on the way.
    expect(argsOf("savePublicContact")).toMatchObject({
      checkMember: false,
      marketing: true,
    });
  });
});

describe("saveDetailsStep, a signed-in client", () => {
  test("the browser writes no contact: her own is the server's to find, in one action with her token", async () => {
    const result = await saveDetailsStep({
      user: { id: "u1", email: "Ana@Example.com" },
      locale: "en",
      draft: draft(),
      contactId: null,
      bookingId: null,
    });
    await settle();
    expect(result).toEqual({
      kind: "saved",
      contactId: null,
      bookingId: "booking-1",
    });
    expect(names()).toEqual(["savePublicDraft", "saveBookingConsents"]);
    // Her account is the one her token proves, on the server: the browser
    // sends no account id with the draft.
    expect(calls[0]?.args[0]).toBe("token");
    expect(draftSent()).not.toHaveProperty("userId");
    expect(draftSent().contactId).toBeNull();
    expect(calls.at(-1)?.args[0]).toBe("token");
    expect(calls.at(-1)?.args[1]).toMatchObject({
      language: "en",
      marketing: true,
      termsAccepted: true,
    });
  });

  test("with ANOTHER address in the form, that person's contact is written as a guest's and the draft points at it", async () => {
    const result = await saveDetailsStep({
      user: { id: "u1", email: "staff@example.com" },
      locale: "es",
      draft: draft(),
      contactId: null,
      bookingId: null,
    });
    await settle();
    expect(result).toEqual({
      kind: "saved",
      contactId: "contact-1",
      bookingId: "booking-1",
    });
    expect(names()).toEqual([
      "savePublicContact",
      "savePublicDraft",
      "saveBookingConsents",
    ]);
    // No member notice for somebody who is already signed in.
    expect(argsOf("savePublicContact")).toMatchObject({
      email: "ana@example.com",
      firstName: "Ana",
      phone: "600000000",
      marketing: true,
      checkMember: false,
    });
    expect(draftSent()).toMatchObject({ contactId: "contact-1" });
    expect(calls.find((c) => c.name === "savePublicDraft")?.args[0]).toBe(
      "token",
    );
    // The token still travels: it is the server that decides, from the
    // verified session, that this is not her own contact.
    expect(calls.at(-1)?.args[0]).toBe("token");
    expect(calls.at(-1)?.args[1]).toMatchObject({ email: "ana@example.com" });
  });
});

describe("confirmBooking: the last gate before the payment", () => {
  const confirm = (details: DetailsState, promotedHere = false) =>
    confirmBooking({
      locale: "es",
      draft: { ...draft(details), service: SERVICE },
      contactId: "contact-1",
      bookingId: "booking-1",
      promotedHere,
      paymentDescription: "Terapias manuales",
    });

  test("without the terms box ticked nothing is confirmed, promoted or charged", async () => {
    const result = await confirm({ ...DETAILS, consent: false });
    await settle();
    expect(result).toEqual({
      kind: "incomplete",
      errors: { consent: "consentRequired" },
    });
    expect(names()).toEqual([]);
  });

  test("any other detail that is wrong stops it too, each with its own error", async () => {
    const result = await confirm({ ...DETAILS, phone: "12", lastName: "" });
    expect(result).toEqual({
      kind: "incomplete",
      errors: { phone: "phoneInvalid", lastName: "lastNameRequired" },
    });
    expect(names()).toEqual([]);
  });

  test("with her details in order it goes on to confirm the draft and open the payment", async () => {
    const result = await confirm(DETAILS);
    await settle();
    expect(result).toEqual({ kind: "unpaid" });
    // The contact becomes a client on the server, in the confirmation itself:
    // the browser promotes nobody.
    expect(names()).toEqual(["confirmPublicBooking", "fetch"]);
    // The token, and what she chose: the server decides status and price.
    const [token, sent] = calls[0]!.args as [unknown, Record<string, unknown>];
    expect(token).toBe("token");
    expect(Object.keys(sent).sort()).toEqual(
      [
        "contactId",
        "date",
        "draftId",
        "email",
        "firstName",
        "lastName",
        "notes",
        "phone",
        "serviceId",
        "staffId",
        "tierId",
        "time",
      ].sort(),
    );
  });

  test("an hour another booking took a moment ago opens no payment: she is sent back to choose", async () => {
    promotion = { kind: "slot_taken" };
    const result = await confirm(DETAILS);
    await settle();
    expect(result).toEqual({ kind: "slotTaken" });
    // Asked, and stopped there: no contact promoted, no checkout, no email.
    expect(names()).toEqual(["confirmPublicBooking"]);
  });

  test("a booking that was already confirmed elsewhere gets no payment opened on it", async () => {
    promotion = { kind: "not_draft" };
    const result = await confirm(DETAILS);
    await settle();
    expect(result).toEqual({ kind: "alreadyConfirmed" });
    // Asked, and stopped there: nobody is promoted, nothing is charged.
    expect(names()).toEqual(["confirmPublicBooking"]);
  });

  test("the booking this visit itself confirmed can have its payment opened again", async () => {
    // She closed the payment page and presses Confirm once more: the booking
    // is hers and already pending, so the server is not asked to confirm it
    // again and its "not a draft" does not turn her away.
    promotion = { kind: "not_draft" };
    const result = await confirm(DETAILS, true);
    await settle();
    expect(result).toEqual({ kind: "unpaid" });
    expect(names()).toEqual(["fetch"]);
  });

  test("a draft that is not there any more is booked afresh by the server, and paid on its new id", async () => {
    promotion = { kind: "created", bookingId: "booking-new" };
    const result = await confirm(DETAILS);
    await settle();
    expect(result).toEqual({ kind: "unpaid" });
    expect(names()).toEqual(["confirmPublicBooking", "fetch"]);
    const body = JSON.parse(
      (calls.at(-1)?.args[1] as { body: string }).body,
    ) as { bookingId: string };
    expect(body.bookingId).toBe("booking-new");
  });

  test("a booking paid already opens no new charge, sends no 'received' and says it is paid", async () => {
    globalThis.fetch = ((...args: unknown[]) => {
      calls.push({ name: "fetch", args });
      return Promise.resolve(
        new Response(
          JSON.stringify({
            error: "Booking is already paid",
            code: "already_paid",
          }),
          { status: 409 },
        ),
      );
    }) as unknown as typeof fetch;
    const result = await confirm(DETAILS, true);
    await settle();
    expect(result).toEqual({ kind: "alreadyPaid" });
    expect(names()).not.toContain("notifyBooking");
  });

  test("any other refusal of the checkout (a booking released) is still 'unpaid'", async () => {
    globalThis.fetch = ((...args: unknown[]) => {
      calls.push({ name: "fetch", args });
      return Promise.resolve(
        new Response(JSON.stringify({ error: "Booking is no longer open" }), {
          status: 409,
        }),
      );
    }) as unknown as typeof fetch;
    const result = await confirm(DETAILS, true);
    expect(result).toEqual({ kind: "unpaid" });
  });

  test("a confirmation the server could not make opens no payment: she is told, and may try again", async () => {
    for (const kind of ["failed", "invalid"]) {
      calls = [];
      promotion = { kind };
      expect(await confirm(DETAILS)).toEqual({ kind: "failed" });
      expect(names()).toEqual(["confirmPublicBooking"]);
    }
  });

  test("too many attempts, or too many bookings waiting to be paid, open no payment either", async () => {
    for (const kind of ["rate_limited", "too_many_pending"]) {
      calls = [];
      promotion = { kind };
      expect(await confirm(DETAILS)).toEqual({ kind: "busy" });
      expect(names()).toEqual(["confirmPublicBooking"]);
    }
  });
});

describe("confirmBooking: the coupon", () => {
  const confirm = (
    coupon?: { code: string; beaten: boolean; chargeCents?: number } | null,
    promotedHere = false,
  ) =>
    confirmBooking({
      locale: "es",
      draft: { ...draft(DETAILS), service: SERVICE },
      contactId: "contact-1",
      bookingId: "booking-1",
      promotedHere,
      paymentDescription: "Terapias manuales",
      ...(coupon === undefined
        ? {}
        : {
            coupon: coupon && { chargeCents: 6300, ...coupon },
          }),
    });
  const sentKeys = () =>
    Object.keys(calls[0]!.args[1] as Record<string, unknown>).sort();
  const ORDINARY = [
    "contactId",
    "date",
    "draftId",
    "email",
    "firstName",
    "lastName",
    "notes",
    "phone",
    "serviceId",
    "staffId",
    "tierId",
    "time",
  ].sort();
  /** The checkout, answering as the route does. */
  const checkoutAnswers = (status: number, body: unknown) => {
    globalThis.fetch = ((...args: unknown[]) => {
      calls.push({ name: "fetch", args });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch;
  };

  describe("what is sent", () => {
    test("an ordinary booking sends exactly the keys it always has: no coupon key, not even an empty one", async () => {
      for (const coupon of [undefined, null]) {
        calls = [];
        await confirm(coupon);
        expect(sentKeys()).toEqual(ORDINARY);
      }
    });

    test("with a coupon on screen the code goes along, and nothing else is added", async () => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: true,
      };
      await confirm({ code: "BIENVENIDA10", beaten: false });
      expect(sentKeys()).toEqual([...ORDINARY, "couponCode"].sort());
      expect((calls[0]!.args[1] as Record<string, unknown>).couponCode).toBe(
        "BIENVENIDA10",
      );
    });

    test("a coupon the online discount beat is sent all the same: the server judges it again", async () => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: false,
      };
      await confirm({ code: "BIENVENIDA10", beaten: true });
      expect((calls[0]!.args[1] as Record<string, unknown>).couponCode).toBe(
        "BIENVENIDA10",
      );
    });

    /** The keys of the body the checkout was asked with. */
    const checkoutKeys = () =>
      Object.keys(
        JSON.parse(
          (calls.find((c) => c.name === "fetch")!.args[1] as { body: string })
            .body,
        ) as Record<string, unknown>,
      ).sort();
    const checkoutBody = () =>
      JSON.parse(
        (calls.find((c) => c.name === "fetch")!.args[1] as { body: string })
          .body,
      ) as Record<string, unknown>;
    /** What an ordinary booking asks the checkout with: no price, no coupon, no expectation. */
    const ORDINARY_CHECKOUT = [
      "bookingId",
      "description",
      "email",
      "name",
      "phone",
    ];

    test("an ordinary request to the checkout sends exactly the keys it always has: no expectation, not even an empty one", async () => {
      for (const coupon of [undefined, null]) {
        for (const promotedHere of [false, true]) {
          calls = [];
          await confirm(coupon, promotedHere);
          expect(checkoutKeys()).toEqual(ORDINARY_CHECKOUT);
        }
      }
    });

    test("with a coupon in play the checkout is told the total on screen, and nothing else is added", async () => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: true,
      };
      await confirm({ code: "BIENVENIDA10", beaten: false, chargeCents: 6300 });
      expect(checkoutKeys()).toEqual(
        [...ORDINARY_CHECKOUT, "expectedChargeCents"].sort(),
      );
      expect(checkoutBody().expectedChargeCents).toBe(6300);
    });

    test("a coupon the online discount beat is in play too: the checkout is told the online total", async () => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: false,
      };
      await confirm({ code: "BIENVENIDA10", beaten: true, chargeCents: 6650 });
      expect(checkoutBody().expectedChargeCents).toBe(6650);
    });

    test("the booking that already waits for its payment says it too when a coupon is on screen", async () => {
      await confirm(
        { code: "BIENVENIDA10", beaten: false, chargeCents: 6300 },
        true,
      );
      expect(checkoutBody().expectedChargeCents).toBe(6300);
    });

    test("when she holds the booking already waiting for its payment, the server is not asked to confirm it and the coupon is not sent again", async () => {
      await confirm({ code: "BIENVENIDA10", beaten: false }, true);
      expect(names()).toEqual(["fetch"]);
    });
  });

  describe("the form is told the booking's id as soon as the server makes it", () => {
    const told: string[] = [];
    const confirmTold = (promotedHere = false) =>
      confirmBooking({
        locale: "es",
        draft: { ...draft(DETAILS), service: SERVICE },
        contactId: "contact-1",
        bookingId: "booking-1",
        promotedHere,
        paymentDescription: "Terapias manuales",
        onBookingMade: (id) => {
          told.push(id);
          calls.push({ name: "told", args: [id] });
        },
      });

    test("a draft made a booking, and one written afresh under an id the form has never seen: told before the checkout is asked", async () => {
      told.length = 0;
      promotion = { kind: "created", bookingId: "booking-new" };
      await confirmTold();
      expect(told).toEqual(["booking-new"]);
      expect(names()).toEqual(["confirmPublicBooking", "told", "fetch"]);
    });

    test("nothing is told when nothing was made: a refused coupon, a taken hour, a booking confirmed elsewhere, or one the form already holds", async () => {
      told.length = 0;
      for (const answer of [
        { kind: "coupon_refused", reason: "invalid" },
        { kind: "slot_taken" },
        { kind: "not_draft" },
        { kind: "failed" },
      ]) {
        promotion = answer;
        await confirmTold();
      }
      promotion = { kind: "promoted", bookingId: "booking-1" };
      await confirmTold(true);
      expect(told).toEqual([]);
    });
  });

  describe("a coupon the server refuses at the last step", () => {
    for (const reason of [
      "invalid",
      "not_for_treatment",
      "not_for_booking",
      "could_not_check",
    ] as const) {
      test(`${reason}: nothing is charged, no payment is opened, nobody is told`, async () => {
        promotion = { kind: "coupon_refused", reason };
        const result = await confirm({ code: "BIENVENIDA10", beaten: false });
        await settle();
        expect(result).toEqual({ kind: "couponRefused", reason });
        // Asked, and stopped there.
        expect(names()).toEqual(["confirmPublicBooking"]);
      });
    }

    test("she may confirm again WITHOUT the code on the same draft, and it goes on to the bank", async () => {
      promotion = { kind: "coupon_refused", reason: "invalid" };
      await confirm({ code: "BIENVENIDA10", beaten: false });
      calls = [];
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: false,
      };
      const result = await confirm(null);
      expect(result.kind).toBe("unpaid");
      expect(sentKeys()).toEqual(ORDINARY);
      expect((calls[0]!.args[1] as Record<string, unknown>).draftId).toBe(
        "booking-1",
      );
    });
  });

  describe("what the booking carries must be what she saw", () => {
    test("the coupon was on screen as the price but the booking has none: the bank is NOT asked, she is shown the new price", async () => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: false,
      };
      const result = await confirm({ code: "BIENVENIDA10", beaten: false });
      expect(result).toEqual({ kind: "priceChanged", bookingId: "booking-1" });
      expect(names()).toEqual(["confirmPublicBooking"]);
    });

    test("the screen said the coupon did not add but the booking carries it (the discount shrank): still not asked, since the number differs", async () => {
      promotion = {
        kind: "created",
        bookingId: "booking-2",
        couponApplied: true,
      };
      const result = await confirm({ code: "BIENVENIDA10", beaten: true });
      expect(result).toEqual({ kind: "priceChanged", bookingId: "booking-2" });
      expect(names()).toEqual(["confirmPublicBooking"]);
    });

    test("when they agree it goes on to the bank, on the booking's own id", async () => {
      promotion = {
        kind: "created",
        bookingId: "booking-2",
        couponApplied: true,
      };
      const result = await confirm({ code: "BIENVENIDA10", beaten: false });
      expect(result.kind).toBe("unpaid");
      expect(names()).toEqual(["confirmPublicBooking", "fetch"]);
      const body = JSON.parse(
        (calls.at(-1)?.args[1] as { body: string }).body,
      ) as { bookingId: string };
      expect(body.bookingId).toBe("booking-2");
    });

    test("no coupon sent and none attached is an ordinary booking: nothing to compare", async () => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: false,
      };
      expect((await confirm(null)).kind).toBe("unpaid");
    });
  });

  describe("the checkout's answers", () => {
    // The booking was confirmed with the coupon she saw, as these answers come
    // after it.
    beforeEach(() => {
      promotion = {
        kind: "promoted",
        bookingId: "booking-1",
        couponApplied: true,
      };
    });

    test("`coupon_unavailable` says why in the public words, with the booking that now waits for its payment", async () => {
      for (const reason of [
        "invalid",
        "not_for_treatment",
        "not_for_booking",
        "could_not_check",
      ] as const) {
        checkoutAnswers(409, {
          error: "That coupon is gone",
          code: "coupon_unavailable",
          reason,
        });
        expect(await confirm({ code: "BIENVENIDA10", beaten: false })).toEqual({
          kind: "couponUnavailable",
          reason,
          bookingId: "booking-1",
        });
      }
    });

    test("the team's own words in a body never reach the screen: they read as 'could not check'", async () => {
      checkoutAnswers(409, {
        code: "coupon_unavailable",
        reason: "exhausted",
      });
      expect(await confirm({ code: "BIENVENIDA10", beaten: false })).toEqual({
        kind: "couponUnavailable",
        reason: "could_not_check",
        bookingId: "booking-1",
      });
      checkoutAnswers(409, { code: "coupon_unavailable" });
      expect(
        await confirm({ code: "BIENVENIDA10", beaten: false }),
      ).toMatchObject({ reason: "could_not_check" });
    });

    test("`changed`: the booking changed under the request, or the price is not the one she was shown, so she is shown the price again", async () => {
      checkoutAnswers(409, { error: "Booking changed", code: "changed" });
      expect(await confirm(null, true)).toEqual({
        kind: "priceChanged",
        bookingId: "booking-1",
      });
    });

    test("`not_open`: the form stops believing the booking waits for its payment", async () => {
      checkoutAnswers(409, { error: "Not open", code: "not_open" });
      expect(await confirm(null, true)).toEqual({ kind: "notOpen" });
    });

    test("`already_paid` is still the page that says so", async () => {
      checkoutAnswers(409, { code: "already_paid" });
      expect(await confirm(null, true)).toEqual({ kind: "alreadyPaid" });
    });

    test("503 `try_again`: nothing was charged and she may press again, on the same booking", async () => {
      checkoutAnswers(503, { error: "try_again" });
      expect(await confirm(null, true)).toEqual({
        kind: "paymentTryAgain",
        bookingId: "booking-1",
      });
    });

    test("any other refusal is still 'unpaid', as before", async () => {
      checkoutAnswers(503, { error: "something else" });
      expect((await confirm(null, true)).kind).toBe("unpaid");
      checkoutAnswers(409, { error: "Booking is no longer open" });
      expect((await confirm(null, true)).kind).toBe("unpaid");
      checkoutAnswers(409, { code: "never_heard_of_it" });
      expect((await confirm(null, true)).kind).toBe("unpaid");
      checkoutAnswers(500, {});
      expect((await confirm(null, true)).kind).toBe("unpaid");
    });

    test("a refusal whose body is not JSON is 'unpaid', not a crash", async () => {
      globalThis.fetch = (() =>
        Promise.resolve(
          new Response("<html>bad gateway</html>", { status: 409 }),
        )) as unknown as typeof fetch;
      expect((await confirm(null, true)).kind).toBe("unpaid");
    });

    test("none of these sends 'received' to the client: nothing was paid", async () => {
      checkoutAnswers(409, { code: "coupon_unavailable", reason: "invalid" });
      await confirm({ code: "BIENVENIDA10", beaten: false }, true);
      checkoutAnswers(409, { code: "changed" });
      await confirm(null, true);
      checkoutAnswers(503, { error: "try_again" });
      await confirm(null, true);
      await settle();
      expect(names()).not.toContain("notifyBooking");
    });
  });

  test("an answer this build does not know fails closed: nothing is charged and she may try again", async () => {
    promotion = { kind: "something_new" };
    expect(await confirm(null)).toEqual({ kind: "failed" });
    expect(names()).toEqual(["confirmPublicBooking"]);
  });
});
