import { describe, expect, test } from "bun:test";
import { formFromSetting, type PromoFormState } from "./form-state";
import {
  PROMO_ERROR_KEYS,
  PROMO_SAVE_ERRORS,
  submitPromo,
  type PromoSaveAction,
} from "./form-submit";
import { defaultPromoModal } from "./schema";
import type { PromoSaveReply } from "./save";

/**
 * What the page does with a save, run with a fake action in the place of the
 * server: what is sent (the strict input and ALWAYS the version the page was
 * shown), what each answer becomes, and where each refusal is shown.
 */

const state = (over: Partial<PromoFormState> = {}): PromoFormState => ({
  ...formFromSetting({
    ...defaultPromoModal(),
    enabled: true,
    couponCode: "BIENVENIDA10",
    content: {
      es: { eyebrow: "", title: "Hola", body: "", button: "Reservar" },
      en: { eyebrow: "", title: "Hello", body: "", button: "Book" },
    },
  }),
  ...over,
});

const run = (
  reply: PromoSaveReply | Error,
  over: Partial<Parameters<typeof submitPromo>[0]> = {},
) => {
  const calls: { token: string | null; input: unknown }[] = [];
  const save: PromoSaveAction = async (token, input) => {
    calls.push({ token, input });
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return {
    calls,
    outcome: submitPromo({
      state: state(),
      token: "tok",
      save,
      expectedUpdatedAt: "2026-12-01T09:00:00.000Z",
      ...over,
    }),
  };
};

describe("what is sent", () => {
  test("the strict input and the version the page was shown, with the token", async () => {
    const { calls, outcome } = run({
      ok: true,
      updatedAt: "2026-12-02T09:00:00.000Z",
      couponWarning: null,
    });
    await outcome;
    expect(calls).toHaveLength(1);
    expect(calls[0]!.token).toBe("tok");
    expect(calls[0]!.input).toMatchObject({
      enabled: true,
      couponCode: "BIENVENIDA10",
      delaySeconds: 5,
      expectedUpdatedAt: "2026-12-01T09:00:00.000Z",
    });
  });

  test("a page that saw no row sends null, which the server reads as 'expect none', never leaves it out", async () => {
    const { calls, outcome } = run(
      { ok: true, updatedAt: "2026-12-02T09:00:00.000Z", couponWarning: null },
      { expectedUpdatedAt: null },
    );
    await outcome;
    const input = calls[0]!.input as Record<string, unknown>;
    expect("expectedUpdatedAt" in input).toBe(true);
    expect(input.expectedUpdatedAt).toBeNull();
  });

  test("a form that is wrong sends nothing", async () => {
    const { calls, outcome } = run(
      { ok: true, updatedAt: "x", couponWarning: null },
      { state: state({ delaySeconds: "x" }) },
    );
    expect(await outcome).toEqual({
      kind: "blocked",
      errors: { delaySeconds: "delayInvalid" },
    });
    expect(calls).toEqual([]);
  });
});

describe("what each answer becomes", () => {
  test("saved carries the new version and what the server found wrong with the coupon", async () => {
    expect(
      await run({
        ok: true,
        updatedAt: "2026-12-02T09:00:00.000Z",
        couponWarning: "exhausted",
      }).outcome,
    ).toEqual({
      kind: "saved",
      updatedAt: "2026-12-02T09:00:00.000Z",
      couponWarning: "exhausted",
    });
  });

  test("a timeout and a call that broke are 'maybe': it may have been written", async () => {
    expect(await run({ ok: false, error: "timeout" }).outcome).toEqual({
      kind: "maybe",
    });
    expect(await run(new Error("network")).outcome).toEqual({ kind: "maybe" });
  });

  test("stale is stale", async () => {
    expect(await run({ ok: false, error: "stale" }).outcome).toEqual({
      kind: "stale",
    });
  });

  test("an unknown coupon sits under the coupon, with no notice", async () => {
    expect(
      await run({ ok: false, error: "unknown_coupon", field: "couponCode" })
        .outcome,
    ).toEqual({
      kind: "refused",
      errors: { couponCode: "unknownCoupon" },
      notice: null,
    });
  });

  test("an invalid that names a drawn field sits under it; one that does not is a notice", async () => {
    expect(
      await run({ ok: false, error: "invalid", field: "content.en.title" })
        .outcome,
    ).toEqual({
      kind: "refused",
      errors: { "content.en.title": "invalidField" },
      notice: null,
    });
    for (const field of [undefined, "enabled" as const]) {
      expect(await run({ ok: false, error: "invalid", field }).outcome).toEqual(
        { kind: "refused", errors: {}, notice: "invalid" },
      );
    }
  });

  test.each(["forbidden", "failed"] as const)(
    "%s is a notice",
    async (error) => {
      expect(await run({ ok: false, error }).outcome).toEqual({
        kind: "refused",
        errors: {},
        notice: error,
      });
    },
  );

  test("a key a newer server adds is the generic notice, not a crash", async () => {
    expect(await run({ ok: false, error: "teapot" as never }).outcome).toEqual({
      kind: "refused",
      errors: {},
      notice: "generic",
    });
  });
});

test("every key the save can answer with is placed", () => {
  for (const error of [
    "forbidden",
    "failed",
    "timeout",
    "invalid",
    "stale",
    "unknown_coupon",
  ] as const) {
    expect(PROMO_SAVE_ERRORS[error]).toBeDefined();
  }
  for (const rule of Object.values(PROMO_SAVE_ERRORS)) {
    if ("notice" in rule) {
      expect(PROMO_ERROR_KEYS as readonly string[]).toContain(rule.notice);
    }
  }
});
