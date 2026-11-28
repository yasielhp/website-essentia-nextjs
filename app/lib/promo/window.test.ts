import { describe, expect, test } from "bun:test";
import { couponWarningOf } from "./coupon-warning";
import { defaultPromoModal, type PromoModal } from "./schema";
import { promoDatesState, promoShowsIn } from "./window";

/**
 * When the window may be shown, and why a coupon would not work: the two pure
 * judgements the page and the public route share.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");

const setting = (over: Partial<PromoModal> = {}): PromoModal => {
  const base = defaultPromoModal();
  return {
    ...base,
    enabled: true,
    content: {
      es: { ...base.content.es, title: "Hola", button: "Reservar" },
      en: { ...base.content.en, title: "Hello", button: "Book" },
    },
    ...over,
  };
};

describe("the dates of the window", () => {
  test("no dates is always open", () => {
    expect(promoDatesState({ startsAt: null, endsAt: null }, NOW)).toBe("open");
  });

  test("before the start it has not started; after the end it is over", () => {
    expect(
      promoDatesState(
        { startsAt: "2026-12-11T00:00:00.000Z", endsAt: null },
        NOW,
      ),
    ).toBe("not_started");
    expect(
      promoDatesState(
        { startsAt: null, endsAt: "2026-12-09T23:59:59.999Z" },
        NOW,
      ),
    ).toBe("ended");
  });

  test("both ends are inclusive, to the millisecond", () => {
    const edge = { startsAt: NOW.toISOString(), endsAt: NOW.toISOString() };
    expect(promoDatesState(edge, NOW)).toBe("open");
    expect(promoDatesState(edge, new Date(NOW.getTime() - 1))).toBe(
      "not_started",
    );
    expect(promoDatesState(edge, new Date(NOW.getTime() + 1))).toBe("ended");
  });

  test("an unreadable date or clock closes the window, never opens it", () => {
    expect(promoDatesState({ startsAt: "garbage", endsAt: null }, NOW)).toBe(
      "ended",
    );
    expect(promoDatesState({ startsAt: null, endsAt: "garbage" }, NOW)).toBe(
      "ended",
    );
    expect(
      promoDatesState({ startsAt: null, endsAt: null }, new Date("nope")),
    ).toBe("ended");
  });
});

describe("whether a visitor of one language may be shown the window", () => {
  test("on, in dates, with a title and a button", () => {
    expect(promoShowsIn(setting(), "es", NOW)).toBe(true);
    expect(promoShowsIn(setting(), "en", NOW)).toBe(true);
  });

  test("off shows nothing, whatever else is true", () => {
    expect(promoShowsIn(setting({ enabled: false }), "es", NOW)).toBe(false);
  });

  test("outside its dates shows nothing", () => {
    expect(
      promoShowsIn(
        setting({ startsAt: "2026-12-11T00:00:00.000Z" }),
        "es",
        NOW,
      ),
    ).toBe(false);
    expect(
      promoShowsIn(setting({ endsAt: "2026-12-09T00:00:00.000Z" }), "es", NOW),
    ).toBe(false);
  });

  test("a language with no title or no button is not shown, the other still is", () => {
    const s = setting();
    s.content.en.button = "";
    expect(promoShowsIn(s, "en", NOW)).toBe(false);
    expect(promoShowsIn(s, "es", NOW)).toBe(true);
    s.content.es.title = "   ";
    expect(promoShowsIn(s, "es", NOW)).toBe(false);
  });

  test("the never-saved setting shows nothing", () => {
    expect(promoShowsIn(defaultPromoModal(), "es", NOW)).toBe(false);
  });
});

describe("why a coupon would not work now", () => {
  const live = {
    active: true,
    startsAt: null,
    endsAt: null,
    usesLeft: null,
  };

  test("a coupon that works has no warning", () => {
    expect(couponWarningOf(live, NOW)).toBeNull();
    expect(couponWarningOf({ ...live, usesLeft: 3 }, NOW)).toBeNull();
  });

  test("switched off, first of all", () => {
    expect(couponWarningOf({ ...live, active: false }, NOW)).toBe("inactive");
    expect(
      couponWarningOf(
        {
          active: false,
          startsAt: "2027-01-01T00:00:00.000Z",
          endsAt: "2020-01-01T00:00:00.000Z",
          usesLeft: 0,
        },
        NOW,
      ),
    ).toBe("inactive");
  });

  test("not started, expired, and the dates are inclusive", () => {
    expect(
      couponWarningOf({ ...live, startsAt: "2026-12-11T00:00:00.000Z" }, NOW),
    ).toBe("not_started");
    expect(
      couponWarningOf({ ...live, endsAt: "2026-12-09T00:00:00.000Z" }, NOW),
    ).toBe("expired");
    expect(
      couponWarningOf(
        { ...live, startsAt: NOW.toISOString(), endsAt: NOW.toISOString() },
        NOW,
      ),
    ).toBeNull();
  });

  test("no uses left is exhausted, and a limit with uses left is not", () => {
    expect(couponWarningOf({ ...live, usesLeft: 0 }, NOW)).toBe("exhausted");
    expect(couponWarningOf({ ...live, usesLeft: 1 }, NOW)).toBeNull();
  });

  test("an unreadable date is not a coupon that never ends", () => {
    expect(couponWarningOf({ ...live, endsAt: "garbage" }, NOW)).toBe(
      "expired",
    );
    expect(couponWarningOf({ ...live, startsAt: "garbage" }, NOW)).toBe(
      "not_started",
    );
  });
});
