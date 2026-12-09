import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import {
  giftsDb,
  paidGift,
  type GiftDb,
  type Row,
} from "./fake-gifts-db";
import type { GiftRow } from "./delivery";

/**
 * The delivery's own rules, run for real against an in-memory `gift_cards`
 * that RUNS the conditions the code sends, with the mailer replaced: which
 * card is due, that nothing past its last day goes out, that a stamp only
 * lands on a card still in the state it was read in, and that the team's
 * «Reenviar» never sends a card early nor races the cron into a second email.
 */

const real = { send: { ...(await import("@/emails/send")) } };
const ENV_KEY = process.env.RESEND_API_KEY;

let mails: { to: string; blindCopy?: boolean }[] = [];
let mailAnswer: "ok" | "refused" | "unknown" = "ok";
let current: ReturnType<typeof giftsDb>;
/** What somebody else does while the email is on its way. */
let whileSending: (() => void) | null = null;

let isCardDue: typeof import("./delivery").isCardDue;
let isCardExpired: typeof import("./delivery").isCardExpired;
let sendCard: typeof import("./delivery").sendCard;
let sendReceipt: typeof import("./delivery").sendReceipt;

beforeAll(async () => {
  process.env.RESEND_API_KEY = "re_test";
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmailBatch: async ([email]: [{ to: string; blindCopy?: boolean }]) => {
      mails.push({ to: email.to, blindCopy: email.blindCopy });
      whileSending?.();
      if (mailAnswer === "refused") {
        return { sent: 0, ids: [null], error: "refused", rejected: true };
      }
      if (mailAnswer === "unknown") {
        return { sent: 0, ids: [null], error: "no answer", rejected: false };
      }
      return { sent: 1, ids: ["e-1"], error: null, rejected: false };
    },
  }));
  ({ isCardDue, isCardExpired, sendCard, sendReceipt } = await import(
    "./delivery"
  ));
});

afterAll(() => {
  setSystemTime();
  mock.module("@/emails/send", () => real.send);
  if (ENV_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = ENV_KEY;
});

/** 10:00 in the Canaries (UTC in winter) on the 7th of December 2026. */
const NOW = new Date("2026-12-07T10:00:00Z");

beforeEach(() => {
  setSystemTime(NOW);
  mails = [];
  mailAnswer = "ok";
  whileSending = null;
  current = giftsDb([paidGift()]);
});

const row = (over: Row = {}) => paidGift(over) as unknown as GiftRow;
const card = () => current.rows[0]!;
const db = () => current.db as GiftDb;

describe("which card is due", () => {
  test("a paid card, never sent or claimed, right after payment or from 08:00 of its day", () => {
    expect(isCardDue(row(), NOW)).toBe(true);
    expect(isCardDue(row({ deliver_on: "2026-12-07" }), NOW)).toBe(true);
    expect(
      isCardDue(
        row({ deliver_on: "2026-12-07" }),
        new Date("2026-12-07T07:59:00Z"),
      ),
    ).toBe(false);
    expect(isCardDue(row({ deliver_on: "2026-12-08" }), NOW)).toBe(false);
    expect(isCardDue(row({ status: "cancelled" }), NOW)).toBe(false);
    expect(
      isCardDue(row({ delivery_claimed_at: "2026-12-07T09:00:00Z" }), NOW),
    ).toBe(false);
  });

  test("never a card past its last day; its last day itself still counts", () => {
    expect(isCardDue(row({ expires_at: "2026-12-06" }), NOW)).toBe(false);
    expect(isCardDue(row({ expires_at: "2026-12-07" }), NOW)).toBe(true);
    expect(isCardExpired({ expires_at: "2026-12-06" }, NOW)).toBe(true);
    expect(isCardExpired({ expires_at: "2026-12-07" }, NOW)).toBe(false);
    expect(isCardExpired({ expires_at: null }, NOW)).toBe(false);
    // The Canary day, not the UTC one: 23:30 UTC on the 6th of July is the
    // 7th in the Canaries (summer time), so a card whose last day was the
    // 6th has expired there.
    expect(
      isCardExpired(
        { expires_at: "2026-07-06" },
        new Date("2026-07-06T23:30:00Z"),
      ),
    ).toBe(true);
  });
});

/** The team cancels the card the moment the given stamp is about to land. */
const cancelledBefore = (column: string) =>
  giftsDb([paidGift()], {
    beforeUpdate: (patch, rows) => {
      if (column in patch) rows[0]!.status = "cancelled";
    },
  });

describe("sending the card", () => {
  test("a card past its last day is neither stamped nor sent, whoever asks", async () => {
    card().expires_at = "2026-12-06";
    expect(await sendCard(db(), card() as unknown as GiftRow)).toBe("skipped");
    expect(mails).toEqual([]);
    expect(card().delivery_claimed_at).toBeNull();
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
  });

  test("the claim only lands on a card that is still `paid`", async () => {
    await sendCard(db(), { ...card() } as unknown as GiftRow);
    const claim = current.calls.find(
      (c) => c.kind === "update" && c.patch && "delivery_claimed_at" in c.patch,
    );
    expect(claim?.filters).toContain('in(status,["paid"])');
    expect(card().status).toBe("delivered");
  });

  test("a card cancelled between the read and the claim is not e-mailed", async () => {
    current = cancelledBefore("delivery_claimed_at");
    // What the caller read: still paid.
    const read = { ...card() } as unknown as GiftRow;
    expect(await sendCard(db(), read)).toBe("skipped");
    expect(mails).toEqual([]);
    expect(card().status).toBe("cancelled");
    expect(card().delivery_claimed_at).toBeNull();
    expect(card().delivered_at).toBeNull();
  });
});

describe("sending the receipt", () => {
  test("the claim only lands on a card that is paid, delivered or redeemed", async () => {
    await sendReceipt(db(), { ...card() } as unknown as GiftRow);
    const claim = current.calls.find(
      (c) => c.kind === "update" && c.patch && "receipt_claimed_at" in c.patch,
    );
    expect(claim?.filters).toContain(
      'in(status,["paid","delivered","redeemed"])',
    );
    expect(mails).toEqual([{ to: "ana@example.test", blindCopy: undefined }]);
  });

  test("a card cancelled between the read and the claim gets no receipt", async () => {
    current = cancelledBefore("receipt_claimed_at");
    const read = { ...card() } as unknown as GiftRow;
    expect(await sendReceipt(db(), read)).toBe("skipped");
    expect(mails).toEqual([]);
    expect(card().receipt_claimed_at).toBeNull();
  });
});
