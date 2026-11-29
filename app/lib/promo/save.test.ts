import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "@/lib/coupons/fake-coupon-admin-db";
import {
  defaultPromoModal,
  type PromoField,
  type PromoModal,
  type PromoModalInput,
} from "./schema";

/**
 * Reading and saving the promotional window, run for real (the action's door
 * and the cores, where a deadline has to be shortened) with the session check,
 * the database and the cache replaced. What is under test is WHO may write it
 * (administrators only, whatever the other role), WHAT may be written (the
 * page's fields and no other, plain text), what has to EXIST (the coupon), the
 * answer that warns when the coupon would not work, that a save is of the
 * version the page was shown, that the row written is exactly the one meant
 * (key, value, `updated_at`, `updated_by`), that every read that fails is a
 * failure and not an empty window, and that the site's cache tag is dropped
 * once after a write and never after a refusal.
 *
 * `coupons` is in the live database (the migration was applied on 2026-11-28)
 * and `app_settings` too (rows `payments` and, since 2026-11-29, `promo_modal`),
 * but a test never touches it: everything stands on `fake-coupon-admin-db.ts`.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COUPON = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = new Date("2026-12-10T12:00:00.123Z");
const NOW_ISO = "2026-12-10T12:00:00.123Z";

const real = {
  cache: { ...(await import("next/cache")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let role: string | null = "admin";
let authHangs = false;
let dropped: string[] = [];
let cacheFails = false;
let store: ReturnType<typeof fakeAdminDb>;
let answer: (
  table: string,
  kind: Kind,
) => Answer | Promise<Answer> | undefined = () => undefined;

let getPromoModal: typeof import("@/actions/promo-modal").getPromoModal;
let savePromoModal: typeof import("@/actions/promo-modal").savePromoModal;
let savePromoModalCore: typeof import("./save").savePromoModalCore;
let readPromoModalStrict: typeof import("./read").readPromoModalStrict;
let readPromoModalForAdmin: typeof import("./read").readPromoModalForAdmin;

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    updateTag: (tag: string) => {
      if (cacheFails) throw new Error("no cache here");
      dropped.push(tag);
    },
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
      if (authHangs) await new Promise(() => {});
      if (!token || !role) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId: ADMIN, email: null, verifiedEmail: null, role };
    },
  }));
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: store.db }),
  }));
  ({ getPromoModal, savePromoModal } = await import("@/actions/promo-modal"));
  ({ savePromoModalCore } = await import("./save"));
  ({ readPromoModalStrict, readPromoModalForAdmin } = await import("./read"));
});

afterAll(() => {
  mock.module("next/cache", () => real.cache);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

const tables = (): Tables => ({
  coupons: [
    {
      id: COUPON,
      code: "BIENVENIDA10",
      active: true,
      starts_at: null,
      ends_at: null,
      max_redemptions: null,
    },
  ],
  coupon_redemptions: [],
  bookings: [],
  app_settings: [],
});

beforeEach(() => {
  role = "admin";
  authHangs = false;
  dropped = [];
  cacheFails = false;
  answer = () => undefined;
  store = fakeAdminDb(tables(), { answer: (t, k) => answer(t, k) });
});

const text = (over: Record<string, string> = {}) => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online y se descuenta al pagar.",
  button: "Reservar",
  url: "",
  ...over,
});
// The old key keeps no name (the value is in the shape before names), and
// reads back under the name its copy in the table has: the same one.
const form = (over: Partial<PromoModalInput> = {}): PromoModalInput => ({
  name: "Bienvenida · apertura",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  startsAt: null,
  endsAt: null,
  content: { es: text(), en: text({ title: "10 % off your first session" }) },
  ...over,
});

/**
 * What a page sends: the form AND the version it was shown (`null`: it saw no
 * row). The door requires the key; the Core, for tests and scripts, does not.
 */
const seen = (input: unknown, version: string | null = null) => ({
  ...(input as object),
  expectedUpdatedAt: version,
});

const settingRows = () => store.tables.app_settings!;
const coupon = (patch: Row) => Object.assign(store.tables.coupons![0]!, patch);
const reads = (table: string) =>
  store.log.filter((q) => q.table === table).length;

describe("who may save the window", () => {
  test.each(["staff", "partner", "client", "user"])(
    "a %s gets forbidden, and nothing is read, written or dropped",
    async (other) => {
      role = other;
      const reply = await savePromoModal("token", seen(form()));
      expect(reply).toEqual({ ok: false, error: "forbidden" });
      expect(store.log).toEqual([]);
      expect(dropped).toEqual([]);
    },
  );

  test("no token and a session that does not check out are the same forbidden", async () => {
    expect(await savePromoModal(null, seen(form()))).toEqual({
      ok: false,
      error: "forbidden",
    });
    role = null;
    expect(await savePromoModal("token", seen(form()))).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(store.log).toEqual([]);
    expect(dropped).toEqual([]);
  });

  test("the role is asked before the input is looked at", async () => {
    role = "staff";
    expect(await savePromoModal("token", { garbage: true })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("what may be saved", () => {
  test("an extra key, markup or a pasted line break is refused on its field, and nothing is written", async () => {
    const cases: [unknown, PromoField | undefined][] = [
      [{ ...form(), version: 2 }, undefined],
      [
        form({ content: { es: text({ title: "<b>Hola</b>" }), en: text() } }),
        "content.es.title",
      ],
      [
        form({ content: { es: text(), en: text({ body: "uno\ndos" }) } }),
        "content.en.body",
      ],
      [form({ delaySeconds: 61 }), "delaySeconds"],
      [form({ couponCode: "no es un codigo" }), "couponCode"],
      [form({ startsAt: "2026-12-01", endsAt: null }), "startsAt"],
      [
        form({
          startsAt: "2026-12-10T00:00:00.000Z",
          endsAt: "2026-12-01T00:00:00.000Z",
        }),
        "endsAt",
      ],
    ];
    for (const [input, field] of cases) {
      const reply = await savePromoModal("token", seen(input));
      expect(reply).toEqual(
        field
          ? { ok: false, error: "invalid", field }
          : { ok: false, error: "invalid" },
      );
    }
    expect(settingRows()).toEqual([]);
    expect(reads("coupons")).toBe(0);
    expect(dropped).toEqual([]);
  });

  test("a bad version in expectedUpdatedAt is invalid, whatever the rest", async () => {
    for (const bad of ["yesterday", "2026-12-10", 5, "2026-12-10T12:00:00Z"]) {
      expect(
        await savePromoModal("token", { ...form(), expectedUpdatedAt: bad }),
      ).toEqual({ ok: false, error: "invalid" });
    }
    expect(settingRows()).toEqual([]);
  });

  test("the whole window may be saved half written, switched off", async () => {
    const empty = { eyebrow: "", title: "", body: "", button: "" };
    const reply = await savePromoModalCore(
      "token",
      form({
        enabled: false,
        couponCode: null,
        content: { es: empty, en: empty },
      }),
      { now: () => NOW },
    );
    expect(reply.reply.ok).toBe(true);
    expect(settingRows()).toHaveLength(1);
  });
});

describe("the coupon it names", () => {
  test("has to exist, by its code, and a missing one is unknown_coupon on the field", async () => {
    store.tables.coupons!.length = 0;
    expect(await savePromoModal("token", seen(form()))).toEqual({
      ok: false,
      error: "unknown_coupon",
      field: "couponCode",
    });
    expect(settingRows()).toEqual([]);
    expect(dropped).toEqual([]);
  });

  test("is looked up in capitals, however it was typed", async () => {
    const reply = await savePromoModal(
      "token",
      seen(form({ couponCode: "  bienvenida10" })),
    );
    expect(reply.ok).toBe(true);
    const query = store.log.find((q) => q.table === "coupons")!;
    expect(query.chain.find((s) => s.name === "eq")!.args).toEqual([
      "code",
      "BIENVENIDA10",
    ]);
  });

  test("no coupon reads no coupon", async () => {
    const reply = await savePromoModal(
      "token",
      seen(form({ couponCode: null })),
    );
    expect(reply).toMatchObject({ ok: true, couponWarning: null });
    expect(reads("coupons")).toBe(0);
  });

  test("one that works carries no warning, and with no limit its uses are not even read", async () => {
    const reply = await savePromoModalCore("token", form(), {
      now: () => NOW,
    });
    expect(reply.reply).toMatchObject({ ok: true, couponWarning: null });
    expect(reads("coupon_redemptions")).toBe(0);
  });

  test.each([
    ["switched off", { active: false }, "inactive"],
    ["not started", { starts_at: "2027-01-01T00:00:00.000Z" }, "not_started"],
    ["expired", { ends_at: "2026-12-01T00:00:00.000Z" }, "expired"],
  ] as const)(
    "%s is allowed, saved, and warned about",
    async (_name, patch, warning) => {
      coupon(patch);
      const { reply, written } = await savePromoModalCore("token", form(), {
        now: () => NOW,
      });
      expect(reply).toEqual({
        ok: true,
        updatedAt: NOW_ISO,
        couponWarning: warning,
      });
      expect(written).toBe(true);
      expect(settingRows()).toHaveLength(1);
    },
  );

  test("used up is warned about, counting only the uses of bookings that are not cancelled", async () => {
    coupon({ max_redemptions: 2 });
    store.tables.bookings!.push(
      { id: "b1", status: "confirmed" },
      { id: "b2", status: "pending" },
      { id: "b3", status: "cancelled" },
    );
    store.tables.coupon_redemptions!.push(
      { id: "r1", coupon_id: COUPON, booking_id: "b1" },
      { id: "r2", coupon_id: COUPON, booking_id: "b2" },
      { id: "r3", coupon_id: COUPON, booking_id: "b3" },
    );
    const { reply } = await savePromoModalCore("token", form(), {
      now: () => NOW,
    });
    expect(reply).toMatchObject({ ok: true, couponWarning: "exhausted" });

    // Free one of the two: the coupon works again.
    store.tables.bookings![1]!.status = "cancelled";
    const again = await savePromoModalCore("token", form(), {
      now: () => NOW,
    });
    expect(again.reply).toMatchObject({ ok: true, couponWarning: null });
  });

  test("the uses of another coupon are not this one's", async () => {
    coupon({ max_redemptions: 1 });
    store.tables.bookings!.push({ id: "b1", status: "confirmed" });
    store.tables.coupon_redemptions!.push({
      id: "r1",
      coupon_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      booking_id: "b1",
    });
    const { reply } = await savePromoModalCore("token", form(), {
      now: () => NOW,
    });
    expect(reply).toMatchObject({ ok: true, couponWarning: null });
  });
});

describe("the row that is written", () => {
  test("is exactly the key, the value as parsed, the instant and the administrator of the session", async () => {
    const { reply } = await savePromoModalCore(
      "token",
      form({
        couponCode: "bienvenida10",
        delaySeconds: 8,
        startsAt: "2026-12-01T00:00:00+00:00",
        endsAt: "2026-12-24T23:59:59.999Z",
        content: {
          es: text({ title: "  Hola  " }),
          en: text({ title: "Hello" }),
        },
      }),
      { now: () => NOW },
    );
    expect(reply).toMatchObject({ ok: true, updatedAt: NOW_ISO });
    expect(settingRows()).toEqual([
      {
        key: "promo_modal",
        value: {
          enabled: true,
          couponCode: "BIENVENIDA10",
          delaySeconds: 8,
          startsAt: "2026-12-01T00:00:00.000Z",
          endsAt: "2026-12-24T23:59:59.999Z",
          content: {
            es: text({ title: "Hola" }),
            en: text({ title: "Hello" }),
          },
        },
        updated_at: NOW_ISO,
        updated_by: ADMIN,
      },
    ]);
  });

  test("it is an upsert on `key` when the page names no version, and replaces the row", async () => {
    store.tables.app_settings!.push({
      key: "promo_modal",
      value: { old: true },
      updated_at: "2026-01-01T00:00:00.000Z",
      updated_by: null,
    });
    await savePromoModalCore("token", form(), { now: () => NOW });
    const write = store.log.find((q) => q.table === "app_settings")!;
    expect(write.chain.map((s) => s.name)).toEqual(["upsert"]);
    expect(write.chain[0]!.args[1]).toEqual({ onConflict: "key" });
    expect(settingRows()).toHaveLength(1);
    expect(settingRows()[0]!.updated_by).toBe(ADMIN);
    expect((settingRows()[0]!.value as { couponCode: string }).couponCode).toBe(
      "BIENVENIDA10",
    );
  });

  test("the payments row beside it is never touched", async () => {
    store.tables.app_settings!.push({
      key: "payments",
      value: { fullPaymentDiscountPercent: 0 },
      updated_at: "2026-11-03T08:21:35.290Z",
      updated_by: null,
    });
    await savePromoModalCore("token", form(), { now: () => NOW });
    expect(settingRows()).toHaveLength(2);
    expect(settingRows()[0]).toEqual({
      key: "payments",
      value: { fullPaymentDiscountPercent: 0 },
      updated_at: "2026-11-03T08:21:35.290Z",
      updated_by: null,
    });
  });

  test("the administrator is the verified session's, never an id the browser sends", async () => {
    const reply = await savePromoModal("token", {
      ...form(),
      updatedBy: "someone-else",
    });
    expect(reply).toEqual({ ok: false, error: "invalid" });
    expect(settingRows()).toEqual([]);
  });
});

describe("the save is of the version the page was shown", () => {
  const SEEN = "2026-12-01T09:00:00.000Z";
  const seeded = () =>
    store.tables.app_settings!.push({
      key: "promo_modal",
      value: defaultPromoModal(),
      updated_at: SEEN,
      updated_by: null,
    });

  test("a version that is still the row's is written, in one conditional update", async () => {
    seeded();
    const { reply, written } = await savePromoModalCore(
      "token",
      { ...form(), expectedUpdatedAt: SEEN },
      { now: () => NOW },
    );
    expect(reply).toEqual({
      ok: true,
      updatedAt: NOW_ISO,
      couponWarning: null,
    });
    expect(written).toBe(true);
    expect(settingRows()).toHaveLength(1);
    expect(settingRows()[0]).toMatchObject({
      updated_at: NOW_ISO,
      updated_by: ADMIN,
    });
    const write = store.log.find((q) => q.table === "app_settings")!;
    expect(write.chain.map((s) => s.name)).toEqual([
      "update",
      "eq",
      "eq",
      "select",
    ]);
    expect(write.chain[2]!.args).toEqual(["updated_at", SEEN]);
  });

  test("a version that is no longer the row's is stale, nothing is written, nothing dropped", async () => {
    seeded();
    const { reply, written } = await savePromoModalCore(
      "token",
      { ...form(), expectedUpdatedAt: "2026-12-02T09:00:00.000Z" },
      { now: () => NOW },
    );
    expect(reply).toEqual({ ok: false, error: "stale" });
    expect(written).toBe(false);
    expect(settingRows()[0]!.updated_at).toBe(SEEN);
  });

  test("a version asked of a row that is gone is stale too", async () => {
    const { reply } = await savePromoModalCore(
      "token",
      { ...form(), expectedUpdatedAt: SEEN },
      { now: () => NOW },
    );
    expect(reply).toEqual({ ok: false, error: "stale" });
    expect(settingRows()).toEqual([]);
  });

  test("a page that saw NO row writes only while there is none: an insert, and the key refuses the second", async () => {
    const first = await savePromoModal("token", {
      ...form(),
      expectedUpdatedAt: null,
    });
    expect(first.ok).toBe(true);
    const insert = store.log.find((q) => q.table === "app_settings")!;
    expect(insert.chain.map((s) => s.name)).toEqual(["insert"]);
    expect(settingRows()).toHaveLength(1);

    // Another administrator, who also saw no row, saves a moment later.
    const before = JSON.stringify(settingRows());
    const second = await savePromoModal("token", {
      ...form({ enabled: false }),
      expectedUpdatedAt: null,
    });
    expect(second).toEqual({ ok: false, error: "stale" });
    expect(JSON.stringify(settingRows())).toBe(before);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("a first save refused by the key is stale however the database words it: its code, or the constraint's name alone", async () => {
    for (const error of [
      { code: "23505", message: "x" },
      {
        message:
          'duplicate key value violates unique constraint "app_settings_pkey"',
      },
      {
        message: "x",
        details: "Key (key)=(promo_modal) already exists. app_settings_pkey",
      },
    ]) {
      dropped = [];
      answer = (table, kind) =>
        table === "app_settings" && kind === "insert"
          ? { data: null, error }
          : undefined;
      const reply = await savePromoModal("token", {
        ...form(),
        expectedUpdatedAt: null,
      });
      // The database answered: nothing was written, so nothing is dropped.
      expect(reply).toEqual({ ok: false, error: "stale" });
      expect(dropped).toEqual([]);
    }
  });

  test("a conditional update answered with the one row, not a list, is a save and not a stale", async () => {
    seeded();
    answer = (table, kind) =>
      table === "app_settings" && kind === "update"
        ? { data: { key: "promo_modal" }, error: null }
        : undefined;
    const reply = await savePromoModal("token", {
      ...form(),
      expectedUpdatedAt: SEEN,
    });
    expect(reply.ok).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("nothing about a version means no guard in the CORE: the path of a script or a test, an upsert", async () => {
    seeded();
    const { reply } = await savePromoModalCore("token", form(), {
      now: () => NOW,
    });
    expect(reply.ok).toBe(true);
    const write = store.log.find((q) => q.table === "app_settings")!;
    expect(write.chain[0]!.name).toBe("upsert");
  });

  test("the DOOR does not offer that path: a browser that leaves the version out is refused, whatever else it sends", async () => {
    seeded();
    const before = JSON.stringify(settingRows());
    for (const input of [
      form(),
      { ...form(), expectedUpdatedAt: undefined },
      // A Server Action drops what is `undefined` on the way: the same thing.
      JSON.parse(JSON.stringify({ ...form(), expectedUpdatedAt: undefined })),
    ]) {
      expect(await savePromoModal("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(JSON.stringify(settingRows())).toBe(before);
    expect(dropped).toEqual([]);
  });

  test("the door takes the version when it is there: a string, or null", async () => {
    expect((await savePromoModal("token", seen(form()))).ok).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
    seeded();
    expect(
      (await savePromoModal("token", { ...form(), expectedUpdatedAt: SEEN }))
        .ok,
    ).toBe(true);
  });

  test("the role is still asked before the version: a member of staff who leaves it out is forbidden, not invalid", async () => {
    role = "staff";
    expect(await savePromoModal("token", form())).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("the site is told", () => {
  test("the tag is dropped once after a save, and the answer is the save's", async () => {
    const reply = await savePromoModal("token", seen(form()));
    expect(reply.ok).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("never after a refusal: forbidden, invalid, an unknown coupon or a stale version", async () => {
    role = "staff";
    await savePromoModal("token", seen(form()));
    role = "admin";
    await savePromoModal("token", { garbage: 1 });
    store.tables.coupons!.length = 0;
    await savePromoModal("token", seen(form()));
    expect(dropped).toEqual([]);

    store.tables.coupons!.push({ id: COUPON, code: "BIENVENIDA10" });
    // The first save lands (one drop); a second page that also saw no row is
    // refused as stale and drops nothing more.
    await savePromoModal("token", { ...form(), expectedUpdatedAt: null });
    expect(dropped).toEqual(["promo-modal"]);
    const stale = await savePromoModal("token", {
      ...form(),
      expectedUpdatedAt: null,
    });
    expect(stale).toEqual({ ok: false, error: "stale" });
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("never after a write the database refused with its own answer", async () => {
    answer = (table, kind) =>
      table === "app_settings" && kind === "insert"
        ? { data: null, error: { code: "42501", message: "denied" } }
        : undefined;
    const reply = await savePromoModal("token", seen(form()));
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(dropped).toEqual([]);
  });

  test("after a write that may have landed (a gateway error with no SQLSTATE), because nobody knows", async () => {
    answer = (table, kind) =>
      table === "app_settings" && kind === "insert"
        ? { data: null, error: { message: "502 bad gateway" } }
        : undefined;
    const reply = await savePromoModal("token", seen(form()));
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("a cache that cannot be dropped never turns a saved window into an error", async () => {
    cacheFails = true;
    const reply = await savePromoModal("token", seen(form()));
    expect(reply.ok).toBe(true);
    expect(settingRows()).toHaveLength(1);
    expect(dropped).toEqual([]);
  });

  test("a write that got no answer in time may have landed: timeout, and the tag is dropped", async () => {
    answer = (table, kind) =>
      table === "app_settings" && kind === "upsert"
        ? new Promise<Answer>(() => {})
        : undefined;
    const { reply, written } = await savePromoModalCore("token", form(), {
      deadlineMs: 40,
    });
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(written).toBe(true);
  });

  test("a coupon read that got no answer in time wrote nothing", async () => {
    answer = (table) =>
      table === "coupons" ? new Promise<Answer>(() => {}) : undefined;
    const { reply, written } = await savePromoModalCore("token", form(), {
      deadlineMs: 40,
    });
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(written).toBe(false);
    expect(settingRows()).toEqual([]);
  });

  test("a session check that never answers is a timeout, with nothing begun", async () => {
    authHangs = true;
    const { reply, written } = await savePromoModalCore("token", form(), {
      deadlineMs: 40,
    });
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(written).toBe(false);
    expect(store.log).toEqual([]);
  });

  test("a client that throws is a failure that says nothing of why, and never throws", async () => {
    answer = (table) => {
      if (table === "coupons")
        throw new Error("password=hunter2 at db.internal");
      return undefined;
    };
    const reply = await savePromoModal("token", seen(form()));
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(reply)).not.toContain("hunter2");
    expect(settingRows()).toEqual([]);
  });
});

describe("what the site reads", () => {
  const stored = () => ({ ...form(), startsAt: null, endsAt: null });
  const put = (value: unknown) =>
    store.tables.app_settings!.push({
      key: "promo_modal",
      value,
      updated_at: "2026-12-01T09:00:00.000Z",
      updated_by: null,
    });

  // The site reads through `readPromoModalStrict` (the public route's reader),
  // with no handle of its own: the service key's client, replaced here.
  const settingOf = async () => {
    const reply = await readPromoModalStrict();
    if (!reply.ok) throw new Error("the setting was expected to be readable");
    return reply.setting;
  };

  test("no row is the default: switched off", async () => {
    expect(await readPromoModalStrict()).toEqual({
      ok: true,
      setting: defaultPromoModal(),
    });
  });

  test("a saved window reads back as saved", async () => {
    put(stored());
    // What is read has every field: an address that was never typed is "".
    expect(await readPromoModalStrict()).toEqual({
      ok: true,
      setting: { ...stored(), couponCode: "BIENVENIDA10" } as PromoModal,
    });
  });

  test("a value that is not a window is the default, never a throw", async () => {
    for (const bad of ["x", 7, [], {}, { ...stored(), enabled: "yes" }]) {
      store.tables.app_settings!.length = 0;
      put(bad);
      expect(await readPromoModalStrict()).toEqual({
        ok: true,
        setting: defaultPromoModal(),
      });
    }
  });

  test("a window with markup in it is not a window: it reads as the default", async () => {
    put({
      ...stored(),
      content: {
        es: text({ title: "<img src=x onerror=alert(1)>" }),
        en: text(),
      },
    });
    expect(await readPromoModalStrict()).toEqual({
      ok: true,
      setting: defaultPromoModal(),
    });
  });

  test("a read the database refused, and one that threw, are `ok: false`, never the default", async () => {
    put(stored());
    answer = (table) =>
      table === "app_settings"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await readPromoModalStrict()).toEqual({ ok: false });
    answer = () => {
      throw new Error("down");
    };
    expect(await readPromoModalStrict()).toEqual({ ok: false });
  });

  test("the default it hands back is its own object each time", async () => {
    const a = await settingOf();
    a.enabled = true;
    expect((await settingOf()).enabled).toBe(false);
  });
});

describe("what the page reads", () => {
  const put = (value: unknown, updated_at: unknown = "2026-12-01T09:00:00Z") =>
    store.tables.app_settings!.push({
      key: "promo_modal",
      value,
      updated_at,
      updated_by: null,
    });

  test.each(["staff", "partner", "client"])(
    "a %s is forbidden, and nothing is read",
    async (other) => {
      role = other;
      expect(await getPromoModal("token")).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(store.log).toEqual([]);
    },
  );

  test("no row: the default, no version, and a first save is the one that expects none", async () => {
    expect(await getPromoModal("token")).toEqual({
      ok: true,
      setting: { ...defaultPromoModal(), name: "Bienvenida · apertura" },
      updatedAt: null,
      unreadable: false,
    });
  });

  test("a saved window comes with its version, written in UTC with milliseconds", async () => {
    put({ ...form(), startsAt: null, endsAt: null });
    const reply = await getPromoModal("token");
    expect(reply).toMatchObject({
      ok: true,
      updatedAt: "2026-12-01T09:00:00.000Z",
      unreadable: false,
    });
    expect(reply.ok && reply.setting.couponCode).toBe("BIENVENIDA10");
  });

  test("a row that is not a window opens as the default, says so, and still has a version to be held to", async () => {
    put({ nonsense: true });
    expect(await getPromoModal("token")).toEqual({
      ok: true,
      setting: { ...defaultPromoModal(), name: "Bienvenida · apertura" },
      updatedAt: "2026-12-01T09:00:00.000Z",
      unreadable: true,
    });
  });

  test("a read that fails is a FAILURE, never an empty window the administrator might save over the real one", async () => {
    put({ ...form(), startsAt: null, endsAt: null });
    answer = (table) =>
      table === "app_settings"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await getPromoModal("token")).toEqual({
      ok: false,
      error: "failed",
    });
  });

  test("a row whose version cannot be read cannot be guarded, so it is a failure too", async () => {
    put({ ...form(), startsAt: null, endsAt: null }, "not a date");
    expect(await getPromoModal("token")).toEqual({
      ok: false,
      error: "failed",
    });
  });

  test("a read that gets no answer in time is a timeout", async () => {
    answer = () => new Promise<Answer>(() => {});
    expect(await readPromoModalForAdmin("token", { deadlineMs: 40 })).toEqual({
      ok: false,
      error: "timeout",
    });
  });
});
