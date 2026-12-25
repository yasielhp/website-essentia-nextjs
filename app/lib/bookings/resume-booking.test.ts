import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bookableServices } from "@/data/services-data";
import { chainDb, type Query, type Step } from "@/lib/campaigns/fake-db";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { notesOf } from "./booking-notes";
import {
  RESUME_LIMIT,
  resumeBookingCore,
  type ResumeDeps,
} from "./resume-booking";
import { RESUME_TOKEN_TTL_MS, resumeTokenFor } from "./resume-token";

/**
 * The link of the «payment not completed» email, answered by the real core
 * with the database replaced (an answer per table). It answers only for a web
 * booking released because its payment never arrived, with only what the form
 * needs, and writes nothing.
 */

const BOOKING = "0f8b6c1e-3d2a-4b5c-9e7f-1a2b3c4d5e6f";
const TIER = "11111111-1111-4111-8111-111111111111";
const STAFF = "33333333-3333-4333-8333-333333333333";
const COUPON = "44444444-4444-4444-8444-444444444444";
const SERVICE = bookableServices[0]!.id;
const NOW = new Date("2026-12-06T12:00:00Z");

const saved = process.env.BOOKING_CLAIM_SECRET;
beforeAll(() => {
  process.env.BOOKING_CLAIM_SECRET = "test-resume-secret";
});
afterAll(() => {
  if (saved === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved;
});

let booking: Record<string, unknown> | null;
let tier: Record<string, unknown> | null;
/** The service's row of `service_settings`: its two switches. */
let service: Record<string, unknown> | null;
let serviceError: unknown;
/** Whether the table has the `visible` column yet (migration 20261207). */
let hasVisibleColumn: boolean;
let couponRow: { coupon_id: string | null } | null;
let couponError: unknown;
let coupon: Record<string, unknown> | null;
let profile: Record<string, unknown> | null;
let log: Query[];
let hang = false;

const respond = (table: string, chain: Step[]) => {
  if (hang) return new Promise(() => {});
  const select = String(chain.find((s) => s.name === "select")?.args[0] ?? "");
  switch (table) {
    case "bookings":
      return select === "coupon_id"
        ? { data: couponRow, error: couponError }
        : { data: booking, error: null };
    case "service_tiers":
      return { data: tier, error: null };
    case "service_settings":
      if (serviceError) return { data: null, error: serviceError };
      if (/\bvisible\b/.test(select) && !hasVisibleColumn) {
        return {
          data: null,
          error: {
            code: "42703",
            message: "column service_settings.visible does not exist",
          },
        };
      }
      return { data: service, error: null };
    case "coupons":
      return { data: coupon, error: null };
    case "profiles":
      return { data: profile, error: null };
    default:
      return { data: null, error: null };
  }
};

function deps(over: Partial<ResumeDeps> = {}): ResumeDeps {
  const made = chainDb(respond);
  log = made.log;
  return {
    db: made.db,
    brake: createRateLimiter(RESUME_LIMIT),
    now: () => NOW,
    visitor: { claims: null, ip: "203.0.113.7" },
    ...over,
  };
}

const token = (at: Date = NOW, id = BOOKING) => resumeTokenFor(id, at);

beforeEach(() => {
  hang = false;
  booking = {
    status: "cancelled",
    payment_status: "pending",
    amount_paid_eur: null,
    created_by_role: "anonymous",
    service_id: SERVICE,
    tier_id: TIER,
    staff_id: STAFF,
    date: "2099-08-20",
    time: "10:30:00",
    first_name: "Ana",
    last_name: "García",
    email: "ana@example.com",
    phone: "+34600000000",
    notes: notesOf("Rodilla izquierda"),
  };
  tier = {
    id: TIER,
    service_id: SERVICE,
    label: "Sesión individual",
    duration_minutes: 60,
    price_eur: 72,
    price_center_eur: "80.00",
    active: true,
  };
  service = { id: SERVICE, active: true, visible: true };
  serviceError = null;
  hasVisibleColumn = true;
  couponRow = { coupon_id: null };
  couponError = null;
  coupon = null;
  profile = { full_name: "Marta Pérez", first_name: "Marta", last_name: null };
});

describe("a booking released because its payment never arrived", () => {
  test("comes back with what the form needs, and nothing else", async () => {
    const answer = await resumeBookingCore({ token: token() }, deps());
    expect(answer).toEqual({
      ok: true,
      booking: {
        serviceId: SERVICE,
        tierId: TIER,
        tierLabel: "Sesión individual",
        duration: "60 min",
        // The prices the session-type step hands the form: the centre's, and
        // the online one.
        price: 80,
        priceOnline: 72,
        staffId: STAFF,
        staffName: "Marta Pérez",
        date: "2099-08-20",
        time: "10:30",
        hourPassed: false,
        firstName: "Ana",
        lastName: "García",
        email: "ana@example.com",
        phone: "+34600000000",
        // Her words, without the payment line the server put before them.
        notes: "Rodilla izquierda",
        couponCode: null,
      },
    });
  });

  test("a booking made by a signed-in client is resumed the same way", async () => {
    booking = { ...booking, created_by_role: "client" };
    expect((await resumeBookingCore({ token: token() }, deps())).ok).toBe(true);
  });

  test("a card refused (payment `failed`) is resumed too", async () => {
    booking = { ...booking, payment_status: "failed" };
    expect((await resumeBookingCore({ token: token() }, deps())).ok).toBe(true);
  });

  test("the coupon it carried comes back as its code", async () => {
    couponRow = { coupon_id: COUPON };
    coupon = { code: "BIENVENIDA10" };
    const answer = await resumeBookingCore({ token: token() }, deps());
    expect(answer.ok && answer.booking.couponCode).toBe("BIENVENIDA10");
  });

  test("a coupon that cannot be read costs the code and nothing else", async () => {
    couponError = { code: "42703", message: "column coupon_id does not exist" };
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const answer = await resumeBookingCore({ token: token() }, deps());
      expect(answer.ok).toBe(true);
      expect(answer.ok && answer.booking.couponCode).toBeNull();
    } finally {
      error.mockRestore();
    }
  });

  test("an hour already past (Canary time) is said, so the form sends her to the calendar", async () => {
    booking = { ...booking, date: "2026-12-06", time: "11:00" };
    const answer = await resumeBookingCore({ token: token() }, deps());
    expect(answer.ok && answer.booking.hourPassed).toBe(true);
  });

  test("it writes nothing, and calls no function of the database", async () => {
    await resumeBookingCore({ token: token() }, deps());
    const writes = log.filter((q) =>
      q.chain.some((s) =>
        ["insert", "update", "upsert", "delete", "rpc"].includes(s.name),
      ),
    );
    expect(writes).toEqual([]);
    expect(log.map((q) => q.table)).toContain("bookings");
  });
});

describe("what is answered `{ ok: false }`, and only that", () => {
  test("a booking that is not one released unpaid: still waiting, paid, confirmed, a draft, or made at the desk", async () => {
    for (const over of [
      { status: "pending" },
      { status: "confirmed" },
      { status: "draft" },
      { status: "completed" },
      { payment_status: "paid" },
      { payment_status: "deposit_paid" },
      { payment_status: "refunded" },
      { amount_paid_eur: 20 },
      { amount_paid_eur: "0.50" },
      { created_by_role: "staff" },
      { created_by_role: "admin" },
      { created_by_role: "partner" },
      { created_by_role: null },
    ]) {
      booking = { ...booking, ...over };
      expect({
        over,
        answer: await resumeBookingCore({ token: token() }, deps()),
      }).toEqual({ over, answer: { ok: false } });
      beforeEachReset();
    }
  });

  test("a booking that is not there", async () => {
    booking = null;
    expect(await resumeBookingCore({ token: token() }, deps())).toEqual({
      ok: false,
    });
  });

  test("a session type switched off, of another service, or gone; a service the form does not offer", async () => {
    for (const change of [
      () => (tier = { ...tier, active: false }),
      () => (tier = { ...tier, bookable: false }),
      () => (tier = { ...tier, service_id: "another-service" }),
      () => (tier = null),
      () => (booking = { ...booking, service_id: "no-such-service" }),
      () => (booking = { ...booking, tier_id: null }),
    ]) {
      beforeEachReset();
      change();
      expect(await resumeBookingCore({ token: token() }, deps())).toEqual({
        ok: false,
      });
    }
  });

  test("a service that can no longer be booked from the website: not bookable, off the site, both, or with no row", async () => {
    for (const row of [
      { id: SERVICE, active: false, visible: true },
      { id: SERVICE, active: true, visible: false },
      { id: SERVICE, active: false, visible: false },
      null,
    ]) {
      beforeEachReset();
      service = row;
      expect({
        row,
        answer: await resumeBookingCore({ token: token() }, deps()),
      }).toEqual({ row, answer: { ok: false } });
    }
  });

  test("the switches are read from the database itself, by the service's id, and only read", async () => {
    await resumeBookingCore({ token: token() }, deps());
    const reads = log.filter((q) => q.table === "service_settings");
    expect(reads).toHaveLength(1);
    expect(reads[0]!.chain.map((s) => s.name)).toEqual([
      "select",
      "eq",
      "maybeSingle",
    ]);
    expect(reads[0]!.chain[0]!.args).toEqual(["id, active, visible"]);
    expect(reads[0]!.chain[1]!.args).toEqual(["id", SERVICE]);
  });

  test("a database without the `visible` column yet: asked again without it, and the booking is resumed", async () => {
    hasVisibleColumn = false;
    service = { id: SERVICE, active: true };
    expect((await resumeBookingCore({ token: token() }, deps())).ok).toBe(true);
    expect(
      log
        .filter((q) => q.table === "service_settings")
        .map((q) => q.chain[0]!.args[0]),
    ).toEqual(["id, active, visible", "id, active"]);

    // «Se puede reservar» is the column that was already there: it counts.
    service = { id: SERVICE, active: false };
    expect(await resumeBookingCore({ token: token() }, deps())).toEqual({
      ok: false,
    });
  });

  test("switches that cannot be read resume nothing", async () => {
    serviceError = { message: "boom" };
    expect(await resumeBookingCore({ token: token() }, deps())).toEqual({
      ok: false,
    });
  });

  test("an expired token and a tampered one, refused before anything is read", async () => {
    const expired = token(new Date(NOW.getTime() - RESUME_TOKEN_TTL_MS - 1));
    const d = deps();
    expect(await resumeBookingCore({ token: expired }, d)).toEqual({
      ok: false,
    });
    expect(
      await resumeBookingCore({ token: `${token().slice(0, -2)}xx` }, d),
    ).toEqual({ ok: false });
    expect(log).toEqual([]);
  });

  test("anything but `{ token }`: another key, another type, too long, nothing", async () => {
    for (const input of [
      { token: token(), bookingId: BOOKING },
      { token: 42 },
      { token: "" },
      { token: "x".repeat(201) },
      {},
      null,
      "token",
      [token()],
    ]) {
      expect(await resumeBookingCore(input, deps())).toEqual({ ok: false });
    }
  });

  test("past the brake, per caller: 20 in ten minutes", async () => {
    const d = deps();
    for (let i = 0; i < RESUME_LIMIT.max; i++) {
      expect((await resumeBookingCore({ token: token() }, d)).ok).toBe(true);
    }
    expect(await resumeBookingCore({ token: token() }, d)).toEqual({
      ok: false,
    });
    // Another caller is not held up by her.
    expect(
      (
        await resumeBookingCore(
          { token: token() },
          { ...d, visitor: { claims: null, ip: "198.51.100.9" } },
        )
      ).ok,
    ).toBe(true);
  });

  test("a database that does not answer: the deadline answers for it", async () => {
    hang = true;
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const started = Date.now();
      expect(
        await resumeBookingCore({ token: token() }, deps({ deadlineMs: 20 })),
      ).toEqual({ ok: false });
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      error.mockRestore();
    }
  });
});

describe("the door", () => {
  test("a public server action that passes the visitor and nothing else to the core", () => {
    const door = readFileSync(
      join(import.meta.dir, "..", "..", "actions", "booking-resume.ts"),
      "utf8",
    );
    expect(door.trimStart().startsWith('"use server";')).toBe(true);
    expect(door).toContain(
      "return resumeBookingCore(input, { visitor: await readVisitor() });",
    );
    // A "use server" module exports async functions only: no type, no value.
    const exports = [...door.matchAll(/^export\s+(\S+)\s+(\S+)/gm)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(exports).toEqual(["async function"]);
  });
});

/** The scenario of `beforeEach`, again, inside one test. */
function beforeEachReset() {
  booking = {
    status: "cancelled",
    payment_status: "pending",
    amount_paid_eur: null,
    created_by_role: "anonymous",
    service_id: SERVICE,
    tier_id: TIER,
    staff_id: STAFF,
    date: "2099-08-20",
    time: "10:30:00",
    first_name: "Ana",
    last_name: "García",
    email: "ana@example.com",
    phone: "+34600000000",
    notes: notesOf("Rodilla izquierda"),
  };
  tier = {
    id: TIER,
    service_id: SERVICE,
    label: "Sesión individual",
    duration_minutes: 60,
    price_eur: 72,
    price_center_eur: "80.00",
    active: true,
  };
  service = { id: SERVICE, active: true, visible: true };
  serviceError = null;
  hasVisibleColumn = true;
}

describe("a session type that advertises another length", () => {
  test("carries the reserved one for the calendar and the advertised one to show", async () => {
    beforeEachReset();
    tier = { ...tier, duration_minutes: 150, announced_minutes: 120 };
    const answer = await resumeBookingCore({ token: token() }, deps());
    expect(answer.ok && answer.booking.duration).toBe("150 min");
    expect(answer.ok && answer.booking.shownDuration).toBe("120 min");
  });
});
