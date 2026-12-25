import { describe, expect, test } from "bun:test";
import {
  DELIVERY_HOUR_CANARY,
  GIFT_CODE_ALPHABET,
  GIFT_VALID_MONTHS,
  GIFT_WITHDRAWAL_DAYS,
  addMonthsToDay,
  canaryHour,
  canaryToday,
  eurosToCents,
  giftExpiry,
  giftSearchOf,
  isGiftCode,
  isGiftOrder,
  withdrawalOpen,
} from "./rules";
import { giftDeskOrderId, giftOrderId } from "./orders";

describe("what the gifts list's search looks up", () => {
  test("a whole code or a whole bank order, trimmed and upper-cased", () => {
    expect(giftSearchOf("  ess-abcdefgh ")).toEqual({ code: "ESS-ABCDEFGH" });
    expect(giftSearchOf("12345678g001")).toEqual({ order: "12345678G001" });
  });

  test("nothing partial, nothing else", () => {
    for (const text of [
      "",
      "ESS-",
      "ESS-ABCD",
      "ABCDEFGH",
      "ESS-ABCDEFG0",
      "ESS-ABCDEFGH1",
      "1234567G001",
      "12345678B001",
      "%",
      "Lucía",
    ]) {
      expect(giftSearchOf(text)).toBeNull();
    }
  });

  test("a desk card's number is found the same way", () => {
    for (let i = 0; i < 50; i++) {
      expect(isGiftOrder(giftDeskOrderId())).toBe(true);
    }
    expect(giftSearchOf(" 12345678d001 ")).toEqual({ order: "12345678D001" });
  });

  test("every order the checkout draws is recognised as one", () => {
    for (let i = 0; i < 50; i++) {
      expect(isGiftOrder(giftOrderId())).toBe(true);
    }
    expect(isGiftOrder("12345678G001")).toBe(true);
    expect(isGiftOrder(" 12345678G001")).toBe(false);
  });
});

describe("the constants of the owner's decisions", () => {
  test("12 months and 08:00 until somebody says otherwise", () => {
    expect(GIFT_VALID_MONTHS).toBe(12);
    expect(DELIVERY_HOUR_CANARY).toBe(8);
  });

  test("14 days to withdraw, as the Terms say", () => {
    expect(GIFT_WITHDRAWAL_DAYS).toBe(14);
  });
});

describe("withdrawalOpen", () => {
  const paid = "2026-12-01T10:00:00.000Z";

  test("the day of the payment and the 14th day after it count; the 15th does not", () => {
    expect(withdrawalOpen(paid, new Date("2026-12-01T18:00:00Z"))).toBe(true);
    expect(withdrawalOpen(paid, new Date("2026-12-15T23:59:00Z"))).toBe(true);
    expect(withdrawalOpen(paid, new Date("2026-12-16T00:00:00Z"))).toBe(false);
  });

  test("the days are the Canary calendar's: a payment late on a summer evening is already the next day", () => {
    // 23:30 UTC on 14 July is 00:30 on the 15th in the Canaries.
    const late = "2026-07-14T23:30:00.000Z";
    expect(withdrawalOpen(late, new Date("2026-07-29T12:00:00Z"))).toBe(true);
    expect(withdrawalOpen(late, new Date("2026-07-30T12:00:00Z"))).toBe(false);
  });

  test("no payment date, or one that is not a date, has no days", () => {
    expect(withdrawalOpen(null)).toBe(false);
    expect(withdrawalOpen("not a date")).toBe(false);
  });
});

describe("canaryToday and canaryHour", () => {
  test("winter: the Canaries are on UTC", () => {
    const now = new Date("2026-12-07T23:30:00Z");
    expect(canaryToday(now)).toBe("2026-12-07");
    expect(canaryHour(now)).toBe(23);
  });

  test("summer: UTC+1, so a late evening is already the next day", () => {
    const now = new Date("2026-07-14T23:30:00Z");
    expect(canaryToday(now)).toBe("2026-07-15");
    expect(canaryHour(now)).toBe(0);
  });

  test("midnight is hour 0, never 24", () => {
    expect(canaryHour(new Date("2026-12-08T00:00:00Z"))).toBe(0);
  });
});

describe("giftExpiry", () => {
  test("is the Canary day of the payment plus twelve months", () => {
    expect(giftExpiry(new Date("2026-12-07T10:00:00Z"))).toBe("2027-12-07");
  });

  test("counts the Canary day, not the UTC one", () => {
    // 23:30 UTC in July is already the 15th in the Canaries.
    expect(giftExpiry(new Date("2026-07-14T23:30:00Z"))).toBe("2027-07-15");
  });

  test("the 29th of February falls on the 28th, never in March", () => {
    expect(giftExpiry(new Date("2027-02-28T12:00:00Z"))).toBe("2028-02-28");
    expect(addMonthsToDay("2024-02-29", 12)).toBe("2025-02-28");
    expect(addMonthsToDay("2023-08-31", 6)).toBe("2024-02-29");
  });

  test("crosses a year and is padded", () => {
    expect(addMonthsToDay("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonthsToDay("2026-01-05", 0)).toBe("2026-01-05");
  });
});

describe("isGiftCode and the alphabet", () => {
  test("the alphabet has no 0 O 1 I L", () => {
    for (const confusing of ["0", "O", "1", "I", "L"]) {
      expect(GIFT_CODE_ALPHABET).not.toContain(confusing);
    }
    expect(new Set(GIFT_CODE_ALPHABET).size).toBe(GIFT_CODE_ALPHABET.length);
  });

  test("isGiftCode refuses everything else", () => {
    for (const bad of [
      "",
      "ESS-ABCDEFG",
      "ESS-ABCDEFGHJ",
      "ESS-abcdefgh",
      "ESS-ABCDEF0H",
      "ESS-ABCDEFOH",
      "ESS-ABCDEF1H",
      "ESS-ABCDEFIH",
      "ESS-ABCDEFLH",
      "ess-ABCDEFGH",
      " ESS-ABCDEFGH",
      "ESS-ABCDEFGH ",
      null,
      undefined,
      42,
    ]) {
      expect(isGiftCode(bad)).toBe(false);
    }
  });
});

describe("eurosToCents", () => {
  test("rounds to the cent", () => {
    expect(eurosToCents(350)).toBe(35000);
    expect(eurosToCents(79.99)).toBe(7999);
    expect(eurosToCents(0.1 + 0.2)).toBe(30);
  });
});
