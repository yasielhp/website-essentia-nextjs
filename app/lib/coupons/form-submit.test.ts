import { describe, expect, test } from "bun:test";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import { emptyForm, type CouponFormState } from "./form-state";
import {
  ERROR_KEYS,
  SAVE_ERRORS,
  SWITCH_ERRORS,
  submitCoupon,
  switchNotice,
  switchPress,
  type SaveActions,
} from "./form-submit";
import type { CouponSaveReply } from "./save";

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const SHOWN = "2026-11-28T14:40:00.123Z";
const WRITTEN = "2026-11-28T15:05:30.456Z";
const SEGMENT = "0a1b2c3d-1111-4222-8333-444455556666";

const form = (extra: Partial<CouponFormState> = {}): CouponFormState => ({
  ...emptyForm(),
  code: "BIENVENIDA10",
  name: "Bienvenida",
  discountValue: "10",
  ...extra,
});

/** Fake actions that record what they were called with and answer as told. */
function actions(reply: CouponSaveReply | "throw") {
  const calls: {
    kind: string;
    token: string | null;
    id?: string;
    input: unknown;
  }[] = [];
  const answer = async () => {
    if (reply === "throw") throw new Error("network");
    return reply;
  };
  const fake: SaveActions = {
    create: async (token, input) => {
      calls.push({ kind: "create", token, input });
      return answer();
    },
    update: async (token, id, input) => {
      calls.push({ kind: "update", token, id, input });
      return answer();
    },
  };
  return { fake, calls };
}

const create = { kind: "create" } as const;
const update = { kind: "update", id: ID } as const;

describe("a save that goes through", () => {
  test("creates with the strict input the schema takes, and says what was written", async () => {
    const { fake, calls } = actions({
      ok: true,
      id: ID,
      code: "BIENVENIDA10",
      updatedAt: WRITTEN,
    });
    const outcome = await submitCoupon({
      state: form({
        discountType: "fixed",
        discountValue: "7,00",
        scope: "some",
        serviceIds: ["manual-therapies"],
        endsOn: "2026-12-31",
        maxRedemptions: "50",
      }),
      target: create,
      token: "tok",
      actions: fake,
    });
    expect(outcome).toEqual({
      kind: "saved",
      id: ID,
      code: "BIENVENIDA10",
      updatedAt: WRITTEN,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      kind: "create",
      token: "tok",
      input: {
        code: "BIENVENIDA10",
        name: "Bienvenida",
        discountType: "fixed",
        discountValue: 700,
        serviceIds: ["manual-therapies"],
        tierIds: [],
        startsAt: null,
        endsAt: "2026-12-31T23:59:59.999Z",
        maxRedemptions: 50,
        maxPerClient: 1,
        eligibility: { kind: "everyone" },
        active: true,
      },
    });
  });

  test("an edit goes to the update with the coupon's id and the same input", async () => {
    const { fake, calls } = actions({
      ok: true,
      id: ID,
      code: "BIENVENIDA10",
      updatedAt: WRITTEN,
    });
    await submitCoupon({
      state: form(),
      target: update,
      token: null,
      actions: fake,
    });
    expect(calls[0]!.kind).toBe("update");
    expect(calls[0]!.id).toBe(ID);
    expect(calls[0]!.token).toBeNull();
  });
});

describe("an edit says which version of the coupon it was shown", () => {
  test("the update carries expectedUpdatedAt next to the form, and a creation never does", async () => {
    const edit = actions({ ok: true, id: ID, code: "X", updatedAt: WRITTEN });
    await submitCoupon({
      state: form(),
      target: update,
      token: "tok",
      actions: edit.fake,
      expectedUpdatedAt: SHOWN,
    });
    expect(edit.calls[0]!.input).toMatchObject({ expectedUpdatedAt: SHOWN });

    const made = actions({ ok: true, id: ID, code: "X", updatedAt: WRITTEN });
    await submitCoupon({
      state: form(),
      target: create,
      token: "tok",
      actions: made.fake,
      expectedUpdatedAt: SHOWN,
    });
    expect(made.calls[0]!.input).not.toHaveProperty("expectedUpdatedAt");
  });

  test("with none given nothing is sent (the guard is off for that edit)", async () => {
    const edit = actions({ ok: true, id: ID, code: "X", updatedAt: WRITTEN });
    await submitCoupon({
      state: form(),
      target: update,
      token: "tok",
      actions: edit.fake,
      expectedUpdatedAt: null,
    });
    expect(edit.calls[0]!.input).not.toHaveProperty("expectedUpdatedAt");
  });

  test("a coupon that changed meanwhile is its own outcome: nothing was written, reload", async () => {
    const { fake } = actions({ ok: false, error: "stale" });
    expect(
      await submitCoupon({
        state: form(),
        target: update,
        token: "tok",
        actions: fake,
        expectedUpdatedAt: SHOWN,
      }),
    ).toEqual({ kind: "stale" });
  });

  test("an answer that carries no updatedAt turns the guard off for the next edit instead of sending a version that is now old", async () => {
    const { fake } = actions({ ok: true, id: ID, code: "X" });
    expect(
      await submitCoupon({
        state: form(),
        target: update,
        token: "tok",
        actions: fake,
        expectedUpdatedAt: SHOWN,
      }),
    ).toEqual({ kind: "saved", id: ID, code: "X", updatedAt: null });
  });
});

describe("a form that is wrong is never sent", () => {
  test("the action is not called and every field says why", async () => {
    const { fake, calls } = actions({
      ok: true,
      id: ID,
      code: "X",
      updatedAt: WRITTEN,
    });
    const outcome = await submitCoupon({
      state: form({ code: "no", name: "", discountValue: "" }),
      target: create,
      token: "tok",
      actions: fake,
    });
    expect(calls).toHaveLength(0);
    expect(outcome).toEqual({
      kind: "blocked",
      errors: {
        code: "codeInvalid",
        name: "nameRequired",
        discountValue: "percentRange",
      },
    });
  });

  test("a segment that is not among the saved ones is refused on its field when they are known", async () => {
    const { fake, calls } = actions({
      ok: true,
      id: ID,
      code: "X",
      updatedAt: WRITTEN,
    });
    const state = form({ who: "segment", segmentId: SEGMENT });
    const gone = await submitCoupon({
      state,
      target: create,
      token: "tok",
      actions: fake,
      knownSegmentIds: ["someone-else"],
    });
    expect(gone).toEqual({
      kind: "blocked",
      errors: { eligibility: "unknownSegment" },
    });
    expect(calls).toHaveLength(0);

    // Known, or not read yet: it goes, and the server's own check decides.
    for (const known of [[SEGMENT], null, undefined]) {
      const sent = await submitCoupon({
        state,
        target: create,
        token: "tok",
        actions: fake,
        knownSegmentIds: known,
      });
      expect(sent.kind).toBe("saved");
    }
  });
});

describe("every refusal of the server lands where it belongs", () => {
  const refuse = async (
    reply: CouponSaveReply,
    state: CouponFormState = form(),
  ) => {
    const { fake } = actions(reply);
    return submitCoupon({ state, target: update, token: "tok", actions: fake });
  };

  test("a refusal about one input sits under it and is not said twice", async () => {
    expect(
      await refuse({ ok: false, error: "code_taken", field: "code" }),
    ).toEqual({
      kind: "refused",
      errors: { code: "codeTaken" },
      notice: null,
    });
    expect(
      await refuse({ ok: false, error: "code_locked", field: "code" }),
    ).toEqual({
      kind: "refused",
      errors: { code: "codeLocked" },
      notice: null,
    });
    expect(await refuse({ ok: false, error: "unknown_service" })).toEqual({
      kind: "refused",
      errors: { serviceIds: "unknownService" },
      notice: null,
    });
    expect(await refuse({ ok: false, error: "unknown_tier" })).toEqual({
      kind: "refused",
      errors: { tierIds: "unknownTier" },
      notice: null,
    });
    expect(await refuse({ ok: false, error: "unknown_segment" })).toEqual({
      kind: "refused",
      errors: { eligibility: "unknownSegment" },
      notice: null,
    });
    expect(
      await refuse({ ok: false, error: "discount_never_applies" }),
    ).toEqual({
      kind: "refused",
      errors: { discountValue: "neverApplies" },
      notice: null,
    });
  });

  test("'invalid' that names its field sits under it; one that does not is a notice", async () => {
    expect(
      await refuse({ ok: false, error: "invalid", field: "maxPerClient" }),
    ).toEqual({
      kind: "refused",
      errors: { maxPerClient: "invalidField" },
      notice: null,
    });
    expect(await refuse({ ok: false, error: "invalid" })).toEqual({
      kind: "refused",
      errors: {},
      notice: "invalid",
    });
  });

  test("forbidden, not found and failed are notices", async () => {
    for (const error of ["forbidden", "not_found", "failed"] as const) {
      expect(await refuse({ ok: false, error })).toEqual({
        kind: "refused",
        errors: {},
        notice: error,
      });
    }
  });

  test("a timeout means 'it may or may not have been saved': the form offers to reload and says nothing was refused", async () => {
    expect(await refuse({ ok: false, error: "timeout" })).toEqual({
      kind: "maybe",
    });
  });

  test("so does a call that throws (the connection broke after the write was sent)", async () => {
    const { fake } = actions("throw");
    expect(
      await submitCoupon({
        state: form(),
        target: create,
        token: "tok",
        actions: fake,
      }),
    ).toEqual({ kind: "maybe" });
  });

  test("a service the CONDITIONS name is under 'who', not under the scope's own services", async () => {
    expect(
      await refuse({
        ok: false,
        error: "unknown_service",
        field: "eligibility",
      }),
    ).toEqual({
      kind: "refused",
      errors: { eligibility: "unknownConditionService" },
      notice: null,
    });
  });

  test("a percent that would apply to nothing is the same refusal as a fixed amount, said without the word 'amount'", async () => {
    expect(
      await refuse(
        { ok: false, error: "discount_never_applies" },
        form({ discountType: "percent", discountValue: "99" }),
      ),
    ).toEqual({
      kind: "refused",
      errors: { discountValue: "neverApplies" },
      notice: null,
    });
    expect(es.coupons.validation.neverApplies).not.toMatch(/importe/i);
    expect(en.coupons.validation.neverApplies).not.toMatch(/amount/i);
  });

  test("a key from a newer server is the generic notice, not a crash", async () => {
    const outcome = await refuse({
      ok: false,
      error: "something_new",
    } as unknown as CouponSaveReply);
    expect(outcome).toEqual({ kind: "refused", errors: {}, notice: "generic" });
  });

  test("the table places every key the save can answer with, and every notice has a name", () => {
    expect(Object.keys(SAVE_ERRORS).sort()).toEqual(
      [
        "code_locked",
        "code_taken",
        "discount_never_applies",
        "failed",
        "forbidden",
        "invalid",
        "not_found",
        "stale",
        "timeout",
        "unknown_segment",
        "unknown_service",
        "unknown_tier",
      ].sort(),
    );
    for (const rule of Object.values(SAVE_ERRORS)) {
      if ("notice" in rule) expect(ERROR_KEYS).toContain(rule.notice);
    }
    for (const notice of Object.values(SWITCH_ERRORS)) {
      expect(ERROR_KEYS).toContain(notice);
    }
  });
});

describe("a creation that got no answer, tried again", () => {
  test("finding its own code taken is said as 'look at the list', not as a plain 'code taken'", async () => {
    const { fake } = actions({ ok: false, error: "code_taken", field: "code" });
    expect(
      await submitCoupon({
        state: form(),
        target: create,
        token: "tok",
        actions: fake,
        afterTimeout: true,
      }),
    ).toEqual({ kind: "takenAfterTimeout" });
  });

  test("without an earlier timeout a taken code is the plain refusal, and an edit never gets this answer", async () => {
    const { fake } = actions({ ok: false, error: "code_taken", field: "code" });
    const taken = {
      kind: "refused",
      errors: { code: "codeTaken" },
      notice: null,
    } as const;
    expect(
      await submitCoupon({
        state: form(),
        target: create,
        token: "t",
        actions: fake,
      }),
    ).toEqual(taken);
    expect(
      await submitCoupon({
        state: form(),
        target: update,
        token: "t",
        actions: fake,
        afterTimeout: true,
      }),
    ).toEqual(taken);
  });
});

describe("the switch of a coupon", () => {
  test("turning ON writes at once; turning OFF asks first", () => {
    // The argument is whether the coupon is on NOW.
    expect(switchPress(true)).toBe("ask");
    expect(switchPress(false)).toBe("write");
  });

  test("a failed switch is a notice, an answer it does not know is the generic one", () => {
    expect(
      switchNotice({ ok: true, id: ID, active: true, updatedAt: WRITTEN }),
    ).toBeNull();
    for (const error of [
      "forbidden",
      "invalid",
      "not_found",
      "failed",
      "timeout",
    ] as const) {
      expect(switchNotice({ ok: false, error })).toBe(error);
    }
    expect(
      switchNotice({ ok: false, error: "x" } as unknown as {
        ok: false;
        error: "failed";
      }),
    ).toBe("generic");
  });
});
