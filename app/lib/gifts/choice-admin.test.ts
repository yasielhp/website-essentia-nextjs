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
import { giftChoiceSchema } from "./choice";

/**
 * What can be given and what is featured, read and saved for real with the
 * database and the role check replaced: administrators only, a read that fails
 * is never shown as a choice, and what is saved is one row of
 * `app_settings` and nothing else.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};

const A = "6f1c2a4e-8d3b-4f5a-9c7e-1a2b3c4d5e6f";
const B = "7a2d3b5f-9e4c-4a6b-8d8f-2b3c4d5e6f70";

let role = "admin";
let stored: unknown = null;
let fails: "settings" | "tiers" | "write" | null = null;
let writes: { table: string; row: Record<string, unknown> }[] = [];

function from(table: string) {
  let service = "";
  const answer = () => {
    if (table === "app_settings") {
      if (fails === "settings") {
        return { data: null, error: { message: "down" } };
      }
      return { data: stored === null ? null : { value: stored }, error: null };
    }
    if (fails === "tiers") return { data: null, error: { code: "57P03" } };
    if (table === "service_settings") {
      return {
        data: { id: service, active: true, visible: true },
        error: null,
      };
    }
    return {
      data:
        service === "manual-therapies"
          ? [
              {
                id: A,
                service_id: service,
                label: "Espira",
                duration_minutes: 30,
                price_eur: null,
                price_center_eur: 70,
                active: true,
                sort_order: 1,
              },
            ]
          : [],
      error: null,
    };
  };
  const builder = {
    select: () => builder,
    order: () => builder,
    eq: (_column: string, value: string) => {
      service = value;
      return builder;
    },
    maybeSingle: async () => answer(),
    upsert: async (row: Record<string, unknown>) => {
      if (fails === "write") return { error: { message: "refused" } };
      writes.push({ table, row });
      return { error: null };
    },
    then: (ok: (value: unknown) => unknown) =>
      Promise.resolve(answer()).then(ok),
  };
  return builder;
}

let core: typeof import("./choice-admin");
let quiet: ReturnType<typeof spyOn>;

beforeAll(async () => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: { from } }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: string | null, allowed: string[]) => {
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Forbidden", 403);
      }
      return { userId: "u-1", role };
    },
  }));
  core = await import("./choice-admin");
});

afterAll(() => {
  quiet.mockRestore();
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
});

beforeEach(() => {
  role = "admin";
  stored = null;
  fails = null;
  writes = [];
});

describe("giftChoiceSchema", () => {
  const ok = (featured: unknown) =>
    giftChoiceSchema.safeParse({ giftable: {}, featured }).success;

  test("three places, each a session type or automatic", () => {
    expect(ok([A, null, B])).toBe(true);
    expect(ok([null, null, null])).toBe(true);
    expect(ok([A, B])).toBe(false);
    expect(ok([A, null, null, null])).toBe(false);
    expect(ok(["espira", null, null])).toBe(false);
  });

  test("the switches are session types, on or off, and nothing else", () => {
    const switches = (giftable: unknown) =>
      giftChoiceSchema.safeParse({ giftable, featured: [null, null, null] })
        .success;
    expect(switches({ [A]: true, [B]: false })).toBe(true);
    expect(switches({ espira: true })).toBe(false);
    expect(switches({ [A]: "yes" })).toBe(false);
    expect(switches(undefined)).toBe(false);
  });

  test("never the same one twice, nor a field nobody asked for", () => {
    expect(ok([A, A, null])).toBe(false);
    expect(
      giftChoiceSchema.safeParse({
        giftable: {},
        featured: [A, null, null],
        price: 1,
      }).success,
    ).toBe(false);
  });
});

describe("reading the choice", () => {
  test("never saved: every session type by its service's rule, and every place automatic", async () => {
    const reply = await core.readGiftChoiceCore("t");
    expect(reply).toMatchObject({ ok: true, featured: [null, null, null] });
    expect(reply.ok && reply.options.map((o) => [o.tierId, o.given])).toEqual([
      [A, true],
    ]);
  });

  test("the stored choice: its switches, and the featured in their order", async () => {
    stored = { giftable: { [A]: false }, featured: [B, null, A] };
    expect(await core.readGiftChoiceCore("t")).toMatchObject({
      ok: true,
      options: [{ tierId: A, given: false, blocked: null }],
      featured: [B, null, A],
    });
  });

  test("a stored value that is not a choice is the default", async () => {
    stored = { featured: "espira" };
    expect(await core.readGiftChoiceCore("t")).toMatchObject({
      ok: true,
      featured: [null, null, null],
    });
  });

  for (const what of ["settings", "tiers"] as const) {
    test(`a failed read of the ${what} is said, never shown as automatic`, async () => {
      fails = what;
      expect(await core.readGiftChoiceCore("t")).toEqual({
        ok: false,
        error: "failed",
      });
    });
  }
});

describe("saving the choice", () => {
  test("one row of app_settings, signed by who saved it, with every gift switch as it was", async () => {
    stored = { giftable: { [B]: false }, featured: [null, null, null] };
    const { reply, written } = await core.saveHomeGiftsCore("t", {
      featured: [B, null, A],
    });
    expect(reply).toEqual({ ok: true });
    expect(written).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      table: "app_settings",
      row: {
        key: "gifts",
        value: { giftable: { [B]: false }, featured: [B, null, A] },
        updated_by: "u-1",
      },
    });
  });

  test("what is not a choice is refused and nothing is written", async () => {
    expect(
      await core.saveHomeGiftsCore("t", {
        featured: [A, A, null],
      }),
    ).toEqual({ reply: { ok: false, error: "invalid" }, written: false });
    expect(writes).toEqual([]);
  });

  test("the switches cannot be sent through it, and a choice that cannot be read is not overwritten", async () => {
    expect(
      await core.saveHomeGiftsCore("t", {
        giftable: { [A]: true },
        featured: [A, null, null],
      }),
    ).toEqual({ reply: { ok: false, error: "invalid" }, written: false });
    fails = "settings";
    expect(
      await core.saveHomeGiftsCore("t", { featured: [A, null, null] }),
    ).toEqual({ reply: { ok: false, error: "failed" }, written: false });
    expect(writes).toEqual([]);
  });

  test("a write the database refuses is `failed`", async () => {
    fails = "write";
    const { reply } = await core.saveHomeGiftsCore("t", {
      featured: [A, null, null],
    });
    expect(reply).toEqual({ ok: false, error: "failed" });
  });
});

describe("administrators only", () => {
  for (const other of ["staff", "partner", "user"]) {
    test(`${other}: forbidden, to read and to save`, async () => {
      role = other;
      expect(await core.readGiftChoiceCore("t")).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(
        await core.saveHomeGiftsCore("t", {
          featured: [A, null, null],
        }),
      ).toEqual({ reply: { ok: false, error: "forbidden" }, written: false });
      expect(writes).toEqual([]);
    });
  }
});
