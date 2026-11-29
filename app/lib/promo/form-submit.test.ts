import { describe, expect, test } from "bun:test";
import { formFromSetting, type PromoFormState } from "./form-state";
import {
  deletePromo,
  PROMO_DELETE_ERROR_KEYS,
  PROMO_ERROR_KEYS,
  PROMO_SAVE_ERRORS,
  submitPromo,
  submitRequest,
  type PromoDeleteAction,
  type PromoSaveAction,
  type PromoSubmitArgs,
} from "./form-submit";
import { defaultPromoModal } from "./schema";
import type { PromoWindowDeleteReply, PromoWindowSaveReply } from "./save";

/**
 * What the page of a window does with a save and a delete, run with fake
 * actions in the place of the server: what is sent (a creation sends the form
 * alone; an edit the window's id and ALWAYS the version the page was shown),
 * what each answer becomes, and where each refusal is shown.
 */

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const OTHER = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const V1 = "2026-12-01T09:00:00.000Z";
const V2 = "2026-12-02T09:00:00.000Z";

const state = (over: Partial<PromoFormState> = {}): PromoFormState => ({
  ...formFromSetting({
    ...defaultPromoModal(),
    name: "Bienvenida",
    enabled: true,
    couponCode: "BIENVENIDA10",
    content: {
      es: { eyebrow: "", title: "Hola", body: "", button: "Reservar", url: "" },
      en: { eyebrow: "", title: "Hello", body: "", button: "Book", url: "" },
    },
  }),
  ...over,
});

const savedReply = (
  over: Partial<Extract<PromoWindowSaveReply, { ok: true }>> = {},
): PromoWindowSaveReply => ({
  ok: true,
  id: ID,
  updatedAt: V2,
  couponWarning: null,
  ...over,
});

/** A fake action that records what it was sent and answers `reply` (or throws it). */
const fake = (reply: PromoWindowSaveReply | Error) => {
  const calls: { token: string | null; input: unknown }[] = [];
  const save: PromoSaveAction = async (token, input) => {
    calls.push({ token, input });
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { calls, save };
};

/** An edit of window ID, answered `reply`. */
const runEdit = (
  reply: PromoWindowSaveReply | Error,
  over: Partial<PromoSubmitArgs> = {},
) => {
  const { calls, save } = fake(reply);
  return {
    calls,
    outcome: submitPromo({
      state: state(),
      token: "tok",
      target: { kind: "update", save, id: ID, expectedUpdatedAt: V1 },
      ...over,
    }),
  };
};

describe("what is sent", () => {
  test("an edit: the window's id, the version the page was shown and the strict form, with the token", async () => {
    const { calls, outcome } = runEdit(savedReply());
    await outcome;
    expect(calls).toHaveLength(1);
    expect(calls[0]!.token).toBe("tok");
    expect(calls[0]!.input).toMatchObject({
      id: ID,
      expectedUpdatedAt: V1,
      name: "Bienvenida",
      enabled: true,
      couponCode: "BIENVENIDA10",
      delaySeconds: 5,
    });
  });

  test("a creation: the form alone, as `createPromoWindow` takes it (strict: no id, no version)", async () => {
    const { calls, save } = fake(savedReply());
    await submitPromo({
      state: state(),
      token: "tok",
      target: { kind: "create", save },
    });
    const input = calls[0]!.input as Record<string, unknown>;
    expect("id" in input).toBe(false);
    expect("expectedUpdatedAt" in input).toBe(false);
    expect(Object.keys(input).sort()).toEqual(
      [
        "content",
        "couponCode",
        "delaySeconds",
        "enabled",
        "endsAt",
        "name",
        "startsAt",
      ].sort(),
    );
  });

  test("the name is sent trimmed", async () => {
    const { calls, outcome } = runEdit(savedReply(), {
      state: state({ name: "  Enero  " }),
    });
    await outcome;
    expect((calls[0]!.input as { name: string }).name).toBe("Enero");
  });

  test("a form that is wrong sends nothing, a blank name included", async () => {
    const { calls, outcome } = runEdit(savedReply(), {
      state: state({ delaySeconds: "x", name: " " }),
    });
    expect(await outcome).toEqual({
      kind: "blocked",
      errors: { delaySeconds: "delayInvalid", name: "nameRequired" },
    });
    expect(calls).toEqual([]);
  });
});

describe("what each answer becomes", () => {
  test("saved carries the window, the new version, whether it was a creation and what the server found wrong with the coupon", async () => {
    expect(
      await runEdit(savedReply({ couponWarning: "exhausted" })).outcome,
    ).toEqual({
      kind: "saved",
      created: false,
      id: ID,
      updatedAt: V2,
      couponWarning: "exhausted",
    });
    const { save } = fake(savedReply({ id: OTHER }));
    expect(
      await submitPromo({
        state: state(),
        token: "tok",
        target: { kind: "create", save },
      }),
    ).toEqual({
      kind: "saved",
      created: true,
      id: OTHER,
      updatedAt: V2,
      couponWarning: null,
    });
  });

  test("a timeout and a call that broke are 'maybe': it may have been written", async () => {
    expect(await runEdit({ ok: false, error: "timeout" }).outcome).toEqual({
      kind: "maybe",
    });
    expect(await runEdit(new Error("network")).outcome).toEqual({
      kind: "maybe",
    });
  });

  test("stale is stale", async () => {
    expect(await runEdit({ ok: false, error: "stale" }).outcome).toEqual({
      kind: "stale",
    });
  });

  test("an unknown coupon sits under the coupon, with no notice", async () => {
    expect(
      await runEdit({ ok: false, error: "unknown_coupon", field: "couponCode" })
        .outcome,
    ).toEqual({
      kind: "refused",
      errors: { couponCode: "unknownCoupon" },
      notice: null,
      clash: null,
    });
  });

  test("an overlap marks both dates and says it in a notice, naming the other window when the server did", async () => {
    expect(
      await runEdit({
        ok: false,
        error: "overlaps",
        field: "startsAt",
        overlapsWith: { id: OTHER, name: " Navidad " },
      }).outcome,
    ).toEqual({
      kind: "refused",
      errors: { startsAt: "overlaps", endsAt: "overlaps" },
      notice: "overlaps",
      clash: { id: OTHER, name: "Navidad" },
    });
  });

  test("an overlap the database refused (no name) is still said, without one", async () => {
    for (const overlapsWith of [
      undefined,
      { id: OTHER, name: "  " },
      { id: 7, name: "X" },
    ] as never[]) {
      expect(
        await runEdit({
          ok: false,
          error: "overlaps",
          field: "startsAt",
          overlapsWith,
        }).outcome,
      ).toEqual({
        kind: "refused",
        errors: { startsAt: "overlaps", endsAt: "overlaps" },
        notice: "overlaps",
        clash: null,
      });
    }
  });

  test("a window that was deleted under the page is a notice", async () => {
    expect(await runEdit({ ok: false, error: "not_found" }).outcome).toEqual({
      kind: "refused",
      errors: {},
      notice: "notFound",
      clash: null,
    });
  });

  test("an invalid that names a drawn field sits under it, the name included; one that does not is a notice", async () => {
    for (const field of [
      "content.en.title",
      "content.en.url",
      "name",
    ] as const) {
      expect(
        await runEdit({ ok: false, error: "invalid", field }).outcome,
      ).toEqual({
        kind: "refused",
        errors: { [field]: "invalidField" },
        notice: null,
        clash: null,
      });
    }
    for (const field of [undefined, "enabled" as const]) {
      expect(
        await runEdit({ ok: false, error: "invalid", field }).outcome,
      ).toEqual({
        kind: "refused",
        errors: {},
        notice: "invalid",
        clash: null,
      });
    }
  });

  test.each(["forbidden", "failed"] as const)(
    "%s is a notice",
    async (error) => {
      expect(await runEdit({ ok: false, error }).outcome).toEqual({
        kind: "refused",
        errors: {},
        notice: error,
        clash: null,
      });
    },
  );

  test("a key a newer server adds, or no answer at all, is the generic notice, not a crash", async () => {
    for (const reply of [
      { ok: false, error: "teapot" },
      undefined,
      null,
    ] as never[]) {
      expect(await runEdit(reply).outcome).toEqual({
        kind: "refused",
        errors: {},
        notice: "generic",
        clash: null,
      });
    }
  });
});

test("every key the save can answer with is placed, and every notice has a key", () => {
  for (const error of [
    "forbidden",
    "failed",
    "timeout",
    "invalid",
    "stale",
    "unknown_coupon",
    "not_found",
    "overlaps",
  ] as const) {
    expect(PROMO_SAVE_ERRORS[error]).toBeDefined();
  }
  for (const rule of Object.values(PROMO_SAVE_ERRORS)) {
    if ("notice" in rule) {
      expect(PROMO_ERROR_KEYS as readonly string[]).toContain(rule.notice);
    }
  }
});

describe("what the page hands the save", () => {
  const create = fake(savedReply()).save;
  const update = fake(savedReply()).save;

  test("a page with no window yet creates", () => {
    const args = submitRequest(
      state(),
      { windowId: null, expectedAt: null },
      "tok",
      { create, update },
    );
    expect(args.target).toEqual({ kind: "create", save: create });
  });

  test("a page that holds a window edits it, naming the version it holds", () => {
    const args = submitRequest(
      state(),
      { windowId: ID, expectedAt: V1 },
      "tok",
      { create, update },
    );
    expect(args.target).toEqual({
      kind: "update",
      save: update,
      id: ID,
      expectedUpdatedAt: V1,
    });
  });

  test("once a creation landed the page holds the new id, so a second press is an EDIT of it, never a second window", async () => {
    const creates = fake(savedReply({ id: OTHER }));
    const updates = fake(savedReply({ id: OTHER }));
    const actions = { create: creates.save, update: updates.save };
    const first = await submitPromo(
      submitRequest(
        state(),
        { windowId: null, expectedAt: null },
        "t",
        actions,
      ),
    );
    expect(first).toMatchObject({ kind: "saved", created: true, id: OTHER });
    // What the reducer holds after it (see form-outcome.test.ts).
    if (first.kind !== "saved") throw new Error("not saved");
    await submitPromo(
      submitRequest(
        state(),
        { windowId: first.id, expectedAt: first.updatedAt },
        "t",
        actions,
      ),
    );
    expect(creates.calls).toHaveLength(1);
    expect(updates.calls).toHaveLength(1);
    expect(updates.calls[0]!.input).toMatchObject({
      id: OTHER,
      expectedUpdatedAt: V2,
    });
  });

  test("a version that is somehow missing is sent as null, never left out (the server then says invalid)", async () => {
    const { calls, save } = fake(savedReply());
    await submitPromo(
      submitRequest(
        state(),
        { windowId: ID, expectedAt: undefined as unknown as null },
        "tok",
        { create, update: save },
      ),
    );
    const input = calls[0]!.input as Record<string, unknown>;
    expect(Object.keys(input)).toContain("expectedUpdatedAt");
    expect(input.expectedUpdatedAt).toBeNull();
  });

  test("the token is always passed, the one the session gave, and an anonymous browser's null too", async () => {
    for (const token of ["tok-a", "", null]) {
      const { calls, save } = fake(savedReply());
      await submitPromo(
        submitRequest(state(), { windowId: ID, expectedAt: V1 }, token, {
          create,
          update: save,
        }),
      );
      expect(calls[0]!.token).toBe(token);
    }
  });

  test("the form is the one that was on screen when Save was pressed", () => {
    const submitted = state({ delaySeconds: "9" });
    const args = submitRequest(
      submitted,
      { windowId: ID, expectedAt: V1 },
      "tok",
      { create, update },
    );
    expect(args.state).toBe(submitted);
    expect(args.token).toBe("tok");
  });
});

describe("a delete", () => {
  const runDelete = (reply: PromoWindowDeleteReply | Error) => {
    const calls: { token: string | null; input: unknown }[] = [];
    const remove: PromoDeleteAction = async (token, input) => {
      calls.push({ token, input });
      if (reply instanceof Error) throw reply;
      return reply;
    };
    return { calls, outcome: deletePromo({ id: ID, token: "tok", remove }) };
  };

  test("sends the window's id alone, with the token", async () => {
    const { calls, outcome } = runDelete({ ok: true });
    expect(await outcome).toEqual({ kind: "deleted" });
    expect(calls).toEqual([{ token: "tok", input: { id: ID } }]);
  });

  test("a window that is no longer there is as good as deleted: back to the list", async () => {
    expect(await runDelete({ ok: false, error: "not_found" }).outcome).toEqual({
      kind: "deleted",
    });
  });

  test("no answer, or a call that broke, may or may not have deleted it: said, not guessed", async () => {
    expect(await runDelete({ ok: false, error: "timeout" }).outcome).toEqual({
      kind: "refused",
      problem: "maybe",
    });
    expect(await runDelete(new Error("network")).outcome).toEqual({
      kind: "refused",
      problem: "maybe",
    });
  });

  test("a refusal is said by its reason; anything else is the generic one", async () => {
    expect(await runDelete({ ok: false, error: "forbidden" }).outcome).toEqual({
      kind: "refused",
      problem: "forbidden",
    });
    expect(await runDelete({ ok: false, error: "failed" }).outcome).toEqual({
      kind: "refused",
      problem: "failed",
    });
    for (const reply of [
      { ok: false, error: "invalid" },
      { ok: false, error: "teapot" },
      undefined,
    ] as never[]) {
      expect(await runDelete(reply).outcome).toEqual({
        kind: "refused",
        problem: "generic",
      });
    }
  });

  test("every problem it can say has a key", () => {
    expect([...PROMO_DELETE_ERROR_KEYS].sort() as string[]).toEqual(
      ["failed", "forbidden", "generic", "maybe"].sort(),
    );
  });
});
