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
import { fakeBookingsDb, type FakeTables, type Row } from "./fake-bookings-db";
import { argsOf, type Query } from "@/lib/campaigns/fake-db";

/**
 * The expiry of unpaid web bookings, run for real with the database replaced:
 * the half hour runs from the last time the payment was opened, so a client
 * at the bank does not lose her hour, and nothing is released when that
 * history cannot be read.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const NOW = new Date("2026-12-01T12:00:00Z");
const minutesAgo = (m: number) =>
  new Date(NOW.getTime() - m * 60_000).toISOString();

let tables: FakeTables;
let eventsFail = false;
/** How many reads of the history failed, counting from 1: a test asks for the n-th to fail. */
let failNthHistoryRead: number | null = null;
let historyReads = 0;
/** The read of the released bookings' history (by summary) fails. */
let releasedFail = false;
/** The read of the address's later bookings fails. */
let laterFail = false;
/** Called before each read of the history: a test can change it as another writer would. */
let beforeHistoryRead:
  ((q: { chain?: { name: string; args: unknown[] }[] }) => void) | null = null;
let log: Query[] = [];
/** The «payment not completed» emails asked for, and each booking's status at that moment. */
let emailed: { id: string; statuses: (string | undefined)[] }[] = [];
let emailFails = false;
/** The history lines the runner wrote. */
let recorded: Record<string, unknown>[] = [];

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  propagate: { ...(await import("@/lib/calendar-propagate")) },
  incomplete: { ...(await import("./payment-incomplete")) },
};
let expireUnpaidBookings: typeof import("./run-expire-unpaid").expireUnpaidBookings;
let EMAIL_BUDGET_MS: number;
let EXPIRED_SUMMARY: string;
let PAY_LINK_EXPIRED_SUMMARY: string;
let RELEASE_SUMMARY: string;

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const built = fakeBookingsDb(tables, {
        fail: (q) => {
          const chain = q.chain ?? [];
          if (q.table === "bookings" && argsOf(chain, "ilike")) {
            return laterFail;
          }
          if (q.table !== "booking_events") return false;
          beforeHistoryRead?.(q);
          if (argsOf(chain, "gte")) return releasedFail;
          historyReads += 1;
          return eventsFail || historyReads === failNthHistoryRead;
        },
      });
      log = built.log;
      return { database: built.db };
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (entry: Record<string, unknown>) => {
      recorded.push(entry);
    },
  }));
  mock.module("@/lib/calendar-propagate", () => ({
    ...real.propagate,
    removeBookingFromCalendars: async () => {},
  }));
  // The client's email is its own module, run for real in
  // `payment-incomplete.test.ts`; here, only who is written to and when.
  mock.module("@/lib/bookings/payment-incomplete", () => ({
    ...real.incomplete,
    notifyPaymentIncomplete: async (id: string) => {
      emailed.push({
        id,
        statuses: tables.bookings.map((b) => b.status as string | undefined),
      });
      if (emailFails) throw new Error("mailer down");
      return "sent";
    },
  }));
  ({
    expireUnpaidBookings,
    EMAIL_BUDGET_MS,
    EXPIRED_SUMMARY,
    PAY_LINK_EXPIRED_SUMMARY,
  } = await import("./run-expire-unpaid"));
  ({ RELEASE_SUMMARY } = await import("./release-abandoned"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/lib/calendar-propagate", () => real.propagate);
  mock.module("@/lib/bookings/payment-incomplete", () => real.incomplete);
});

const web = (id: string, createdMinutesAgo: number): Row => ({
  id,
  status: "pending",
  payment_status: "pending",
  payment_mode: "full",
  created_by_role: "anonymous",
  created_at: minutesAgo(createdMinutesAgo),
});

beforeEach(() => {
  eventsFail = false;
  failNthHistoryRead = null;
  historyReads = 0;
  releasedFail = false;
  laterFail = false;
  log = [];
  emailed = [];
  emailFails = false;
  recorded = [];
  tables = {
    bookings: [web("at-the-bank", 40), web("abandoned", 40)],
    service_tiers: [],
    staff_tiers: [],
    contacts: [],
    service_settings: [],
    booking_events: [
      {
        booking_id: "at-the-bank",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(10),
      },
      {
        booking_id: "abandoned",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(35),
      },
    ],
  };
});

describe("expireUnpaidBookings", () => {
  test("a booking whose payment was opened ten minutes ago keeps its hour; one left at the bank half an hour ago does not", async () => {
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: ["abandoned"] });
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("with no checkout at all, its own age decides", async () => {
    tables.booking_events = [];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([
      "at-the-bank",
      "abandoned",
    ]);
  });

  test("a history that cannot be read releases nothing this time", async () => {
    eventsFail = true;
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
    expect(tables.bookings.every((b) => b.status === "pending")).toBe(true);
  });

  test("a booking the last step made 5 minutes ago keeps its hour though its draft is 40 minutes old and no payment was ever opened", async () => {
    tables.bookings = [web("just-promoted", 40), web("promoted-long-ago", 40)];
    tables.booking_events = [
      {
        booking_id: "just-promoted",
        channel: "system",
        event: "created",
        created_at: minutesAgo(5),
      },
      {
        booking_id: "promoted-long-ago",
        channel: "system",
        event: "created",
        created_at: minutesAgo(35),
      },
    ];
    expect(await expireUnpaidBookings(NOW)).toEqual({
      expired: ["promoted-long-ago"],
    });
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("the later of the promotion and the last payment opened decides", async () => {
    tables.bookings = [web("a", 90), web("b", 90)];
    tables.booking_events = [
      // a: promoted 5 minutes ago, payment opened 60 minutes ago.
      {
        booking_id: "a",
        channel: "system",
        event: "created",
        created_at: minutesAgo(5),
      },
      {
        booking_id: "a",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(60),
      },
      // b: promoted 60 minutes ago, payment opened 5 minutes ago.
      {
        booking_id: "b",
        channel: "system",
        event: "created",
        created_at: minutesAgo(60),
      },
      {
        booking_id: "b",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(5),
      },
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([]);
  });

  test("only the system's `created` entry counts as a promotion: other entries of the history do not keep a booking alive", async () => {
    tables.bookings = [web("c", 40)];
    tables.booking_events = [
      // A `created` entry in another channel, and another event of the
      // system's, both recent: neither is the booking being made.
      {
        booking_id: "c",
        channel: "email",
        event: "created",
        created_at: minutesAgo(2),
      },
      {
        booking_id: "c",
        channel: "system",
        event: "edited",
        created_at: minutesAgo(2),
      },
      // And one of ANOTHER booking.
      {
        booking_id: "other",
        channel: "system",
        event: "created",
        created_at: minutesAgo(1),
      },
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual(["c"]);
  });

  describe("the «payment not completed» email", () => {
    test("each booking this run released gets one, the one still at the bank none", async () => {
      await expireUnpaidBookings(NOW);
      expect(emailed.map((e) => e.id)).toEqual(["abandoned"]);
    });

    test("they go out only once every release of the run is written", async () => {
      tables.booking_events = [];
      await expireUnpaidBookings(NOW);
      expect(emailed.map((e) => e.id)).toEqual(["at-the-bank", "abandoned"]);
      for (const { statuses } of emailed) {
        expect(statuses).toEqual(["cancelled", "cancelled"]);
      }
    });

    test("a mailer that throws costs neither the releases nor the next email", async () => {
      tables.booking_events = [];
      emailFails = true;
      const error = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect((await expireUnpaidBookings(NOW)).expired).toEqual([
          "at-the-bank",
          "abandoned",
        ]);
      } finally {
        error.mockRestore();
      }
      expect(emailed.map((e) => e.id)).toEqual(["at-the-bank", "abandoned"]);
      expect(tables.bookings.every((b) => b.status === "cancelled")).toBe(true);
    });

    test("nothing released, nothing sent: a history that cannot be read", async () => {
      eventsFail = true;
      await expireUnpaidBookings(NOW);
      expect(emailed).toEqual([]);
    });

    test("past the time budget, no new email is begun; the releases stand and what was left is logged", async () => {
      tables.booking_events = [];
      const sent: string[] = [];
      const logged: string[] = [];
      const error = spyOn(console, "error").mockImplementation((...args) => {
        logged.push(args.map(String).join(" "));
      });
      let calls = 0;
      try {
        const { expired } = await expireUnpaidBookings(NOW, {
          notify: async (id) => {
            sent.push(id);
          },
          // The first email is in time; the budget is spent before the second.
          elapsedMs: () => (calls++ === 0 ? 0 : EMAIL_BUDGET_MS + 1),
        });
        expect(expired).toEqual(["at-the-bank", "abandoned"]);
      } finally {
        error.mockRestore();
      }
      expect(sent).toEqual(["at-the-bank"]);
      expect(logged.some((line) => line.includes("abandoned"))).toBe(true);
      expect(tables.bookings.every((b) => b.status === "cancelled")).toBe(true);
    });
  });

  describe("a booking let go at the bank («Cancelar», or «Empezar de nuevo»)", () => {
    /** Released by `releaseAbandonedBooking` that many minutes ago. */
    const letGo = (id: string, releasedMinutesAgo: number, extra: Row = {}) => {
      tables.bookings.push({
        ...web(id, releasedMinutesAgo + 5),
        status: "cancelled",
        payment_status: "failed",
        email: "ana@example.com",
        ...extra,
      });
      (tables.booking_events ??= []).push({
        booking_id: id,
        channel: "system",
        event: "cancelled",
        summary: RELEASE_SUMMARY,
        created_at: minutesAgo(releasedMinutesAgo),
      });
    };
    /** Another booking of hers, made that many minutes ago. */
    const later = (id: string, createdMinutesAgo: number, extra: Row = {}) => {
      tables.bookings.push({
        ...web(id, createdMinutesAgo),
        status: "confirmed",
        payment_status: "paid",
        email: "ana@example.com",
        ...extra,
      });
    };

    beforeEach(() => {
      // Nothing waiting at the bank: only what each test lets go.
      tables.bookings = [];
      tables.booking_events = [];
    });

    test("released at once, written to half an hour later: 40 minutes ago yes, 10 minutes ago not yet", async () => {
      letGo("forty", 40);
      letGo("ten", 10, { email: "bea@example.com" });
      expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
      expect(emailed.map((e) => e.id)).toEqual(["forty"]);
    });

    test("one let go more than six hours ago gets none (no late email after a stop or a deploy)", async () => {
      letGo("seven-hours", 7 * 60, { email: "bea@example.com" });
      letGo("five-hours", 5 * 60);
      await expireUnpaidBookings(NOW);
      expect(emailed.map((e) => e.id)).toEqual(["five-hours"]);
    });

    test("she booked again since (paid, at the bank, let go in its turn, or by the team): none for this one", async () => {
      for (const [n, extra] of [
        [1, {}],
        [2, { status: "pending", payment_status: "pending" }],
        [3, { status: "cancelled", payment_status: "failed" }],
        [4, { created_by_role: "staff", payment_mode: null }],
      ] as const) {
        tables.bookings = [];
        tables.booking_events = [];
        emailed = [];
        letGo(`first-${n}`, 40);
        later(`again-${n}`, 20, extra);
        await expireUnpaidBookings(NOW);
        expect(emailed.map((e) => e.id)).toEqual([]);
      }
    });

    test("a booking she made BEFORE it, a draft begun since, or another address's booking does not stop it", async () => {
      letGo("first", 40);
      later("older", 120);
      later("draft-since", 20, { status: "draft", payment_status: null });
      later("someone-else", 20, { email: "bea@example.com" });
      await expireUnpaidBookings(NOW);
      expect(emailed.map((e) => e.id)).toEqual(["first"]);
    });

    test("her address is the same address written another way: upper case and spaces", async () => {
      letGo("first", 40);
      later("again", 20, { email: "  ANA@Example.com " });
      await expireUnpaidBookings(NOW);
      expect(emailed).toEqual([]);
    });

    test("an address with ILIKE's wildcards in it is matched as written", async () => {
      letGo("first", 40, { email: "ana_b@example.com" });
      later("lookalike", 20, { email: "anaxb@example.com" });
      await expireUnpaidBookings(NOW);
      expect(emailed.map((e) => e.id)).toEqual(["first"]);
    });

    test("one that is no longer released, holds money, or was not made on the website gets none", async () => {
      letGo("revived", 40, { status: "confirmed", payment_status: "paid" });
      letGo("paid-but-cancelled", 40, { payment_status: "paid" });
      letGo("desk", 40, { created_by_role: "staff" });
      letGo("no-online-payment", 40, { payment_mode: null });
      await expireUnpaidBookings(NOW);
      expect(emailed).toEqual([]);
    });

    test("her later bookings cannot be read: nothing this time, and the next run asks again", async () => {
      letGo("first", 40);
      laterFail = true;
      await expireUnpaidBookings(NOW);
      expect(emailed).toEqual([]);
      laterFail = false;
      await expireUnpaidBookings(new Date(NOW.getTime() + 15 * 60_000));
      expect(emailed.map((e) => e.id)).toEqual(["first"]);
    });

    test("the released bookings cannot be read: the releases of the run and their emails still go", async () => {
      tables.bookings = [web("abandoned", 40)];
      letGo("first", 40);
      releasedFail = true;
      const error = spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(await expireUnpaidBookings(NOW)).toEqual({
          expired: ["abandoned"],
        });
      } finally {
        error.mockRestore();
      }
      expect(emailed.map((e) => e.id)).toEqual(["abandoned"]);
    });
  });

  describe("a booking this cron released on an earlier run", () => {
    test("is handed on again, so an email that was not begun (out of time, a check unread) is taken up; the sender writes to a booking once", async () => {
      tables.bookings = [
        {
          ...web("released-earlier", 60),
          status: "cancelled",
          email: "ana@example.com",
        },
      ];
      tables.booking_events = [
        {
          booking_id: "released-earlier",
          channel: "system",
          event: "cancelled",
          summary: EXPIRED_SUMMARY,
          created_at: minutesAgo(15),
        },
      ];
      await expireUnpaidBookings(NOW);
      expect(emailed.map((e) => e.id)).toEqual(["released-earlier"]);
    });

    test("a booking released now whose address booked again since gets none: she paid with the other one", async () => {
      tables.bookings = [
        { ...web("abandoned", 40), email: "ana@example.com" },
        {
          ...web("paid-since", 20),
          status: "confirmed",
          payment_status: "paid",
          email: "ana@example.com",
        },
      ];
      tables.booking_events = [];
      expect((await expireUnpaidBookings(NOW)).expired).toEqual(["abandoned"]);
      expect(emailed).toEqual([]);
    });
  });

  describe("many bookings waiting unpaid: their ids do not fit in one request", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, n) =>
        web(`b-${String(n).padStart(3, "0")}`, 90),
      );
    const asked = (query: Query) =>
      (argsOf(query.chain, "in")?.[1] ?? []) as string[];
    // The release's own reads (checkout and promotion), not the later read of
    // the released bookings owed an email.
    const historyQueries = () =>
      log.filter(
        (q) => q.table === "booking_events" && !argsOf(q.chain, "gte"),
      );

    test("450 of them read their history in 5 requests of at most 100 ids, and each decision is its own", async () => {
      tables.bookings = many(450);
      // One in each chunk had its payment opened ten minutes ago: it keeps its hour.
      const keeping = ["b-010", "b-150", "b-250", "b-399", "b-449"];
      tables.booking_events = keeping.map((id) => ({
        booking_id: id,
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(10),
      }));
      const { expired } = await expireUnpaidBookings(NOW);
      const reads = historyQueries();
      expect(reads).toHaveLength(5);
      expect(reads.map((q) => asked(q).length)).toEqual([
        100, 100, 100, 100, 50,
      ]);
      expect(expired).toHaveLength(445);
      for (const id of keeping) expect(expired).not.toContain(id);
      // One email for each, and none for the five that keep their hour.
      expect(emailed.map((e) => e.id)).toEqual(expired);
      expect(
        tables.bookings.filter((b) => b.status === "pending").map((b) => b.id),
      ).toEqual(keeping);
    });

    test("a few bookings are ONE read of the history, as before", async () => {
      tables.bookings = many(3);
      tables.booking_events = [];
      await expireUnpaidBookings(NOW);
      expect(historyQueries()).toHaveLength(1);
      expect(asked(historyQueries()[0]!)).toEqual(["b-000", "b-001", "b-002"]);
    });

    test("a chunk of the history that cannot be read releases NOTHING, not even the bookings of the chunks that were read", async () => {
      tables.bookings = many(450);
      tables.booking_events = [];
      failNthHistoryRead = 3;
      expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
      expect(tables.bookings.every((b) => b.status === "pending")).toBe(true);
    });
  });
});

describe("bookings the team made «pendiente de pago» with a payment link", () => {
  const hoursFromNow = (h: number) =>
    new Date(NOW.getTime() + h * 3_600_000).toISOString();

  /** A booking made at the desk, pending and unpaid; `none` is its mode until the client opens the bank. */
  const desk = (id: string, over: Row = {}): Row => ({
    id,
    status: "pending",
    payment_status: "pending",
    payment_mode: "none",
    created_by_role: "staff",
    created_at: minutesAgo(60 * 30),
    ...over,
  });
  const link = (id: string, expiresAt: string): Row => ({
    booking_id: id,
    channel: "payment",
    event: "payment_link",
    created_at: minutesAgo(60 * 25),
    payload: { expiresAt },
  });
  const checkout = (id: string, createdAt: string): Row => ({
    booking_id: id,
    channel: "payment",
    event: "checkout",
    created_at: createdAt,
  });

  beforeEach(() => {
    tables.bookings = [];
    tables.booking_events = [];
    beforeHistoryRead = null;
  });

  test("a NEW link made while the cron runs keeps the booking: its history is read again right before the release", async () => {
    tables.bookings = [desk("renewed")];
    tables.booking_events = [link("renewed", hoursFromNow(-1))];
    let renewed = false;
    beforeHistoryRead = (q) => {
      // The second read is the one for THIS booking alone, right before its
      // release: «Generar enlace nuevo» landed in between.
      const chain = q.chain ?? [];
      if (!renewed && argsOf(chain, "eq")?.[0] === "booking_id") {
        renewed = true;
        tables.booking_events!.push(link("renewed", hoursFromNow(23)));
      }
    };
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([]);
    expect(tables.bookings[0]!.status).toBe("pending");
  });

  test("released when its link ran out unpaid: cancelled, in its own words, and nobody is emailed", async () => {
    tables.bookings = [desk("ran-out")];
    tables.booking_events = [link("ran-out", hoursFromNow(-1))];
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: ["ran-out"] });
    expect(tables.bookings[0]!.status).toBe("cancelled");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      bookingId: "ran-out",
      channel: "system",
      event: "cancelled",
      actorRole: "system",
      summary: PAY_LINK_EXPIRED_SUMMARY,
    });
    expect(emailed).toEqual([]);
  });

  test("its summary is not the web's, which finds the bookings owed an email", () => {
    expect(PAY_LINK_EXPIRED_SUMMARY).not.toBe(EXPIRED_SUMMARY);
    expect(PAY_LINK_EXPIRED_SUMMARY).not.toBe(RELEASE_SUMMARY);
  });

  test("kept while the link works, and for the instant it expires", async () => {
    tables.bookings = [desk("fresh"), desk("on-the-dot")];
    tables.booking_events = [
      link("fresh", hoursFromNow(5)),
      link("on-the-dot", NOW.toISOString()),
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual(["on-the-dot"]);
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("a session brought forward after its link was made is released once it has begun, not at the old link's expiry", async () => {
    const day = (offsetDays: number) =>
      new Date(NOW.getTime() + offsetDays * 86_400_000)
        .toISOString()
        .slice(0, 10);
    tables.bookings = [
      desk("moved-earlier", { date: day(-1), time: "10:00" }),
      desk("still-ahead", { date: day(3), time: "10:00" }),
    ];
    tables.booking_events = [
      link("moved-earlier", hoursFromNow(5)),
      link("still-ahead", hoursFromNow(5)),
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([
      "moved-earlier",
    ]);
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "cancelled",
      "pending",
    ]);
  });

  test("the latest link decides: a new one extends the hold", async () => {
    tables.bookings = [desk("renewed")];
    tables.booking_events = [
      link("renewed", hoursFromNow(-30)),
      link("renewed", hoursFromNow(3)),
    ];
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
    expect(tables.bookings[0]!.status).toBe("pending");
  });

  test("a client who opened the bank's page near the end gets half an hour after it", async () => {
    tables.bookings = [desk("at-the-bank"), desk("left-the-bank")];
    tables.booking_events = [
      link("at-the-bank", hoursFromNow(-0.2)),
      checkout("at-the-bank", minutesAgo(10)),
      link("left-the-bank", hoursFromNow(-2)),
      checkout("left-the-bank", minutesAgo(45)),
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([
      "left-the-bank",
    ]);
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("a desk booking with NO link is never touched, however old", async () => {
    tables.bookings = [
      desk("no-link", { created_at: minutesAgo(60 * 24 * 40) }),
    ];
    tables.booking_events = [checkout("no-link", minutesAgo(60 * 24 * 40))];
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
    expect(tables.bookings[0]!.status).toBe("pending");
  });

  test("nothing that is paid or confirmed, and no web booking, is released by a link", async () => {
    tables.bookings = [
      desk("paid", { payment_status: "paid" }),
      desk("confirmed", { status: "confirmed" }),
      desk("web", { created_by_role: "anonymous", payment_mode: "none" }),
    ];
    tables.booking_events = [
      link("paid", hoursFromNow(-5)),
      link("confirmed", hoursFromNow(-5)),
      link("web", hoursFromNow(-5)),
    ];
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "confirmed",
      "pending",
    ]);
  });

  test("a failed payment (retry allowed) is still released by its deadline", async () => {
    tables.bookings = [desk("failed", { payment_status: "failed" })];
    tables.booking_events = [link("failed", hoursFromNow(-1))];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual(["failed"]);
  });

  test("a history that cannot be read releases nothing this time", async () => {
    tables.bookings = [desk("ran-out")];
    tables.booking_events = [link("ran-out", hoursFromNow(-1))];
    eventsFail = true;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
    quiet.mockRestore();
    expect(tables.bookings[0]!.status).toBe("pending");
    expect(recorded).toEqual([]);
  });

  test("the write repeats the guard, so a payment that lands in between is not cancelled", async () => {
    tables.bookings = [desk("ran-out")];
    tables.booking_events = [link("ran-out", hoursFromNow(-1))];
    await expireUnpaidBookings(NOW);
    const update = log.find(
      (q) => q.table === "bookings" && q.chain.some((s) => s.name === "update"),
    )!;
    expect(argsOf(update.chain, "eq")).toEqual(["id", "ran-out"]);
    const eqs = update.chain
      .filter((s) => s.name === "eq")
      .map((s) => s.args.join("="));
    expect(eqs).toContain("status=pending");
    expect(argsOf(update.chain, "in")).toEqual([
      "payment_status",
      ["pending", "failed"],
    ]);
  });
});
