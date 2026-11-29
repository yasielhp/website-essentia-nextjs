import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { argsOf, has } from "@/lib/campaigns/fake-db";
import { loadBuyerFacts } from "./facts";
import { fakeCouponDb, type CouponTables, type Row } from "./fake-coupon-db";

/**
 * Runs against `fakeCouponDb`, never the live database (which has the coupon
 * tables since 2026-11-28). The fake answers `eq`, `in`, `ilike` (real LIKE semantics, `_`
 * and `%` wildcards, backslash escapes), `order`, `range` and `maybeSingle`,
 * and refuses any other step, so a read built from something it does not
 * understand fails here.
 */

const ANA = "ana@x.com";
const ANA_ID = "6f1c2a3e-1111-4222-8333-444455556661";

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const contact = (extra: Row = {}): Row => ({
  id: ANA_ID,
  email: ANA,
  preferred_language: "es",
  newsletter_subscribed: true,
  newsletter_unsubscribed_at: null,
  ...extra,
});

let n = 0;
const booking = (extra: Row = {}): Row => ({
  id: `b-${String(++n).padStart(6, "0")}`,
  contact_id: null,
  email: ANA,
  service_id: "manual-therapies",
  date: "2026-10-01",
  status: "confirmed",
  ...extra,
});

const facts = async (
  tables: CouponTables,
  email = ANA,
  options: { excludeBookingId?: string | null } = {},
) => {
  const { db } = fakeCouponDb(tables);
  return loadBuyerFacts(email, { ...options, db });
};

const STRANGER = {
  contactId: null,
  facts: {
    language: null,
    newsletter: false,
    serviceIds: [],
    bookingsCount: 0,
    lastBookingDate: null,
  },
};

describe("loadBuyerFacts: who she is", () => {
  test("a stranger: no contact, no bookings", async () => {
    expect(await facts({ contacts: [], bookings: [] })).toEqual(STRANGER);
  });

  test("the contact gives her language and her subscription", async () => {
    expect(await facts({ contacts: [contact()], bookings: [] })).toEqual({
      contactId: ANA_ID,
      facts: { ...STRANGER.facts, language: "es", newsletter: true },
    });
  });

  test("a contact with no yes to the newsletter is not subscribed", async () => {
    for (const newsletter_subscribed of [false, null]) {
      const got = await facts({
        contacts: [contact({ newsletter_subscribed })],
      });
      expect(got).not.toBe("failed");
      if (got !== "failed") expect(got.facts.newsletter).toBe(false);
    }
  });

  test("an unsubscribed contact is not subscribed, whatever the flag says", async () => {
    const got = await facts({
      contacts: [
        contact({
          newsletter_subscribed: true,
          newsletter_unsubscribed_at: "2026-11-01T10:00:00Z",
        }),
      ],
    });
    expect(got).not.toBe("failed");
    if (got !== "failed") expect(got.facts.newsletter).toBe(false);
  });

  test("the address is matched normalised: case and spaces at the edges", async () => {
    const got = await facts(
      { contacts: [contact()], bookings: [] },
      "  ANA@X.com \n",
    );
    expect(got).toMatchObject({ contactId: ANA_ID });
  });

  test("a contact that only looks like her is not hers", async () => {
    const got = await facts({
      contacts: [
        contact({ id: "other-1", email: "mariana@x.com" }),
        contact({ id: "other-2", email: "ana@x.com.es" }),
      ],
    });
    expect(got).toEqual(STRANGER);
  });
});

describe("loadBuyerFacts: which bookings make her not new", () => {
  test("an abandoned draft, a pending and a cancelled booking leave her new", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [
        booking({ status: "draft" }),
        booking({ status: "pending" }),
        booking({ status: "cancelled" }),
        booking({ status: "no_show" }),
      ],
    });
    expect(got).toMatchObject({
      facts: { bookingsCount: 0, serviceIds: [], lastBookingDate: null },
    });
  });

  test("one confirmed booking makes her not new", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [booking({ status: "confirmed" })],
    });
    expect(got).toMatchObject({ facts: { bookingsCount: 1 } });
  });

  test("a completed booking counts too", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [booking({ status: "completed" })],
    });
    expect(got).toMatchObject({ facts: { bookingsCount: 1 } });
  });

  test("the booking being paid is ignored, so she can still be new at the payment step", async () => {
    const paying = booking({ status: "confirmed" });
    const got = await facts(
      { contacts: [contact()], bookings: [paying] },
      ANA,
      { excludeBookingId: paying.id as string },
    );
    expect(got).toMatchObject({
      facts: { bookingsCount: 0, serviceIds: [], lastBookingDate: null },
    });
  });

  test("only the excluded booking is ignored: another confirmed one still counts", async () => {
    const paying = booking({ status: "pending" });
    const earlier = booking({ status: "confirmed", date: "2026-09-01" });
    const got = await facts(
      { contacts: [contact()], bookings: [paying, earlier] },
      ANA,
      { excludeBookingId: paying.id as string },
    );
    expect(got).toMatchObject({
      facts: { bookingsCount: 1, lastBookingDate: "2026-09-01" },
    });
  });

  test("services, count and last date come from the counted rows only", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [
        booking({ service_id: "manual-therapies", date: "2026-03-10" }),
        booking({ service_id: "facial-therapies", date: "2026-08-02" }),
        booking({
          service_id: "manual-therapies",
          date: "2026-05-01",
          status: "completed",
        }),
        // None of these counts: not the count, not a service, not the date.
        booking({
          service_id: "intravenous-therapy",
          date: "2026-11-20",
          status: "pending",
        }),
        booking({
          service_id: "intravenous-therapy",
          date: "2026-11-21",
          status: "cancelled",
        }),
      ],
    });
    expect(got).toMatchObject({
      facts: {
        bookingsCount: 3,
        serviceIds: ["manual-therapies", "facial-therapies"],
        lastBookingDate: "2026-08-02",
      },
    });
  });

  test("a booking with no date still counts, and has no date", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [booking({ date: null })],
    });
    expect(got).toMatchObject({
      facts: { bookingsCount: 1, lastBookingDate: null },
    });
  });

  test("a date that carries a time is read as its day", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [booking({ date: "2026-08-02T00:00:00+00:00" })],
    });
    expect(got).toMatchObject({ facts: { lastBookingDate: "2026-08-02" } });
  });
});

describe("loadBuyerFacts: finding her bookings", () => {
  test("by the contact's id alone, whatever address the row carries", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [
        booking({ contact_id: ANA_ID, email: "someone-else@y.com" }),
        booking({ contact_id: ANA_ID, email: null }),
      ],
    });
    expect(got).toMatchObject({ facts: { bookingsCount: 2 } });
  });

  test("by address alone, in any case and with stray spaces", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [
        booking({ email: "ANA@X.COM" }),
        booking({ email: "Ana@x.com" }),
        booking({ email: " ana@x.com " }),
      ],
    });
    expect(got).toMatchObject({ facts: { bookingsCount: 3 } });
  });

  test("by address when she has no contact at all", async () => {
    const got = await facts({
      contacts: [],
      bookings: [booking({ email: "ANA@x.com" })],
    });
    expect(got).toEqual({
      contactId: null,
      facts: {
        ...STRANGER.facts,
        bookingsCount: 1,
        serviceIds: ["manual-therapies"],
        lastBookingDate: "2026-10-01",
      },
    });
  });

  test("a booking that has both her id and her address is counted once", async () => {
    const got = await facts({
      contacts: [contact()],
      bookings: [booking({ contact_id: ANA_ID })],
    });
    expect(got).toMatchObject({ facts: { bookingsCount: 1 } });
  });

  test("`_` is not a wildcard: a_b@x.com is not axb@x.com, in either direction", async () => {
    const tables = (buyerRow: Row) => ({
      contacts: [] as Row[],
      bookings: [buyerRow],
    });
    expect(
      await facts(tables(booking({ email: "axb@x.com" })), "a_b@x.com"),
    ).toEqual(STRANGER);
    expect(
      await facts(tables(booking({ email: "a_b@x.com" })), "axb@x.com"),
    ).toEqual(STRANGER);
    // And the literal one is still found.
    expect(
      await facts(tables(booking({ email: "A_B@x.com" })), "a_b@x.com"),
    ).toMatchObject({ facts: { bookingsCount: 1 } });
  });

  test("`%` and a backslash are literal too", async () => {
    expect(
      await facts(
        { contacts: [], bookings: [booking({ email: "abc@x.com" })] },
        "a%c@x.com",
      ),
    ).toEqual(STRANGER);
    expect(
      await facts(
        { contacts: [], bookings: [booking({ email: "ab@x.com" })] },
        "a\\b@x.com",
      ),
    ).toEqual(STRANGER);
  });

  test("an address that is only the end of another one is not hers", async () => {
    const got = await facts({
      contacts: [],
      bookings: [
        booking({ email: "mariana@x.com" }),
        booking({ email: "ana@x.com.es" }),
      ],
    });
    expect(got).toEqual(STRANGER);
  });

  test("a client with more bookings than one page holds is counted whole", async () => {
    const many = Array.from({ length: 1_450 }, (_, i) =>
      booking({ id: `bulk-${String(i).padStart(5, "0")}` }),
    );
    const got = await facts({ contacts: [contact()], bookings: many });
    expect(got).toMatchObject({ facts: { bookingsCount: 1_450 } });
  });
});

describe("loadBuyerFacts: how it reads", () => {
  test("every bookings read asks for confirmed and completed only, in a total order", async () => {
    const { db, log } = fakeCouponDb({
      contacts: [contact()],
      bookings: [booking()],
    });
    await loadBuyerFacts(ANA, { db });
    const reads = log.filter((q) => q.table === "bookings");
    // Each read goes on until an empty page, so it makes at least two requests.
    expect(reads.some((q) => has(q.chain, "ilike"))).toBe(true);
    expect(reads.some((q) => argsOf(q.chain, "eq")?.[0] === "contact_id")).toBe(
      true,
    );
    for (const { chain } of reads) {
      expect(argsOf(chain, "in")).toEqual([
        "status",
        ["confirmed", "completed"],
      ]);
      // The page boundary must be stable: the id is the last sort key.
      const orders = chain.filter((s) => s.name === "order");
      expect(orders.at(-1)?.args[0]).toBe("id");
      expect(has(chain, "range")).toBe(true);
    }
    // No `or(...)` string: the address would be written into its syntax.
    expect(log.some((q) => has(q.chain, "or"))).toBe(false);
  });

  test("without a contact it does not look for bookings by contact id", async () => {
    const { db, log } = fakeCouponDb({ contacts: [], bookings: [] });
    await loadBuyerFacts(ANA, { db });
    const reads = log.filter((q) => q.table === "bookings");
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((q) => !has(q.chain, "eq"))).toBe(true);
  });

  test("the address is sent escaped, wrapped in % (a LIKE candidate list)", async () => {
    const { db, log } = fakeCouponDb({ contacts: [], bookings: [] });
    await loadBuyerFacts("A_b%@X.com", { db });
    const patterns = new Set(log.map((q) => argsOf(q.chain, "ilike")?.[1]));
    expect([...patterns]).toEqual(["%a\\_b\\%@x.com%"]);
  });
});

describe("loadBuyerFacts: when it cannot know", () => {
  test("a contacts read that fails is 'failed'", async () => {
    const { db } = fakeCouponDb({}, { fail: (t) => t === "contacts" });
    expect(await loadBuyerFacts(ANA, { db })).toBe("failed");
  });

  test("a bookings read that fails is 'failed', never 'a new client'", async () => {
    const { db } = fakeCouponDb(
      { contacts: [contact()], bookings: [booking()] },
      { fail: (t) => t === "bookings" },
    );
    expect(await loadBuyerFacts(ANA, { db })).toBe("failed");
  });

  test("a read that throws is 'failed' too, and does not throw", async () => {
    const { db } = fakeCouponDb({}, { throws: (t) => t === "bookings" });
    expect(await loadBuyerFacts(ANA, { db })).toBe("failed");
  });

  test("an address that cannot be one is 'failed' without a single read", async () => {
    const { db, log } = fakeCouponDb({ contacts: [contact()] });
    const tooLong = `${"a".repeat(250)}@x.com`;
    expect(tooLong.length).toBeGreaterThan(254);
    for (const bad of ["ana", "ana.x.com", "%", "_", tooLong]) {
      expect(await loadBuyerFacts(bad, { db })).toBe("failed");
    }
    expect(log).toHaveLength(0);
  });

  test("the longest address there can be is still looked up", async () => {
    const longest = `${"a".repeat(64)}@${"b".repeat(185)}.com`;
    expect(longest.length).toBe(254);
    const got = await facts(
      { contacts: [], bookings: [booking({ email: longest })] },
      longest,
    );
    expect(got).toMatchObject({ facts: { bookingsCount: 1 } });
  });

  test("two contacts under one normalised address are 'failed': there is no telling which is she", async () => {
    // `contacts_email_key` is case-sensitive, so both can exist.
    const { db } = fakeCouponDb({
      contacts: [
        contact({ id: "c-1", email: "Ana@x.com", newsletter_subscribed: true }),
        contact({
          id: "c-2",
          email: "ana@x.com",
          newsletter_subscribed: false,
        }),
      ],
      bookings: [],
    });
    expect(await loadBuyerFacts(ANA, { db })).toBe("failed");
    expect(await loadBuyerFacts("ANA@x.com ", { db })).toBe("failed");
  });

  test("one contact among others that only look like hers is still found", async () => {
    const got = await facts({
      contacts: [
        contact({ id: "c-9", email: "mariana@x.com" }),
        contact(),
        contact({ id: "c-8", email: "ana@x.com.es" }),
      ],
    });
    expect(got).toMatchObject({ contactId: ANA_ID });
  });

  test("an address that is empty once normalised is 'failed': nothing to look up", async () => {
    const { db, log } = fakeCouponDb({ contacts: [contact()] });
    for (const empty of ["", "   ", null, undefined]) {
      expect(await loadBuyerFacts(empty, { db })).toBe("failed");
    }
    expect(log).toHaveLength(0);
  });
});
