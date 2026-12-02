import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PreviewCouponOk, PreviewCouponResult } from "./preview";
import {
  COUPON_NOTICE_KEYS,
  keepsStored,
  noticeOf,
  outcomeOfPreview,
  outcomeOfRefusal,
  outcomeOfSet,
  publicReasonOf,
  type CouponNoticeKey,
  type CouponReason,
} from "./step-outcome";
import type { SetBookingCouponResult } from "./types";

const OK: PreviewCouponOk = {
  ok: true,
  code: "BIENVENIDA10",
  discountType: "percent",
  discountValue: 10,
  listCents: 7000,
  chargeCents: 6300,
  couponDiscountCents: 700,
  onlineDiscountCents: 0,
  source: "coupon",
  couponBeaten: false,
};

const BEATEN: PreviewCouponOk = {
  ...OK,
  chargeCents: 6300,
  couponDiscountCents: 700,
  onlineDiscountCents: 700,
  source: "online",
  couponBeaten: true,
};

describe("every reason has its notice, and the table of keeps", () => {
  const REASONS: CouponReason[] = [
    "invalid",
    "not_for_treatment",
    "not_for_booking",
    "needs_newsletter",
    "could_not_check",
    "rate_limited",
    "invalid_request",
    "not_open",
  ];

  test("each reason names a notice, and every notice is named by some reason or by the field", () => {
    const named = new Set(REASONS.map(noticeOf));
    // `empty` is the field's own: nothing was typed, nothing was asked.
    expect([...named].sort()).toEqual(
      COUPON_NOTICE_KEYS.filter((k) => k !== "empty").sort(),
    );
  });

  test("the words of the brief", () => {
    expect(noticeOf("invalid")).toBe("invalid");
    expect(noticeOf("not_for_treatment")).toBe("notForTreatment");
    expect(noticeOf("not_for_booking")).toBe("notForBooking");
    expect(noticeOf("needs_newsletter")).toBe("needsNewsletter");
    expect(noticeOf("could_not_check")).toBe("couldNotCheck");
    expect(noticeOf("rate_limited")).toBe("rateLimited");
    expect(noticeOf("invalid_request")).toBe("invalidRequest");
  });

  test("a reason this build does not know is 'could not check', never a crash or a blank", () => {
    for (const odd of ["exhausted", "client_limit", "", null, undefined, 3]) {
      expect(noticeOf(odd)).toBe("couldNotCheck");
    }
  });

  test("a code that cannot work is dropped from the browser; one that depends on the treatment, the address or the moment is kept", () => {
    expect(keepsStored("invalid")).toBe(false);
    expect(keepsStored("invalidRequest")).toBe(false);
    for (const kept of [
      "notForTreatment",
      "notForBooking",
      "needsNewsletter",
      "couldNotCheck",
      "rateLimited",
      "notOpen",
      "empty",
    ] as const) {
      expect(keepsStored(kept)).toBe(true);
    }
  });
});

describe("the preview's answer", () => {
  test("the coupon wins: applied, with the server's figures", () => {
    expect(outcomeOfPreview(OK)).toEqual({ kind: "applied", preview: OK });
  });

  test("the online discount is equal or better: beaten, with ITS figures", () => {
    expect(outcomeOfPreview(BEATEN)).toEqual({
      kind: "beaten",
      preview: BEATEN,
    });
  });

  test("every refusal is the normal price, the reason's notice, and the keep of its table", () => {
    const table: [
      Extract<PreviewCouponResult, { ok: false }>["reason"],
      CouponNoticeKey,
      boolean,
    ][] = [
      ["invalid", "invalid", false],
      ["not_for_treatment", "notForTreatment", true],
      ["not_for_booking", "notForBooking", true],
      ["needs_newsletter", "needsNewsletter", true],
      ["could_not_check", "couldNotCheck", true],
      ["rate_limited", "rateLimited", true],
      ["invalid_request", "invalidRequest", false],
    ];
    for (const [reason, notice, keepStored] of table) {
      expect(outcomeOfPreview({ ok: false, reason })).toEqual({
        kind: "refused",
        notice,
        keepStored,
        notOpen: false,
      });
    }
  });

  test("an answer that contradicts itself is 'could not check', not a discount", () => {
    for (const odd of [
      { ...OK, source: "coupon", couponBeaten: true },
      { ...OK, source: "online", couponBeaten: false },
    ] as PreviewCouponOk[]) {
      expect(outcomeOfPreview(odd)).toMatchObject({
        kind: "refused",
        notice: "couldNotCheck",
      });
    }
  });

  test("figures that do not add up are never drawn: fractions, negatives, a charge above the list, nothing to pay", () => {
    for (const bad of [
      { chargeCents: 62.5 },
      { chargeCents: -1 },
      { chargeCents: 7001 },
      { chargeCents: 0 },
      { listCents: Number.NaN },
      { couponDiscountCents: -700 },
      { onlineDiscountCents: Number.POSITIVE_INFINITY },
    ]) {
      expect(outcomeOfPreview({ ...OK, ...bad })).toMatchObject({
        kind: "refused",
        notice: "couldNotCheck",
      });
    }
  });

  test("something that is not an answer at all is 'could not check'", () => {
    for (const odd of [null, undefined, "ok", 7]) {
      expect(
        outcomeOfPreview(odd as unknown as PreviewCouponResult),
      ).toMatchObject({ kind: "refused", notice: "couldNotCheck" });
    }
  });
});

describe("the answer of setBookingCoupon, on a booking that waits for its payment", () => {
  const ok = (applied: boolean): SetBookingCouponResult => ({
    ok: true,
    applied,
  });
  const no = (
    reason: Extract<SetBookingCouponResult, { ok: false }>["reason"],
  ) => ({ ok: false, reason }) as SetBookingCouponResult;

  test("an apply that went through asks the preview for the figures, whether the booking now carries the coupon or the online discount beat it", () => {
    expect(outcomeOfSet(ok(true), "apply")).toEqual({ kind: "recheck" });
    expect(outcomeOfSet(ok(false), "apply")).toEqual({ kind: "recheck" });
  });

  test("a removal that went through is a removal: the normal price", () => {
    expect(outcomeOfSet(ok(false), "remove")).toEqual({ kind: "removed" });
  });

  test("a refused apply says its reason and keeps what the reason says to keep", () => {
    expect(outcomeOfSet(no("invalid"), "apply")).toEqual({
      kind: "refused",
      notice: "invalid",
      keepStored: false,
      notOpen: false,
    });
    expect(outcomeOfSet(no("not_for_treatment"), "apply")).toEqual({
      kind: "refused",
      notice: "notForTreatment",
      keepStored: true,
      notOpen: false,
    });
    expect(outcomeOfSet(no("rate_limited"), "apply")).toMatchObject({
      notice: "rateLimited",
      keepStored: true,
    });
  });

  test("`not_open`: the booking is no longer hers to change, and the form is told to stop believing it waits for its payment", () => {
    for (const asked of ["apply", "remove"] as const) {
      expect(outcomeOfSet(no("not_open"), asked)).toEqual({
        kind: "refused",
        notice: "notOpen",
        keepStored: true,
        notOpen: true,
      });
    }
  });

  test("`could_not_check` is UNKNOWN: the normal price and a notice, never an assumption either way", () => {
    expect(outcomeOfSet(no("could_not_check"), "apply")).toEqual({
      kind: "refused",
      notice: "couldNotCheck",
      keepStored: true,
      notOpen: false,
    });
    // She asked to remove it: it does not come back from the browser's copy.
    expect(outcomeOfSet(no("could_not_check"), "remove")).toEqual({
      kind: "refused",
      notice: "couldNotCheck",
      keepStored: false,
      notOpen: false,
    });
  });

  test("any other failure of a removal is also unknown, and also drops her copy", () => {
    for (const reason of ["rate_limited", "invalid_request"] as const) {
      expect(outcomeOfSet(no(reason), "remove")).toMatchObject({
        kind: "refused",
        keepStored: false,
        notOpen: false,
      });
    }
  });

  test("an answer that is not one is 'could not check'", () => {
    expect(
      outcomeOfSet(undefined as unknown as SetBookingCouponResult, "apply"),
    ).toMatchObject({ kind: "refused", notice: "couldNotCheck" });
  });
});

describe("a refusal of the last step or of the checkout", () => {
  test("it is the reason's notice with no coupon, and its keep", () => {
    expect(outcomeOfRefusal("invalid")).toMatchObject({
      kind: "refused",
      notice: "invalid",
      keepStored: false,
    });
    expect(outcomeOfRefusal("not_for_booking")).toMatchObject({
      notice: "notForBooking",
      keepStored: true,
    });
    expect(outcomeOfRefusal("could_not_check")).toMatchObject({
      notice: "couldNotCheck",
      keepStored: true,
    });
    expect(outcomeOfRefusal("needs_newsletter")).toMatchObject({
      notice: "needsNewsletter",
      keepStored: true,
    });
  });

  test("the reason in a response body is read as the network's data: only the public reasons pass", () => {
    for (const reason of [
      "invalid",
      "not_for_treatment",
      "not_for_booking",
      "needs_newsletter",
      "could_not_check",
    ] as const) {
      expect(publicReasonOf(reason)).toBe(reason);
    }
    // The team's own words (`exhausted`, `client_limit`, `not_eligible`…) never reach the screen.
    for (const odd of [
      "exhausted",
      "client_limit",
      "not_eligible",
      "",
      null,
      4,
    ]) {
      expect(publicReasonOf(odd)).toBe("could_not_check");
    }
  });
});

describe("the module is safe for the browser's side", () => {
  test("it brings nothing in at run time: its imports from the server's modules are types only", () => {
    const source = readFileSync(
      join(import.meta.dir, "step-outcome.ts"),
      "utf8",
    );
    const imports = [
      ...source.matchAll(/^import\s+([^;]*?)from\s+["']([^"']+)["']/gm),
    ];
    expect(imports.length).toBeGreaterThan(0);
    for (const m of imports) {
      expect(m[1]).toMatch(/^type\s/);
    }
  });
});
