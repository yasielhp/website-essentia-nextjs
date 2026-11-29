import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import type { BookingEventInput } from "@/lib/booking-events/types";
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "@/lib/coupons/fake-coupon-admin-db";
import type { Step } from "@/lib/campaigns/fake-db";
import { withClaim } from "./draft-claim";
import {
  RELEASE_DEADLINE_MS,
  RELEASE_LIMIT,
  RELEASE_SUMMARY,
  releaseAbandonedCore,
  releaseSchema,
  type ReleaseDeps,
} from "./release-abandoned";

/**
 * `releaseAbandonedBooking` run for real over `fakeAdminDb`, which KEEPS what is
 * written, so the tests look at the table afterwards and not only at the shape
 * of a call. Nothing mocks a module: every dependency is handed in, which is
 * also how the code is built.
 */

// The claim cookie is signed with a server secret; the tests have no keys.
process.env.BOOKING_CLAIM_SECRET ??= "test-booking-claim-secret";

const MINE = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

/** A web booking left waiting for its payment, as the form leaves it. */
const pending = (extra: Row = {}): Row => ({
  id: MINE,
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: 0,
  ...extra,
});

type World = {
  tables: Tables;
  log: ReturnType<typeof fakeAdminDb>["log"];
  events: BookingEventInput[];
  calendars: string[];
  deps: ReleaseDeps;
  /** The chain of every update the booking table was sent. */
  updates: Step[][];
};

function world(
  booking: Row | null = pending(),
  options: {
    claims?: string | null;
    answer?: (
      table: string,
      kind: Kind,
      chain: Step[],
    ) => Answer | undefined | Promise<Answer | undefined>;
    deps?: ReleaseDeps;
  } = {},
): World {
  const tables: Tables = { bookings: booking ? [booking] : [] };
  const updates: Step[][] = [];
  const fake = fakeAdminDb(tables, {
    answer: async (table, kind, chain) => {
      if (table === "bookings" && kind === "update") updates.push(chain);
      return options.answer?.(table, kind, chain);
    },
  });
  const events: BookingEventInput[] = [];
  const calendars: string[] = [];
  const deps: ReleaseDeps = {
    db: fake.db as unknown as ReleaseDeps["db"],
    visitor: {
      claims:
        options.claims === undefined ? withClaim(null, MINE) : options.claims,
      ip: "203.0.113.5",
    },
    brake: createRateLimiter(RELEASE_LIMIT),
    recordEvent: async (event) => {
      events.push(event);
    },
    removeFromCalendars: async (id) => {
      calendars.push(id);
    },
    keepAlive: () => {},
    ...options.deps,
  };
  return {
    tables: fake.tables,
    log: fake.log,
    events,
    calendars,
    deps,
    updates,
  };
}

const release = (w: World, id: string = MINE) =>
  releaseAbandonedCore({ bookingId: id }, w.deps);

/** A call that changed nothing: the same shape, no write, no history. */
async function expectNoOp(w: World, id: string = MINE) {
  expect(await release(w, id)).toEqual({ released: false });
  expect(w.updates).toEqual([]);
  expect(w.events).toEqual([]);
  expect(w.calendars).toEqual([]);
}

describe("a booking left at the bank is released", () => {
  test("it is cancelled, with ONE history line in the system's channel, anonymous, and taken off the calendars", async () => {
    const w = world();
    expect(await release(w)).toEqual({ released: true });
    expect(w.tables.bookings![0]).toMatchObject({
      id: MINE,
      status: "cancelled",
      payment_status: "pending",
      amount_paid_eur: 0,
    });
    expect(w.events).toEqual([
      {
        bookingId: MINE,
        channel: "system",
        event: "cancelled",
        actorRole: "anonymous",
        summary: RELEASE_SUMMARY,
      },
    ]);
    expect(RELEASE_SUMMARY).toBe(
      "Pago no completado: la reserva se libera para empezar de nuevo",
    );
    expect(w.calendars).toEqual([MINE]);
  });

  test("a payment that failed (`payment_status` failed) is released too", async () => {
    const w = world(pending({ payment_status: "failed" }));
    expect(await release(w)).toEqual({ released: true });
    expect(w.tables.bookings![0]!.status).toBe("cancelled");
  });

  test("the update is ONE, writes the status alone, and repeats the state it was decided on", async () => {
    const w = world();
    await release(w);
    expect(w.updates).toHaveLength(1);
    const chain = w.updates[0]!.map((s) => [s.name, ...s.args]);
    expect(chain).toEqual([
      ["update", { status: "cancelled" }],
      ["eq", "id", MINE],
      ["eq", "status", "pending"],
      ["in", "payment_status", ["pending", "failed"]],
      ["select", "id"],
    ]);
  });

  test("a second call (the page loaded twice, a retry) finds it cancelled: nothing more is written or said", async () => {
    const w = world();
    expect(await release(w)).toEqual({ released: true });
    w.events.length = 0;
    w.updates.length = 0;
    w.calendars.length = 0;
    await expectNoOp(w);
  });

  test("it takes the id in either case: the claim is of the id in lower case", async () => {
    const w = world();
    expect(await release(w, MINE.toUpperCase())).toEqual({ released: true });
  });

  test("a calendar that cannot be reached does not undo it: the hour is already free in the database", async () => {
    const w = world(pending(), {
      deps: {
        removeFromCalendars: async () => {
          throw new Error("google is down");
        },
      },
    });
    expect(await release(w)).toEqual({ released: true });
    expect(w.tables.bookings![0]!.status).toBe("cancelled");
    expect(w.events).toHaveLength(1);
  });
});

describe("every other state is a no-op, in the same shape", () => {
  test.each([
    ["confirmed", { status: "confirmed" }],
    [
      "paid",
      { status: "confirmed", payment_status: "paid", amount_paid_eur: 117 },
    ],
    ["pending but paid", { payment_status: "paid", amount_paid_eur: 117 }],
    ["deposit paid", { payment_status: "deposit_paid", amount_paid_eur: 50 }],
    ["refunded", { payment_status: "refunded", amount_paid_eur: 117 }],
    ["a draft", { status: "draft" }],
    ["cancelled", { status: "cancelled" }],
    ["completed", { status: "completed" }],
    [
      "money held while the payment still says pending",
      { amount_paid_eur: "12.50" },
    ],
    ["no payment state at all", { payment_status: null }],
    ["an unknown payment state", { payment_status: "disputed" }],
  ])("%s: nothing is written, said or removed", async (_, extra) => {
    const w = world(pending(extra as Row));
    await expectNoOp(w);
    // Untouched.
    expect(w.tables.bookings![0]).toMatchObject(extra as Row);
  });

  test("a booking that is not there", async () => {
    await expectNoOp(world(null));
  });

  test("a booking this browser holds no claim of: it is not even read", async () => {
    for (const claims of [
      null,
      "",
      "garbage",
      // A claim on ANOTHER booking, and a forged one for this.
      withClaim(null, OTHER),
      `${MINE}.0000000000000000`,
    ]) {
      const w = world(pending(), { claims });
      await expectNoOp(w);
      expect(w.log).toEqual([]);
      expect(w.tables.bookings![0]!.status).toBe("pending");
    }
  });

  test("an id that is not a booking's shape, or a request with another key, is refused before anything", async () => {
    const w = world();
    for (const raw of [
      null,
      undefined,
      "x",
      {},
      { bookingId: "not-a-uuid" },
      { bookingId: MINE, status: "cancelled" },
      { bookingId: MINE, force: true },
      { bookingId: [MINE] },
      { bookingId: 7 },
    ]) {
      expect(await releaseAbandonedCore(raw, w.deps)).toEqual({
        released: false,
      });
    }
    expect(w.log).toEqual([]);
    expect(releaseSchema.safeParse({ bookingId: MINE }).success).toBe(true);
  });

  test("the answer tells a stranger nothing: every no-op is the same bytes", async () => {
    const answers = [
      await release(world(null)),
      await release(world(pending({ status: "confirmed" }))),
      await release(world(pending(), { claims: null })),
      await release(world(pending({ payment_status: "paid" }))),
    ];
    expect(new Set(answers.map((a) => JSON.stringify(a)))).toEqual(
      new Set(['{"released":false}']),
    );
  });
});

describe("a payment that lands in between is never cancelled underneath her", () => {
  test("paid between the read and the write: the write matches nothing, and nothing is said", async () => {
    const w: World = world(pending(), {
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update") {
          Object.assign(w.tables.bookings![0]!, {
            payment_status: "paid",
            amount_paid_eur: 117,
          });
        }
        return undefined;
      },
    });
    expect(await release(w)).toEqual({ released: false });
    expect(w.tables.bookings![0]).toMatchObject({
      status: "pending",
      payment_status: "paid",
    });
    expect(w.events).toEqual([]);
    expect(w.calendars).toEqual([]);
  });

  test("a read or a write the database refuses is a no-op, never a throw", async () => {
    for (const refuse of ["select", "update"] as const) {
      const w = world(pending(), {
        answer: (table, kind) =>
          table === "bookings" && kind === refuse
            ? { data: null, error: { message: "boom", code: "57014" } }
            : undefined,
      });
      expect(await release(w)).toEqual({ released: false });
      expect(w.events).toEqual([]);
      expect(w.tables.bookings![0]!.status).toBe("pending");
    }
  });

  test("a database that throws answers the same, and says nothing of it", async () => {
    const w = world(pending(), {
      answer: () => {
        throw new Error("the database is on fire");
      },
    });
    await expect(release(w)).resolves.toEqual({ released: false });
  });
});

describe("the brake", () => {
  test("it is per caller: the eleventh call in ten minutes is refused before anything is read", async () => {
    const w = world();
    for (let i = 0; i < RELEASE_LIMIT.max; i++) {
      await release(w, OTHER);
    }
    w.log.length = 0;
    expect(await release(w)).toEqual({ released: false });
    expect(w.log).toEqual([]);
    expect(w.tables.bookings![0]!.status).toBe("pending");
  });

  test("another caller is not held by it", async () => {
    const w = world();
    for (let i = 0; i < RELEASE_LIMIT.max + 1; i++) await release(w, OTHER);
    const other = {
      ...w.deps,
      visitor: { ...w.deps.visitor!, ip: "198.51.100.9" },
    };
    expect(await releaseAbandonedCore({ bookingId: MINE }, other)).toEqual({
      released: true,
    });
  });

  test("without an address there is nobody to count: it goes through", async () => {
    const w = world(pending(), {
      deps: { visitor: { claims: withClaim(null, MINE), ip: null } },
    });
    expect(await release(w)).toEqual({ released: true });
  });
});

describe("it answers within its own deadline, and finishes what it began", () => {
  test("a read that never answers: answered at the deadline, nothing begun", async () => {
    const kept: Promise<unknown>[] = [];
    const w = world(pending(), {
      answer: () => new Promise<Answer>(() => {}),
      deps: { deadlineMs: 20, keepAlive: (p) => void kept.push(p) },
    });
    expect(await release(w)).toEqual({ released: false });
    expect(w.tables.bookings![0]!.status).toBe("pending");
    // No write was begun, so nothing is held open.
    expect(kept).toEqual([]);
  });

  test("a write that outlives the deadline is handed on to keep the function alive, and still lands", async () => {
    const kept: Promise<unknown>[] = [];
    let slow = 0;
    const w = world(pending(), {
      answer: async (table, kind) => {
        if (table === "bookings" && kind === "update") {
          slow++;
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        return undefined;
      },
      deps: {
        deadlineMs: 20,
        graceMs: 500,
        keepAlive: (p) => void kept.push(p),
      },
    });
    expect(await release(w)).toEqual({ released: false });
    expect(slow).toBe(1);
    expect(kept).toHaveLength(1);
    await kept[0];
    expect(w.tables.bookings![0]!.status).toBe("cancelled");
    expect(w.events).toHaveLength(1);
  });

  test("the default deadline is the page's queue, seconds not minutes", () => {
    expect(RELEASE_DEADLINE_MS).toBe(3000);
  });
});

describe("what the module may do, read from its source", () => {
  const SOURCE = readFileSync(
    join(import.meta.dir, "release-abandoned.ts"),
    "utf8",
  );
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  test("one update, of the status alone, by the claim and never by an id; nothing of coupons, prices, payments or deletes", () => {
    expect((code.match(/\.update\(/g) ?? []).length).toBe(1);
    expect(code).toMatch(/\.update\(\{ status: "cancelled" \}\)/);
    expect(code).toContain("holdsClaim(");
    expect(code).not.toContain("bookingAccess(");
    expect(code).not.toMatch(/\.delete\s*\(/);
    expect(code).not.toMatch(/\.rpc\(/);
    expect(code).not.toMatch(/coupon_id|coupon_redemptions/);
    // Never a price, an order or a payment: the patch is the status alone.
    expect(code).not.toMatch(
      /\.update\(\{[^}]*\b(price_eur|payment_mode|payment_status|amount_paid_eur|stripe_session_id)\b/,
    );
  });

  test("it is the server's: no browser client, no `use server` (the door is another module)", () => {
    expect(SOURCE).not.toMatch(/^\s*["']use (client|server)["']/m);
    expect(SOURCE).not.toMatch(/@\/lib\/insforge["']/);
  });

  test("the door is a module of actions: only async functions, the visitor and nothing else", () => {
    const door = readFileSync(
      join(import.meta.dir, "..", "..", "actions", "booking-release.ts"),
      "utf8",
    );
    expect(door.trimStart().startsWith('"use server"')).toBe(true);
    expect([...door.matchAll(/^export\s+(.*)$/gm)].map((m) => m[1])).toEqual([
      expect.stringMatching(/^async function releaseAbandonedBooking\(/),
    ]);
    expect(door).toMatch(
      /releaseAbandonedCore\(input, \{ visitor: await readVisitor\(\) \}\)/,
    );
  });
});
