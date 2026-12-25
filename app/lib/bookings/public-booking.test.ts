import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { fakeAdminDb } from "@/lib/coupons/fake-coupon-admin-db";
import { newClientConditions } from "@/lib/coupons/eligibility";
import { publicReasonOf } from "@/lib/coupons/rules";
import type { CouponRejection, CouponVerdict } from "@/lib/coupons/types";
import type { BuyerFacts } from "@/lib/coupons/facts";
import type { JudgeInput } from "@/lib/coupons/validate";
import { withClaim } from "./draft-claim";
import {
  fakeBookingsDb,
  fakeId,
  type Failure,
  type FakeTables,
  type Row,
} from "./fake-bookings-db";

/**
 * The public booking form's writes, run for real through their server
 * actions (`app/actions/public-booking.ts`), with the database, the session
 * check and the booking history replaced. The database is an in-memory copy
 * that keeps the rule of `bookings_no_overlap`.
 *
 * What is under test: the visitor sends only what she chooses, and the server
 * decides the rest (status, price, payment, place, account); a key the form
 * does not send refuses the call; the account is the one her token proves;
 * the draft is reused, not duplicated; the confirmation says whether THIS
 * call made the booking, and why not; and an hour another booking of the
 * professional holds is answered `slot_taken`.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const TIER = "11111111-1111-4111-8111-111111111111";
const OTHER_TIER = "22222222-2222-4222-8222-222222222222";
const STAFF = "33333333-3333-4333-8333-333333333333";
const STRANGER = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const OTHERS_CONTACT = "66666666-6666-4666-8666-666666666666";
const CLIENT = "77777777-7777-4777-8777-777777777777";
const DRAFT = "88888888-8888-4888-8888-888888888888";
const STAFF_2 = "99999999-9999-4999-8999-999999999990";

// The claim cookie is signed with a server secret; the tests have no keys.
process.env.BOOKING_CLAIM_SECRET ??= "test-booking-claim-secret";

/** This browser's cookie of claims, as the actions read and set it. */
let jar: string | null = null;
/** The hours each professional has free that day (`fetchAvailability`). */
let freeHours: Record<string, string[]> = {};
let availabilityAsked: { staffId: unknown; excludeDraftId: unknown }[] = [];

let tables: FakeTables;
let failure: Failure | null = null;
let beforeUpdate: (() => void) | null = null;
let events: Record<string, unknown>[] = [];
/** Every query the form's own database client made, as `table.kind`. */
let queried: string[] = [];

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  visitor: { ...(await import("./visitor")) },
  availability: { ...(await import("@/actions/availability")) },
};

let actions: typeof import("@/actions/public-booking");
let core: typeof import("./public-booking");

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({
      database: fakeBookingsDb(tables, {
        // Once: the query named fails, and the next one goes through.
        fail: (query) => {
          queried.push(`${query.table}.${query.kind}`);
          if (
            !failure ||
            failure.table !== query.table ||
            failure.kind !== query.kind
          ) {
            return false;
          }
          failure = null;
          return true;
        },
        beforeUpdate: () => beforeUpdate?.(),
      }).db,
    }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    authenticate: async (token: unknown) => {
      if (token === "client-token") {
        return {
          userId: CLIENT,
          email: "ana@example.com",
          verifiedEmail: "ana@example.com",
          role: "client",
        };
      }
      throw new real.guard.AuthError("Invalid or expired session", 401);
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (event: Record<string, unknown>) => {
      events.push(event);
    },
  }));
  mock.module("./visitor", () => ({
    ...real.visitor,
    readVisitor: async () => ({ claims: jar, ip: null }),
    rememberClaim: async (_visitor: unknown, bookingId: string) => {
      jar = withClaim(jar, bookingId);
    },
  }));
  mock.module("@/actions/availability", () => ({
    ...real.availability,
    fetchAvailability: async (input: {
      staffId: string;
      from: string;
      excludeDraftId?: string | null;
    }) => {
      availabilityAsked.push({
        staffId: input.staffId,
        excludeDraftId: input.excludeDraftId,
      });
      return { [input.from]: freeHours[input.staffId] ?? [] };
    },
  }));
  actions = await import("@/actions/public-booking");
  core = await import("./public-booking");
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("./visitor", () => real.visitor);
  mock.module("@/actions/availability", () => real.availability);
});

beforeEach(() => {
  tables = {
    bookings: [],
    service_tiers: [
      {
        id: TIER,
        service_id: "manual-therapies",
        duration_minutes: 50,
        price_eur: "81.00",
        price_center_eur: 90,
        active: true,
      },
      {
        id: OTHER_TIER,
        service_id: "facial-therapies",
        duration_minutes: 60,
        price_eur: 20,
        price_center_eur: 20,
        active: true,
      },
    ],
    staff_tiers: [
      { tier_id: TIER, staff_id: STAFF },
      { tier_id: TIER, staff_id: STAFF_2 },
    ],
    contacts: [
      { id: CONTACT, email: "ana@example.com" },
      { id: OTHERS_CONTACT, email: "someone@else.com" },
    ],
    service_settings: [
      { id: "manual-therapies", active: true },
      { id: "facial-therapies", active: true },
    ],
  };
  // This browser holds the claim on DRAFT, as if it had started it.
  jar = withClaim(null, DRAFT);
  freeHours = {
    [STAFF]: ["09:40", "10:00", "10:30", "11:20"],
    [STAFF_2]: ["10:30"],
  };
  availabilityAsked = [];
  failure = null;
  beforeUpdate = null;
  events = [];
  queried = [];
});

/** Exactly what the details step sends. */
const details = (over: Record<string, unknown> = {}) => ({
  draftId: null,
  contactId: CONTACT,
  serviceId: "manual-therapies",
  tierId: TIER,
  staffId: STAFF,
  firstName: "Ana",
  lastName: "García",
  email: "Ana@Example.com",
  phone: "600000000",
  notes: "Rodilla izquierda",
  ...over,
});

/** Exactly what the last step sends. */
const confirmation = (over: Record<string, unknown> = {}) => ({
  ...details(),
  draftId: DRAFT,
  date: "2099-08-20",
  time: "10:30",
  ...over,
});

const draftRow = (over: Row = {}): Row => ({
  id: DRAFT,
  status: "draft",
  service_title: "Manual Therapies",
  staff_id: STAFF,
  date: null,
  time: null,
  duration: "50 min",
  ...over,
});

const only = () => {
  expect(tables.bookings).toHaveLength(1);
  return tables.bookings[0]!;
};

describe("the details step starts the draft, on the server's terms", () => {
  test("a guest's draft: what she chose, priced and placed by the server, linked to no account", async () => {
    const answer = await actions.savePublicDraft(null, details());
    expect(answer).toEqual({ ok: true, bookingId: fakeId(1) });
    expect(only()).toEqual({
      id: fakeId(1),
      status: "draft",
      service_id: "manual-therapies",
      service_title: "Manual Therapies",
      tier_id: TIER,
      duration: "50 min",
      // The web price of the session type, read on the server.
      price_eur: 81,
      payment_mode: "full",
      location: "centro",
      notes: "Pago: 100% online al reservar\n\nRodilla izquierda",
      first_name: "Ana",
      last_name: "García",
      email: "Ana@Example.com",
      phone: "600000000",
      contact_id: CONTACT,
      staff_id: STAFF,
      created_by_role: "anonymous",
    });
  });

  test("a signed-in client's draft is hers by her VERIFIED session", async () => {
    await actions.savePublicDraft("client-token", details());
    expect(only()).toMatchObject({
      user_id: CLIENT,
      created_by_user_id: CLIENT,
      created_by_role: "client",
    });
  });

  test("a token that does not check out is a guest: no account is written", async () => {
    await actions.savePublicDraft("forged", details());
    const row = only();
    expect(row.user_id).toBeUndefined();
    expect(row.created_by_user_id).toBeUndefined();
    expect(row.created_by_role).toBe("anonymous");
  });

  test.each([
    ["status", "confirmed"],
    ["price_eur", 0.01],
    ["payment_status", "paid"],
    ["amount_paid_eur", 81],
    ["user_id", CLIENT],
    ["userId", CLIENT],
    ["created_by_role", "admin"],
    ["partner_id", STRANGER],
    ["serviceTitle", "Anything"],
    ["duration", "5 min"],
  ])(
    "a key the form does not send (%s) refuses the whole call, and nothing is written",
    async (key, value) => {
      const answer = await actions.savePublicDraft(
        null,
        details({ [key]: value }),
      );
      expect(answer).toEqual({ ok: false, error: "invalid" });
      expect(tables.bookings).toEqual([]);
    },
  );

  test.each([
    ["a service the site does not offer", { serviceId: "made-up" }],
    ["a session type of another service", { tierId: OTHER_TIER }],
    ["a session type that is not there", { tierId: STRANGER }],
    ["a professional who does not perform it", { staffId: STRANGER }],
    ["a professional with no session type", { tierId: null }],
    ["an address that is not one", { email: "ana@" }],
    ["a phone that is not one", { phone: "12" }],
    ["an empty name", { firstName: "  " }],
    ["not an object at all", null],
  ])("%s is refused", async (_label, over) => {
    const answer = await actions.savePublicDraft(
      null,
      over === null ? "x" : details(over),
    );
    expect(answer).toEqual({ ok: false, error: "invalid" });
    expect(tables.bookings).toEqual([]);
  });

  test("the contact is linked only when it is this address's", async () => {
    await actions.savePublicDraft(null, details({ contactId: OTHERS_CONTACT }));
    expect(only().contact_id).toBeUndefined();
  });

  test("the draft this visit started is rewritten, not duplicated", async () => {
    tables.bookings.push(draftRow({ first_name: "Anna" }));
    const answer = await actions.savePublicDraft(
      null,
      details({ draftId: DRAFT }),
    );
    expect(answer).toEqual({ ok: true, bookingId: DRAFT });
    expect(only()).toMatchObject({ id: DRAFT, first_name: "Ana" });
  });

  test("a booking past being a draft is not rewritten, and keeps its id (the last step says it was confirmed)", async () => {
    tables.bookings.push(draftRow({ status: "pending", first_name: "Anna" }));
    const answer = await actions.savePublicDraft(
      null,
      details({ draftId: DRAFT }),
    );
    expect(answer).toEqual({ ok: true, bookingId: DRAFT });
    expect(only()).toMatchObject({ status: "pending", first_name: "Anna" });
  });

  test("a draft that is gone is started afresh", async () => {
    const answer = await actions.savePublicDraft(
      null,
      details({ draftId: DRAFT }),
    );
    expect(answer).toEqual({ ok: true, bookingId: fakeId(1) });
    expect(only().status).toBe("draft");
  });

  test("a database that does not answer is 'failed', and nothing is written", async () => {
    failure = { table: "service_tiers", kind: "select" };
    expect(await actions.savePublicDraft(null, details())).toEqual({
      ok: false,
      error: "failed",
    });
    expect(tables.bookings).toEqual([]);
  });

  test("a draft holds no slot: one on an hour a booking holds is written", async () => {
    tables.bookings.push({
      id: "held",
      status: "confirmed",
      staff_id: STAFF,
      date: "2099-08-20",
      time: "10:30",
      duration: "50 min",
    });
    const answer = await actions.savePublicDraft(null, details());
    expect(answer.ok).toBe(true);
  });
});

describe("the calendar sets the day and the hour of a draft, and only of a draft", () => {
  test("a draft gets them", async () => {
    tables.bookings.push(draftRow());
    expect(
      await actions.setPublicDraftTime({
        draftId: DRAFT,
        date: "2099-08-20",
        time: "10:30",
      }),
    ).toEqual({ ok: true });
    expect(only()).toMatchObject({ date: "2099-08-20", time: "10:30" });
  });

  test("a day and hour already past (Canary time) are not written to the draft", async () => {
    tables.bookings.push(draftRow());
    expect(
      await actions.setPublicDraftTime({
        draftId: DRAFT,
        date: "2020-09-10",
        time: "10:15",
      }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(only().time).toBeNull();
  });

  test("a booking that is not a draft is left as it is", async () => {
    tables.bookings.push(
      draftRow({ status: "confirmed", date: "2099-01-01", time: "09:00" }),
    );
    await actions.setPublicDraftTime({
      draftId: DRAFT,
      date: "2099-08-20",
      time: "10:30",
    });
    expect(only()).toMatchObject({ date: "2099-01-01", time: "09:00" });
  });

  test.each([
    [{ draftId: "b-1", date: "2099-08-20", time: "10:30" }],
    [{ draftId: DRAFT, date: "20/08/2099", time: "10:30" }],
    [{ draftId: DRAFT, date: "2099-02-31", time: "10:30" }],
    [{ draftId: DRAFT, date: "2099-08-20", time: "25:00" }],
    [{ draftId: DRAFT, date: "2099-08-20", time: "10:30", status: "pending" }],
  ])("what is not a day and an hour is refused: %j", async (input) => {
    tables.bookings.push(draftRow());
    expect(await actions.setPublicDraftTime(input)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(only().time).toBeNull();
  });
});

describe("the last step: the booking, and whether THIS call made it", () => {
  test("a draft is promoted to pending, once, with the server's price, and the history says so", async () => {
    tables.bookings.push(draftRow());
    const answer = await actions.confirmPublicBooking(null, confirmation());
    expect(answer).toEqual({
      kind: "promoted",
      bookingId: DRAFT,
      couponApplied: false,
    });
    expect(only()).toMatchObject({
      status: "pending",
      tier_id: TIER,
      duration: "50 min",
      price_eur: 81,
      payment_mode: "full",
      location: "centro",
      date: "2099-08-20",
      time: "10:30",
      staff_id: STAFF,
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      bookingId: DRAFT,
      event: "created",
      actorRole: "anonymous",
    });
    expect(String(events[0]!.summary)).toStartWith(
      "Reserva solicitada desde la web · Manual Therapies · ",
    );
  });

  test("a booking that is no longer a draft is left alone, and it says so", async () => {
    tables.bookings.push(draftRow({ status: "confirmed" }));
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "not_draft",
    });
    expect(events).toEqual([]);
  });

  test("the second of two calls is the one that did not confirm", async () => {
    tables.bookings.push(draftRow());
    await actions.confirmPublicBooking(null, confirmation());
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "not_draft",
    });
    expect(events).toHaveLength(1);
  });

  test("another tab that gets in between the read and the write wins: nothing is recorded twice", async () => {
    tables.bookings.push(draftRow());
    beforeUpdate = () => {
      tables.bookings[0]!.status = "pending";
      beforeUpdate = null;
    };
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "not_draft",
    });
    expect(events).toEqual([]);
  });

  test("with no draft any more, a booking is written afresh: pending, priced by the server", async () => {
    const answer = await actions.confirmPublicBooking(
      "client-token",
      confirmation(),
    );
    expect(answer).toEqual({
      kind: "created",
      bookingId: fakeId(1),
      couponApplied: false,
    });
    expect(only()).toMatchObject({
      status: "pending",
      price_eur: 81,
      payment_mode: "full",
      date: "2099-08-20",
      time: "10:30",
      user_id: CLIENT,
      created_by_role: "client",
      contact_id: CONTACT,
    });
  });

  test("a database that cannot be read or written is 'failed': nothing is concluded", async () => {
    tables.bookings.push(draftRow());
    failure = { table: "bookings", kind: "select" };
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "failed",
    });
    failure = { table: "bookings", kind: "update" };
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "failed",
    });
    expect(only().status).toBe("draft");
  });

  test.each([
    ["status", "confirmed"],
    ["price_eur", 0.01],
    ["payment_status", "paid"],
    ["payment_mode", "deposit"],
    ["user_id", CLIENT],
  ])(
    "a key the form does not send (%s) is refused, and nothing is promoted",
    async (key, value) => {
      tables.bookings.push(draftRow());
      expect(
        await actions.confirmPublicBooking(
          null,
          confirmation({ [key]: value }),
        ),
      ).toEqual({ kind: "invalid" });
      expect(only().status).toBe("draft");
    },
  );

  test("without a day, an hour or a session type it is refused", async () => {
    for (const over of [{ date: "" }, { time: "" }, { tierId: null }]) {
      expect(
        await actions.confirmPublicBooking(null, confirmation(over)),
      ).toEqual({ kind: "invalid" });
    }
  });
});

describe("the contact of the booking becomes a client, on the server", () => {
  // `promote_contact_to_client`, called with the service key by the last step
  // (the browser called it with the public key, for any id it liked).
  const statusOf = (id: string) =>
    tables.contacts.find((c) => c.id === id)?.status;

  test("a lead whose draft is confirmed is a client; a member stays a member", async () => {
    tables.bookings.push(draftRow());
    tables.contacts[0]!.status = "lead";
    expect(
      (await actions.confirmPublicBooking(null, confirmation())).kind,
    ).toBe("promoted");
    expect(statusOf(CONTACT)).toBe("client");

    tables.bookings.length = 0;
    tables.bookings.push(draftRow());
    tables.contacts[0]!.status = "member";
    await actions.confirmPublicBooking(null, confirmation());
    expect(statusOf(CONTACT)).toBe("member");
  });

  test("a booking written afresh does the same", async () => {
    expect(
      (
        await actions.confirmPublicBooking(
          null,
          confirmation({ draftId: null }),
        )
      ).kind,
    ).toBe("created");
    expect(statusOf(CONTACT)).toBe("client");
  });

  test("a contact of ANOTHER address is nobody's to promote: the id alone is not enough", async () => {
    tables.bookings.push(draftRow());
    const answer = await actions.confirmPublicBooking(
      null,
      confirmation({ contactId: OTHERS_CONTACT }),
    );
    expect(answer.kind).toBe("promoted");
    expect(statusOf(OTHERS_CONTACT)).toBeUndefined();
    expect(statusOf(CONTACT)).toBeUndefined();
  });

  test("nothing confirmed, nobody promoted: an hour taken, a booking no longer a draft, a refusal", async () => {
    tables.bookings.push(draftRow({ status: "confirmed" }));
    expect(
      (await actions.confirmPublicBooking(null, confirmation())).kind,
    ).toBe("not_draft");
    freeHours = {};
    tables.bookings.length = 0;
    tables.bookings.push(draftRow());
    expect(
      (await actions.confirmPublicBooking(null, confirmation())).kind,
    ).toBe("slot_taken");
    expect(
      (await actions.confirmPublicBooking(null, { ...confirmation(), x: 1 }))
        .kind,
    ).toBe("invalid");
    expect(statusOf(CONTACT)).toBeUndefined();
  });
});

describe("the professional's hour, defended by the database", () => {
  const held = (over: Row = {}): Row => ({
    id: "held",
    status: "pending",
    staff_id: STAFF,
    date: "2099-08-20",
    time: "10:00",
    duration: "50 min",
    ...over,
  });

  test("a draft confirmed onto an hour another booking holds is 'slot_taken': it stays a draft and nothing is recorded", async () => {
    tables.bookings.push(held(), draftRow());
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "slot_taken",
    });
    expect(tables.bookings.find((r) => r.id === DRAFT)?.status).toBe("draft");
    expect(events).toEqual([]);
  });

  test("written afresh onto a taken hour, the same", async () => {
    tables.bookings.push(held());
    expect(
      await actions.confirmPublicBooking(null, confirmation({ draftId: null })),
    ).toEqual({ kind: "slot_taken" });
    expect(tables.bookings).toHaveLength(1);
  });

  test("two visitors on one hour: the first to confirm has it, the second is told", async () => {
    const SECOND = "99999999-9999-4999-8999-999999999999";
    tables.bookings.push(draftRow(), draftRow({ id: SECOND }));
    // Two visitors: each holds the claim on her own draft (one jar stands in
    // for both browsers here).
    jar = withClaim(jar, SECOND);
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "promoted",
      bookingId: DRAFT,
      couponApplied: false,
    });
    expect(
      await actions.confirmPublicBooking(
        null,
        confirmation({ draftId: SECOND }),
      ),
    ).toEqual({ kind: "slot_taken" });
  });

  test("what does not hold an hour does not take it: a draft, a cancelled booking, another professional, back to back", async () => {
    tables.bookings.push(
      held({ id: "a", status: "draft", time: "10:30" }),
      held({ id: "b", status: "cancelled", time: "10:30" }),
      held({ id: "c", staff_id: STRANGER, time: "10:30" }),
      // 09:40 + 50 min ends at 10:30, when hers begins.
      held({ id: "d", time: "09:40" }),
      draftRow(),
    );
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "promoted",
      bookingId: DRAFT,
      couponApplied: false,
    });
  });
});

describe("a draft is the browser's that started it", () => {
  test("the details step gives this browser the claim on the draft it writes", async () => {
    jar = null;
    const answer = await actions.savePublicDraft(null, details());
    expect(answer).toEqual({ ok: true, bookingId: fakeId(1) });
    expect(String(jar)).toContain(fakeId(1));
  });

  test("a draft id this browser holds no claim on is not rewritten: a new draft is started", async () => {
    jar = null;
    tables.bookings.push(draftRow({ first_name: "Stranger" }));
    const answer = await actions.savePublicDraft(
      null,
      details({ draftId: DRAFT }),
    );
    expect(answer).toEqual({ ok: true, bookingId: fakeId(1) });
    expect(tables.bookings.find((r) => r.id === DRAFT)?.first_name).toBe(
      "Stranger",
    );
  });

  test("its hour is not set from another browser", async () => {
    jar = null;
    tables.bookings.push(draftRow());
    expect(
      await actions.setPublicDraftTime({
        draftId: DRAFT,
        date: "2099-08-20",
        time: "10:30",
      }),
    ).toEqual({ ok: false, error: "not_yours" });
    expect(only().time).toBeNull();
  });

  test("nor is it confirmed from another browser: that browser gets a booking of its own, and the draft is left as it was", async () => {
    jar = null;
    tables.bookings.push(draftRow());
    const answer = await actions.confirmPublicBooking(null, confirmation());
    expect(answer).toEqual({
      kind: "created",
      bookingId: fakeId(1),
      couponApplied: false,
    });
    expect(tables.bookings.find((r) => r.id === DRAFT)?.status).toBe("draft");
    expect(String(jar)).toContain(fakeId(1));
  });
});

describe("what the last step checks on the server", () => {
  test("a day already past (Canary time) is refused as past, and nothing is written", async () => {
    tables.bookings.push(draftRow());
    expect(
      await actions.confirmPublicBooking(
        null,
        confirmation({ date: "2020-01-01" }),
      ),
    ).toEqual({ kind: "past" });
    expect(only().status).toBe("draft");
  });

  test("a session type switched off, or a service switched off, is not on sale", async () => {
    tables.bookings.push(draftRow());
    tables.service_tiers[0]!.active = false;
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "invalid",
    });
    tables.service_tiers[0]!.active = true;
    // On the website, with «Se puede reservar» off.
    tables.service_tiers[0]!.bookable = false;
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "invalid",
    });
    tables.service_tiers[0]!.bookable = true;
    tables.service_settings[0]!.active = false;
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "invalid",
    });
    expect(only().status).toBe("draft");
  });

  test("an hour the professional's schedule does not offer, or has taken, is 'slot_taken' before anything is written", async () => {
    tables.bookings.push(draftRow());
    freeHours[STAFF] = ["09:00"];
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "slot_taken",
    });
    expect(only().status).toBe("draft");
    // Her own draft does not take the hour from her.
    expect(availabilityAsked[0]).toEqual({
      staffId: STAFF,
      excludeDraftId: DRAFT,
    });
  });

  test("left to the centre, the first professional free at that hour is assigned, so the guard covers it", async () => {
    tables.bookings.push(draftRow({ staff_id: null }));
    freeHours[STAFF] = ["09:00"];
    const answer = await actions.confirmPublicBooking(
      null,
      confirmation({ staffId: null }),
    );
    expect(answer).toEqual({
      kind: "promoted",
      bookingId: DRAFT,
      couponApplied: false,
    });
    expect(only().staff_id).toBe(STAFF_2);
  });

  test("and when nobody has it free, the hour is taken", async () => {
    tables.bookings.push(draftRow({ staff_id: null }));
    freeHours = {};
    expect(
      await actions.confirmPublicBooking(null, confirmation({ staffId: null })),
    ).toEqual({ kind: "slot_taken" });
  });

  test("the service written is the session type's, with its name", async () => {
    tables.bookings.push(
      draftRow({ service_id: "made-up", service_title: "Made up" }),
    );
    await actions.confirmPublicBooking(null, confirmation());
    expect(only()).toMatchObject({
      service_id: "manual-therapies",
      service_title: "Manual Therapies",
    });
  });

  test("one address keeps a few bookings waiting for their payment, not more", async () => {
    for (const n of [1, 2, 3]) {
      tables.bookings.push({
        id: fakeId(100 + n),
        status: "pending",
        payment_status: "pending",
        email: n === 2 ? "ANA@example.com" : "ana@example.com",
      });
    }
    tables.bookings.push(draftRow());
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "too_many_pending",
    });
    // A paid one, or another address's, does not count.
    tables.bookings[0]!.payment_status = "paid";
    expect(
      (await actions.confirmPublicBooking(null, confirmation())).kind,
    ).toBe("promoted");
  });

  test("bookings the TEAM made for her, waiting for their payment link, do not count against her own", async () => {
    for (const n of [1, 2, 3]) {
      tables.bookings.push({
        id: fakeId(200 + n),
        status: "pending",
        payment_status: "pending",
        email: "ana@example.com",
        created_by_role: (["admin", "staff", "partner"] as const)[n - 1],
      });
    }
    tables.bookings.push(draftRow());
    expect(
      (await actions.confirmPublicBooking(null, confirmation())).kind,
    ).toBe("promoted");
  });
});

describe("a service that is not on offer on the website (its two switches in Settings)", () => {
  // «Se puede reservar» is `active`, «Se ve en la web» is `visible`; on offer
  // is BOTH. The form's writes read the row themselves, every time: what a
  // page showed, or what the site has kept, decides nothing here.
  const SWITCHED_OFF: [string, Row][] = [
    ["not bookable", { active: false, visible: true }],
    ["off the website", { active: true, visible: false }],
    ["both off", { active: false, visible: false }],
  ];
  const service = () => tables.service_settings[0]!;

  test.each(SWITCHED_OFF)(
    "%s: the last step refuses it with the answer of a service switched off, and nothing is written",
    async (_label, switches) => {
      tables.bookings.push(draftRow());
      Object.assign(service(), switches);
      expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
        kind: "invalid",
      });
      expect(only().status).toBe("draft");
      expect(events).toEqual([]);
      expect(queried.filter((q) => /\.(insert|update)$/.test(q))).toEqual([]);
    },
  );

  test.each(SWITCHED_OFF)(
    "%s: nor is a booking written afresh when she has no draft",
    async (_label, switches) => {
      Object.assign(service(), switches);
      expect(
        await actions.confirmPublicBooking(
          null,
          confirmation({ draftId: null }),
        ),
      ).toEqual({ kind: "invalid" });
      expect(tables.bookings).toEqual([]);
    },
  );

  test.each(SWITCHED_OFF)(
    "%s: it starts no draft",
    async (_label, switches) => {
      Object.assign(service(), switches);
      expect(await actions.savePublicDraft(null, details())).toEqual({
        ok: false,
        error: "invalid",
      });
      expect(tables.bookings).toEqual([]);
    },
  );

  test.each(SWITCHED_OFF)(
    "%s: nor a draft with no session type chosen yet (the path that used to skip the service)",
    async (_label, switches) => {
      Object.assign(service(), switches);
      expect(
        await actions.savePublicDraft(
          null,
          details({ tierId: null, staffId: null }),
        ),
      ).toEqual({ ok: false, error: "invalid" });
      expect(tables.bookings).toEqual([]);
      // The service's row was read, and nothing else was asked or written.
      expect(queried).toEqual(["service_settings.select"]);
    },
  );

  test("a service on offer still starts a draft before a session type is chosen, and its row is read on that path too", async () => {
    Object.assign(service(), { active: true, visible: true });
    const answer = await actions.savePublicDraft(
      null,
      details({ tierId: null, staffId: null }),
    );
    expect(answer.ok).toBe(true);
    expect(only()).toMatchObject({
      status: "draft",
      service_id: "manual-therapies",
    });
    expect(queried[0]).toBe("service_settings.select");
  });

  test("a service with no row is not on offer, on either path", async () => {
    tables.service_settings = [];
    expect(await actions.savePublicDraft(null, details())).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(
      await actions.savePublicDraft(
        null,
        details({ tierId: null, staffId: null }),
      ),
    ).toEqual({ ok: false, error: "invalid" });
    expect(
      await actions.confirmPublicBooking(null, confirmation({ draftId: null })),
    ).toEqual({ kind: "invalid" });
    expect(tables.bookings).toEqual([]);
  });

  test("a row read without the `visible` column (the database before the migration) is a service on the website", async () => {
    // The rows of these tests carry no `visible` at all, as a database that
    // has not been given the column answers once it is asked without it.
    expect("visible" in service()).toBe(false);
    tables.bookings.push(draftRow());
    const answer = await actions.confirmPublicBooking(null, confirmation());
    expect(answer.kind).toBe("promoted");
    expect(only().status).toBe("pending");
  });

  test("another service being switched off does not touch this one", async () => {
    Object.assign(tables.service_settings[1]!, {
      active: false,
      visible: false,
    });
    tables.bookings.push(draftRow());
    const answer = await actions.confirmPublicBooking(null, confirmation());
    expect(answer.kind).toBe("promoted");
  });

  test("switches that cannot be read are a failure: not a refusal, and never a pass", async () => {
    failure = { table: "service_settings", kind: "select" };
    expect(
      await actions.savePublicDraft(
        null,
        details({ tierId: null, staffId: null }),
      ),
    ).toEqual({ ok: false, error: "failed" });
    failure = { table: "service_settings", kind: "select" };
    expect(await actions.savePublicDraft(null, details())).toEqual({
      ok: false,
      error: "failed",
    });
    tables.bookings.push(draftRow());
    failure = { table: "service_settings", kind: "select" };
    expect(await actions.confirmPublicBooking(null, confirmation())).toEqual({
      kind: "failed",
    });
    expect(only().status).toBe("draft");
  });
});

describe("the rate limits, per address", () => {
  const deps = () => ({
    visitor: { claims: jar, ip: "203.0.113.7" },
    limiters: core.createPublicLimiters(),
  });

  test("a few drafts in ten minutes, then 'rate_limited' with nothing written", async () => {
    const d = deps();
    for (let i = 0; i < core.PUBLIC_LIMITS.draft; i++) {
      expect((await core.savePublicDraftCore(null, details(), d)).ok).toBe(
        true,
      );
    }
    expect(await core.savePublicDraftCore(null, details(), d)).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(tables.bookings).toHaveLength(core.PUBLIC_LIMITS.draft);
    // Another address is not held back by this one.
    expect(
      (
        await core.savePublicDraftCore(null, details(), {
          ...d,
          visitor: { claims: null, ip: "203.0.113.8" },
        })
      ).ok,
    ).toBe(true);
  });

  test("the confirmations too", async () => {
    const d = deps();
    for (let i = 0; i < core.PUBLIC_LIMITS.confirm; i++) {
      await core.confirmPublicBookingCore(
        null,
        confirmation({ draftId: null, date: `2099-08-${10 + i}` }),
        d,
      );
    }
    expect(
      await core.confirmPublicBookingCore(null, confirmation(), d),
    ).toEqual({ kind: "rate_limited" });
  });
});

describe("the last step: the coupon", () => {
  const COUPON = "c0000000-0000-4000-8000-000000000001";
  const ANA = "ana@example.com";
  const NEW_BUYER: BuyerFacts = {
    contactId: CONTACT,
    facts: {
      language: "es",
      newsletter: false,
      serviceIds: [],
      bookingsCount: 0,
      lastBookingDate: null,
    },
  };
  const RETURNING_BUYER: BuyerFacts = {
    ...NEW_BUYER,
    facts: { ...NEW_BUYER.facts, bookingsCount: 3 },
  };

  const couponRow = (over: Row = {}): Row => ({
    id: COUPON,
    code: "WELCOME10",
    name: "Internal name",
    discount_type: "percent",
    discount_value: 10,
    service_ids: [],
    tier_ids: [],
    starts_at: null,
    ends_at: null,
    max_redemptions: null,
    max_per_client: 1,
    eligibility: { kind: "everyone" },
    active: true,
    ...over,
  });

  /**
   * The coupon's own database: the judge reads coupons, uses and settings
   * from here and the booking's own tables from the SAME arrays the booking
   * fake writes, so a use it counts is a booking it can see.
   */
  const couponDeps = (
    over: { coupon?: Row | null; online?: number; redemptions?: Row[] } = {},
    extra: Record<string, unknown> = {},
  ) => {
    const row = over.coupon === undefined ? couponRow() : over.coupon;
    const admin = fakeAdminDb({
      coupons: row ? [row] : [],
      coupon_redemptions: over.redemptions ?? [],
      campaign_segments: [],
      bookings: tables.bookings,
      service_tiers: tables.service_tiers,
      app_settings:
        over.online === undefined
          ? []
          : [
              {
                key: "payments",
                value: { fullPaymentDiscountPercent: over.online },
              },
            ],
    });
    return {
      coupon: {
        db: admin.db,
        loadFacts: async () => NEW_BUYER,
        ...extra,
      },
      admin,
    };
  };

  const visitor = () => ({ claims: jar, ip: null });
  const confirmWith = (
    coupon: ReturnType<typeof couponDeps>["coupon"] | undefined,
    over: Record<string, unknown> = {},
  ) =>
    core.confirmPublicBookingCore(
      null,
      confirmation({ couponCode: "welcome10", ...over }),
      { visitor: visitor(), coupon },
    );

  test("a coupon that works: the booking carries it, and the answer says so", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon } = couponDeps();
    expect(await confirmWith(coupon)).toEqual({
      kind: "promoted",
      bookingId: DRAFT,
      couponApplied: true,
    });
    expect(only()).toMatchObject({
      status: "pending",
      coupon_id: COUPON,
      // The price is the checkout's to write: here it is the list price.
      price_eur: 81,
    });
  });

  test("the same for a booking written afresh", async () => {
    const { coupon } = couponDeps();
    expect(await confirmWith(coupon, { draftId: null })).toEqual({
      kind: "created",
      bookingId: fakeId(1),
      couponApplied: true,
    });
    expect(only()).toMatchObject({ status: "pending", coupon_id: COUPON });
  });

  test("the judge is asked about the BOOKING: the tier's own price in cents, its service, the draft's address and the claimed draft", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const asked: JudgeInput[] = [];
    const { coupon } = couponDeps(
      { online: 5 },
      {
        judge: async (input: JudgeInput, deps: never) => {
          asked.push(input);
          const { judgeCoupon } = await import("@/lib/coupons/validate");
          return judgeCoupon(input, deps);
        },
      },
    );
    await confirmWith(coupon, { email: "ANA@example.com" });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      code: "welcome10",
      serviceId: "manual-therapies",
      tierId: TIER,
      // "81.00" in the table, never a number the request sent.
      listCents: 8100,
      onlineDiscountPercent: 5,
      email: ANA,
      bookingId: DRAFT,
    });
  });

  test("a price that is a trap for floats is the cents the checkout charges", async () => {
    tables.service_tiers[0]!.price_eur = "4.35";
    const asked: JudgeInput[] = [];
    const { coupon } = couponDeps(
      {},
      {
        judge: async (input: JudgeInput) => {
          asked.push(input);
          return refusal("not_found");
        },
      },
    );
    tables.bookings.push(draftRow({ email: ANA }));
    await confirmWith(coupon);
    expect(asked[0]?.listCents).toBe(435);
  });

  test("it is judged on the address the booking will KEEP: a draft's, not the one the last step says", async () => {
    // The promotion writes no address. A returning client cannot take a
    // "new clients" coupon by sending a new address with her draft's id, and a
    // new client's draft is not refused for what the last step says.
    const forNewClients = couponRow({
      eligibility: { kind: "conditions", conditions: newClientConditions() },
    });
    const loadFacts = async (email: string) =>
      email === ANA ? NEW_BUYER : RETURNING_BUYER;

    tables.bookings.push(draftRow({ email: "old@client.com" }));
    const refused = await confirmWith(
      couponDeps({ coupon: forNewClients }, { loadFacts }).coupon,
      { email: ANA },
    );
    expect(refused).toEqual({
      kind: "coupon_refused",
      reason: "not_for_booking",
    });
    expect(only()).toMatchObject({ status: "draft" });
    expect("coupon_id" in only()).toBe(false);

    tables.bookings.length = 0;
    tables.bookings.push(draftRow({ email: ANA }));
    const accepted = await confirmWith(
      couponDeps({ coupon: forNewClients }, { loadFacts }).coupon,
      { email: "old@client.com" },
    );
    expect(accepted).toMatchObject({ kind: "promoted", couponApplied: true });
  });

  test("the draft's address and the form's are compared by the one normalisation (case and spaces), so her own draft still counts as hers", async () => {
    tables.bookings.push(draftRow({ email: "  Ana@EXAMPLE.com " }));
    const asked: JudgeInput[] = [];
    const { coupon } = couponDeps(
      {},
      {
        judge: async (input: JudgeInput) => {
          asked.push(input);
          return refusal("not_found");
        },
      },
    );
    await confirmWith(coupon, { email: "ana@example.com" });
    expect(asked[0]).toMatchObject({ bookingId: DRAFT });
  });

  test("a draft of another address is not handed to the judge as hers", async () => {
    tables.bookings.push(draftRow({ email: "other@x.com" }));
    const asked: JudgeInput[] = [];
    const { coupon } = couponDeps(
      {},
      {
        judge: async (input: JudgeInput) => {
          asked.push(input);
          return refusal("not_found");
        },
      },
    );
    await confirmWith(coupon, { email: ANA });
    expect(asked[0]).toMatchObject({ email: "other@x.com" });
    expect("bookingId" in asked[0]!).toBe(false);
  });

  test("with no draft the judge gets the form's address and no booking", async () => {
    const asked: JudgeInput[] = [];
    const { coupon } = couponDeps(
      {},
      {
        judge: async (input: JudgeInput) => {
          asked.push(input);
          return refusal("not_found");
        },
      },
    );
    await confirmWith(coupon, { draftId: null });
    expect(asked[0]).toMatchObject({ email: "Ana@Example.com" });
    expect("bookingId" in asked[0]!).toBe(false);
  });

  const refusal = (reason: CouponRejection): CouponVerdict => ({
    ok: false,
    reason,
    publicReason: publicReasonOf(reason),
  });
  const REJECTIONS: CouponRejection[] = [
    "not_found",
    "inactive",
    "not_started",
    "expired",
    "exhausted",
    "client_limit",
    "not_for_treatment",
    "below_minimum",
    "not_eligible",
    "eligibility_unreadable",
    "could_not_check",
  ];

  test.each(REJECTIONS)(
    "%s: the confirmation is refused with the PUBLIC reason, and nothing is written",
    async (reason) => {
      tables.bookings.push(draftRow({ email: ANA }));
      const before = JSON.stringify(tables);
      const { coupon } = couponDeps({}, { judge: async () => refusal(reason) });
      expect(await confirmWith(coupon)).toEqual({
        kind: "coupon_refused",
        reason: publicReasonOf(reason),
      });
      // The draft is a draft, no history, no contact promoted, no write.
      expect(JSON.stringify(tables)).toBe(before);
      expect(events).toEqual([]);
      expect(queried.filter((q) => /\.(insert|update)$/.test(q))).toEqual([]);
    },
  );

  test("the refusal says nothing but the public reason", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon } = couponDeps({ coupon: null });
    const answer = await confirmWith(coupon);
    expect(answer).toEqual({ kind: "coupon_refused", reason: "invalid" });
    expect(Object.keys(answer).sort()).toEqual(["kind", "reason"]);
  });

  test("a judge that cannot run is 'could not check': the draft stays a draft", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon } = couponDeps(
      {},
      {
        judge: async () => {
          throw new Error("the database is on fire");
        },
      },
    );
    expect(await confirmWith(coupon)).toEqual({
      kind: "coupon_refused",
      reason: "could_not_check",
    });
    expect(only().status).toBe("draft");
  });

  test("a verdict that does not add up is not an attached coupon", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon } = couponDeps(
      {},
      {
        judge: async (): Promise<CouponVerdict> => ({
          ok: true,
          coupon: couponRow() as never,
          // Says the coupon took 700 off a price the tier does not have.
          charge: {
            chargeCents: 6300,
            source: "coupon",
            couponDiscountCents: 700,
            onlineDiscountCents: 0,
            couponBeaten: false,
          },
        }),
      },
    );
    expect(await confirmWith(coupon)).toEqual({
      kind: "coupon_refused",
      reason: "could_not_check",
    });
    expect(only().status).toBe("draft");
  });

  test("a refused coupon is not the end: she confirms again without it and the draft is promoted", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon } = couponDeps({ coupon: null });
    expect((await confirmWith(coupon)).kind).toBe("coupon_refused");
    expect(
      await core.confirmPublicBookingCore(null, confirmation(), {
        visitor: visitor(),
      }),
    ).toEqual({ kind: "promoted", bookingId: DRAFT, couponApplied: false });
    expect("coupon_id" in only()).toBe(false);
  });

  test("the online discount beats the coupon: the booking goes on WITHOUT it", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon } = couponDeps({ online: 20 });
    expect(await confirmWith(coupon)).toEqual({
      kind: "promoted",
      bookingId: DRAFT,
      couponApplied: false,
    });
    expect(only().status).toBe("pending");
    expect("coupon_id" in only()).toBe(false);
  });

  test("the same on a booking written afresh", async () => {
    const { coupon } = couponDeps({ online: 20 });
    expect(await confirmWith(coupon, { draftId: null })).toEqual({
      kind: "created",
      bookingId: fakeId(1),
      couponApplied: false,
    });
    expect("coupon_id" in only()).toBe(false);
  });

  describe("a booking with no coupon never mentions the column", () => {
    // Running this code on a database without the coupons migration (the live
    // one has it since 2026-11-28; a rollback of it, or another database)
    // must leave every ordinary booking working: no payload and no read of
    // the booking carries `coupon_id`, and no coupon table is read.
    const none: [string, Record<string, unknown>][] = [
      ["no key", {}],
      ["null", { couponCode: null }],
      ["an empty string", { couponCode: "" }],
      ["only spaces", { couponCode: "   " }],
    ];

    test.each(none)("a promoted draft: %s", async (_name, over) => {
      tables.bookings.push(draftRow({ email: ANA }));
      const answer = await core.confirmPublicBookingCore(
        null,
        { ...confirmation(), ...over },
        { visitor: visitor() },
      );
      expect(answer).toEqual({
        kind: "promoted",
        bookingId: DRAFT,
        couponApplied: false,
      });
      expect("coupon_id" in only()).toBe(false);
      // Not one query of the coupons' or of the settings.
      expect(queried.filter((q) => /coupon|app_settings/.test(q))).toEqual([]);
    });

    test.each(none)("a booking written afresh: %s", async (_name, over) => {
      const answer = await core.confirmPublicBookingCore(
        null,
        { ...confirmation({ draftId: null }), ...over },
        { visitor: visitor() },
      );
      expect(answer).toEqual({
        kind: "created",
        bookingId: fakeId(1),
        couponApplied: false,
      });
      expect("coupon_id" in only()).toBe(false);
      expect(queried.filter((q) => /coupon|app_settings/.test(q))).toEqual([]);
    });

    test("the judge is not even asked", async () => {
      tables.bookings.push(draftRow({ email: ANA }));
      let asked = 0;
      const { coupon } = couponDeps(
        {},
        {
          judge: async () => {
            asked += 1;
            return refusal("not_found");
          },
        },
      );
      await confirmWith(coupon, { couponCode: null });
      expect(asked).toBe(0);
    });
  });

  describe("what the request cannot choose", () => {
    test.each([
      ["a price", { price: 1 }],
      ["a list price", { listCents: 100 }],
      ["a discount", { discountCents: 8000 }],
      ["a coupon id", { couponId: COUPON }],
      ["an online discount", { onlineDiscountPercent: 99 }],
      ["a status", { status: "confirmed" }],
    ])("%s refuses the whole call", async (_name, over) => {
      tables.bookings.push(draftRow({ email: ANA }));
      const before = JSON.stringify(tables);
      expect(
        await core.confirmPublicBookingCore(
          null,
          confirmation({ couponCode: "WELCOME10", ...over }),
          { visitor: visitor() },
        ),
      ).toEqual({ kind: "invalid" });
      expect(JSON.stringify(tables)).toBe(before);
    });

    test("a code is text, and not a long one", async () => {
      for (const couponCode of [12, {}, ["WELCOME10"], "x".repeat(201)]) {
        expect(
          await core.confirmPublicBookingCore(
            null,
            confirmation({ couponCode }),
            { visitor: visitor() },
          ),
        ).toEqual({ kind: "invalid" });
      }
    });
  });

  describe("it never masks the outcomes that come first", () => {
    test("a booking that is no longer a draft is 'not_draft', and the coupon is not even read", async () => {
      tables.bookings.push(draftRow({ email: ANA, status: "confirmed" }));
      const { coupon } = couponDeps({ coupon: null });
      expect(await confirmWith(coupon)).toEqual({ kind: "not_draft" });
      expect(queried.filter((q) => /coupon/.test(q))).toEqual([]);
    });

    test("an hour nobody has is 'slot_taken' with a coupon too", async () => {
      tables.bookings.push(draftRow({ email: ANA }));
      freeHours = { [STAFF]: [], [STAFF_2]: [] };
      const { coupon } = couponDeps({ coupon: null });
      expect(await confirmWith(coupon)).toEqual({ kind: "slot_taken" });
    });

    test("an hour the database takes at the write: 'slot_taken', and the draft carries no coupon", async () => {
      tables.bookings.push(draftRow({ email: ANA }), {
        id: "held",
        status: "pending",
        staff_id: STAFF,
        date: "2099-08-20",
        time: "10:00",
        duration: "50 min",
      });
      const { coupon } = couponDeps();
      expect(await confirmWith(coupon)).toEqual({ kind: "slot_taken" });
      const draft = tables.bookings.find((r) => r.id === DRAFT)!;
      expect(draft.status).toBe("draft");
      expect("coupon_id" in draft).toBe(false);
    });

    test("too many bookings waiting is 'too_many_pending'", async () => {
      tables.bookings.push(draftRow({ email: ANA }));
      for (let i = 0; i < core.MAX_PENDING_PER_EMAIL; i++) {
        tables.bookings.push({
          id: `p${i}`,
          status: "pending",
          payment_status: "pending",
          email: ANA,
        });
      }
      const { coupon } = couponDeps({ coupon: null });
      expect(await confirmWith(coupon)).toEqual({ kind: "too_many_pending" });
    });
  });

  test("with no stand-ins, as in production, the judge reads the form's own database, and only reads it", async () => {
    // Every other test hands the judge a database of its own. Here nothing is
    // handed: the call builds its read-only view of the client the form
    // writes with, which has no coupon in it.
    tables.bookings.push(draftRow({ email: ANA }));
    const before = JSON.stringify(tables);
    expect(
      await core.confirmPublicBookingCore(
        null,
        confirmation({ couponCode: "WELCOME10" }),
        { visitor: visitor() },
      ),
    ).toEqual({ kind: "coupon_refused", reason: "invalid" });
    expect(JSON.stringify(tables)).toBe(before);
    expect(queried.filter((q) => /coupon|app_settings/.test(q))).toEqual([
      "app_settings.select",
      "coupons.select",
    ]);
    expect(queried.filter((q) => /\.(insert|update)$/.test(q))).toEqual([]);
  });

  test("the judge only reads: the coupon's database is not written", async () => {
    tables.bookings.push(draftRow({ email: ANA }));
    const { coupon, admin } = couponDeps();
    await confirmWith(coupon);
    for (const query of admin.log) {
      const steps = query.chain.map((step) => step.name);
      for (const write of ["insert", "update", "upsert", "delete", "rpc"]) {
        expect(steps).not.toContain(write);
      }
    }
    expect(admin.log.length).toBeGreaterThan(0);
  });
});

describe("one person's booking never names another", () => {
  test("a draft that changes address lets go of the first one's contact", async () => {
    const first = await actions.savePublicDraft(null, details());
    expect(only().contact_id).toBe(CONTACT);
    await actions.savePublicDraft(
      null,
      details({
        draftId: (first as { bookingId: string }).bookingId,
        contactId: null,
        email: "someone@else.com",
      }),
    );
    expect(only()).toMatchObject({
      email: "someone@else.com",
      contact_id: null,
    });
  });

  test("the same address with no contact this time keeps the one it had", async () => {
    const first = await actions.savePublicDraft(null, details());
    await actions.savePublicDraft(
      null,
      details({
        draftId: (first as { bookingId: string }).bookingId,
        contactId: null,
      }),
    );
    expect(only().contact_id).toBe(CONTACT);
  });
});

describe("one caller cannot fill the calendar by changing address", () => {
  const confirmFrom = (ip: string | null, n: number) =>
    core.confirmPublicBookingCore(
      null,
      confirmation({
        draftId: null,
        contactId: null,
        email: `visitor${n}@example.com`,
        // A day each, so the hour is always free.
        date: `2099-08-${String(n + 1).padStart(2, "0")}`,
      }),
      // Fresh limiters each time: another instance of the server.
      { visitor: { claims: null, ip }, limiters: core.createPublicLimiters() },
    );

  test("past the cap she is refused, on any instance; another caller is not", async () => {
    tables.public_holds = [];
    for (let n = 0; n < core.MAX_HOLDS_PER_CALLER; n++) {
      expect((await confirmFrom("203.0.113.9", n)).kind).toBe("created");
    }
    const held = tables.bookings.length;
    expect(await confirmFrom("203.0.113.9", held)).toEqual({
      kind: "rate_limited",
    });
    expect(tables.bookings).toHaveLength(held);
    expect((await confirmFrom("198.51.100.7", held)).kind).toBe("created");
    // The address itself is never written.
    expect(JSON.stringify(tables.public_holds)).not.toContain("203.0.113.9");
  });

  test("without the table (before its migration) a client still books", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      failure = { table: "public_holds", kind: "insert" };
      expect((await confirmFrom("203.0.113.9", 1)).kind).toBe("created");
    } finally {
      console.error = quiet;
    }
  });
});
