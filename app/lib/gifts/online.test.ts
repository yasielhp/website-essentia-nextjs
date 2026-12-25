import { beforeEach, describe, expect, mock, test } from "bun:test";
import { claimFor } from "@/lib/bookings/draft-claim";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { giftsDb, type GiftDb, type Row } from "./fake-gifts-db";
import {
  checkGiftCardCore,
  redeemGiftCardOnlineCore,
  type GiftOnlineDeps,
} from "./online";

process.env.BOOKING_CLAIM_SECRET ??= "a-secret-for-the-tests-of-32-bytes!!";

const TIER = "11111111-1111-4111-8111-111111111111";
const OTHER_TIER = "11111111-1111-4111-8111-222222222222";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const CODE = "ESS-ABCDEFGH";
const NOW = new Date("2026-12-26T10:00:00Z");

const CARD: Row = {
  id: "card-1",
  code: CODE,
  status: "delivered",
  tier_id: TIER,
  treatment_name: "Espira",
  expires_at: "2027-12-25",
  recipient_name: "Lucía",
  redsys_order: "12345678D001",
  redeemed_booking_id: null,
};

const deps = (db: GiftDb, over: Partial<GiftOnlineDeps> = {}) => ({
  visitor: { claims: claimFor(BOOKING), ip: "203.0.113.7" },
  db,
  brake: createRateLimiter({ max: 5, windowMs: 60_000 }),
  now: NOW,
  ...over,
});
const check = (row: Partial<Row>, tierId = TIER, code = CODE) =>
  checkGiftCardCore({ code, tierId }, deps(giftsDb([{ ...CARD, ...row }]).db));

describe("whether a code works, before confirming", () => {
  test("a card paid or delivered, typed in any case, works; nothing about its people comes back", async () => {
    expect(await check({}, TIER, " ess-abcdefgh ")).toEqual({
      ok: true,
      code: CODE,
    });
    expect(await check({ status: "paid" })).toEqual({ ok: true, code: CODE });
  });

  test("used, expired, for another treatment, or not one at all", async () => {
    expect(await check({ status: "redeemed" })).toEqual({
      ok: false,
      error: "used",
    });
    expect(await check({ expires_at: "2026-12-25" })).toEqual({
      ok: false,
      error: "expired",
    });
    expect(await check({ expires_at: "2026-12-26" })).toMatchObject({
      ok: true,
    });
    expect(await check({}, OTHER_TIER)).toEqual({
      ok: false,
      error: "wrong_treatment",
      treatment: "Espira",
    });
    for (const status of ["pending", "failed", "cancelled"]) {
      expect(await check({ status })).toEqual({
        ok: false,
        error: "not_found",
      });
    }
    expect(await check({}, TIER, "BIENVENIDA10")).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("an unknown field is refused, a database that is down says so, and it never writes", async () => {
    const fake = giftsDb([CARD]);
    expect(
      await checkGiftCardCore(
        { code: CODE, tierId: TIER, bookingId: BOOKING },
        deps(fake.db),
      ),
    ).toMatchObject({ ok: false });
    await checkGiftCardCore({ code: CODE, tierId: TIER }, deps(fake.db));
    expect(fake.calls.map((c) => c.kind)).toEqual(["select"]);
    expect(
      await checkGiftCardCore(
        { code: CODE, tierId: TIER },
        deps(giftsDb([CARD], { failAll: { code: "x" } }).db),
      ),
    ).toEqual({ ok: false, error: "failed" });
  });

  test("a loop is stopped, and both calls share the brake", async () => {
    const d = deps(giftsDb([CARD]).db, {
      brake: createRateLimiter({ max: 1, windowMs: 60_000 }),
    });
    expect((await checkGiftCardCore({ code: CODE, tierId: TIER }, d)).ok).toBe(
      true,
    );
    expect(
      await redeemGiftCardOnlineCore({ code: CODE, bookingId: BOOKING }, d),
    ).toEqual({ ok: false, error: "rate_limited" });
  });
});

describe("paying the booking with it", () => {
  let rpc: ReturnType<typeof mock>;
  let work: (() => Promise<void>)[];
  let events: Row[];
  const announce = mock<(bookingId: string) => Promise<void>>(async () => {});
  beforeEach(() => {
    work = [];
    events = [];
    announce.mockClear();
  });

  const pay = (answer: unknown, over: Partial<GiftOnlineDeps> = {}) => {
    const fake = giftsDb([
      { ...CARD, status: "redeemed", redeemed_booking_id: BOOKING },
    ]);
    rpc = mock(async () => answer);
    return redeemGiftCardOnlineCore(
      { code: CODE, bookingId: BOOKING },
      deps(Object.assign(fake.db as object, { rpc }) as unknown as GiftDb, {
        later: (run) => void work.push(run),
        recordEvent: (async (e: unknown) =>
          void events.push(e as Row)) as GiftOnlineDeps["recordEvent"],
        announce,
        ...over,
      }),
    );
  };

  test("the function takes the card; the history and the notices come after the answer, with no code in them", async () => {
    expect(await pay({ data: "ok", error: null })).toEqual({ ok: true });
    expect(rpc.mock.calls).toEqual([
      ["redeem_gift_card", { p_code: CODE, p_booking_id: BOOKING }],
    ]);
    expect(announce).not.toHaveBeenCalled();
    await work[0]!();
    expect(announce.mock.calls).toEqual([[BOOKING]]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      bookingId: BOOKING,
      payload: { giftCardId: "card-1" },
    });
    expect(JSON.stringify(events)).not.toContain(CODE);
  });

  test("a repeated press is told it is done, and nobody is told twice", async () => {
    expect(await pay({ data: "already", error: null })).toEqual({ ok: true });
    expect(work).toEqual([]);
  });

  test("each refusal comes back as it is, and announces nothing", async () => {
    for (const error of [
      "not_found",
      "used",
      "expired",
      "wrong_treatment",
      "not_open",
    ] as const) {
      expect(await pay({ data: error, error: null })).toEqual({
        ok: false,
        error,
      });
    }
    expect(await pay({ data: "???", error: null })).toEqual({
      ok: false,
      error: "failed",
    });
    expect(await pay({ data: null, error: { code: "42883" } })).toEqual({
      ok: false,
      error: "failed",
    });
    expect(work).toEqual([]);
  });

  test("only for the browser that made the booking", async () => {
    expect(
      await pay(
        { data: "ok", error: null },
        { visitor: { claims: null, ip: "203.0.113.7" } },
      ),
    ).toEqual({ ok: false, error: "not_open" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
