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
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "@/lib/coupons/fake-coupon-admin-db";
import type { Step } from "@/lib/campaigns/fake-db";
import {
  defaultPromoModal,
  type PromoField,
  type PromoModalInput,
} from "./schema";

/**
 * The welcome windows of `promo_windows`, read and written for real (the six
 * actions' door and the cores and readers under it), with the session check,
 * the database and the cache replaced. What is under test: WHO may (an
 * administrator, whatever the other role), WHAT is written (the form, strict,
 * and the row exactly as meant, authored by the session's user), the coupon
 * that must exist and the warning when it would not work, that two windows
 * that are ON never share a moment (refused, naming the other, before any
 * write; and the database's own refusal read as the same), that an edit lands
 * only on the version shown, that a switch writes only the switch, that every
 * read that fails is a failure and never an empty list, and that the site's
 * cache tag is dropped after a write that may have landed and never after a
 * refusal, and that none of it touches `app_settings`, where the single window
 * of before is left for a rollback.
 *
 * The table exists on the live database (its migration is applied since
 * 2026-11-29), and a test never touches it anyway: everything stands on
 * `fake-coupon-admin-db.ts`, which does NOT simulate the exclusion constraint
 * (its refusal is answered through `answer` where a test needs it; the
 * constraint itself is tested on a real Postgres in
 * `promo-windows-migration.test.ts`).
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COUPON = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = new Date("2026-12-10T12:00:00.123Z");
const NOW_ISO = "2026-12-10T12:00:00.123Z";
const SEEN = "2026-12-01T09:00:00.000Z";

const W1 = "11111111-1111-4111-8111-111111111111";
const W2 = "22222222-2222-4222-8222-222222222222";
const W3 = "33333333-3333-4333-8333-333333333333";

const real = {
  cache: { ...(await import("next/cache")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let role: string | null = "admin";
let dropped: string[] = [];
let store: ReturnType<typeof fakeAdminDb>;
let answer: (
  table: string,
  kind: Kind,
  chain: Step[],
) => Answer | Promise<Answer> | undefined = () => undefined;

type Actions = typeof import("@/actions/promo-modal");
let actions: Actions;
let save: typeof import("./save");
let read: typeof import("./read");

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    updateTag: (tag: string) => {
      dropped.push(tag);
    },
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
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
  actions = await import("@/actions/promo-modal");
  save = await import("./save");
  read = await import("./read");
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
  promo_windows: [],
  app_settings: [],
});

beforeEach(() => {
  role = "admin";
  dropped = [];
  answer = () => undefined;
  store = fakeAdminDb(tables(), { answer: (t, k, c) => answer(t, k, c) });
});

const text = (over: Record<string, string> = {}) => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online y se descuenta al pagar.",
  button: "Reservar",
  url: "",
  ...over,
});
const content = () => ({
  es: text(),
  en: text({ title: "10 % off your first session", button: "Book" }),
});

/** What the page sends to create a window: the form, named. */
const form = (over: Partial<PromoModalInput> = {}): PromoModalInput => ({
  name: "Diciembre",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  startsAt: "2026-12-01T00:00:00.000Z",
  endsAt: "2026-12-31T23:59:59.999Z",
  content: content(),
  ...over,
});

/** A saved row, as the table holds it. */
const saved = (id: string, over: Row = {}): Row => ({
  id,
  name: `Ventana ${id.slice(0, 1)}`,
  enabled: true,
  coupon_code: null,
  delay_seconds: 5,
  starts_at: null,
  ends_at: null,
  content: content(),
  created_by: null,
  created_at: "2026-11-29T10:00:00.000Z",
  updated_by: null,
  updated_at: SEEN,
  ...over,
});

const windows = () => store.tables.promo_windows!;
const put = (...rows: Row[]) => windows().push(...rows);
const writes = (table = "promo_windows") =>
  store.log.filter(
    (q) =>
      q.table === table &&
      q.chain.some((s) =>
        ["insert", "update", "upsert", "delete"].includes(s.name),
      ),
  );
const quiet = () => spyOn(console, "error").mockImplementation(() => {});

const january = {
  startsAt: "2027-01-01T00:00:00.000Z",
  endsAt: "2027-01-31T23:59:59.999Z",
};
const december = {
  starts_at: "2026-12-01T00:00:00.000Z",
  ends_at: "2026-12-31T23:59:59.999Z",
};

describe("who may", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["listPromoWindows", () => actions.listPromoWindows("token")],
    ["getPromoWindow", () => actions.getPromoWindow("token", W1)],
    ["createPromoWindow", () => actions.createPromoWindow("token", form())],
    [
      "updatePromoWindow",
      () =>
        actions.updatePromoWindow("token", {
          id: W1,
          expectedUpdatedAt: SEEN,
          ...form(),
        }),
    ],
    [
      "setPromoWindowEnabled",
      () => actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
    ],
    ["deletePromoWindow", () => actions.deletePromoWindow("token", { id: W1 })],
  ];

  for (const other of ["staff", "partner", "client", null]) {
    test.each(calls)(
      `${other ?? "no session"}: %s is forbidden, and nothing is read, written or dropped`,
      async (_, call) => {
        role = other;
        put(saved(W1));
        expect(await call()).toEqual({ ok: false, error: "forbidden" });
        expect(store.log).toEqual([]);
        expect(dropped).toEqual([]);
      },
    );
  }

  test("the role is asked before the input is looked at", async () => {
    role = "staff";
    expect(await actions.createPromoWindow("token", { garbage: 1 })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("the public read: the windows that are on", () => {
  test("only those, by start (open starts first) then id, each with the window it holds", async () => {
    put(
      saved(W3, { ...december }),
      saved(W2, { enabled: false }),
      saved(W1, { starts_at: null, ends_at: "2026-11-30T23:59:59.999Z" }),
    );
    const reply = await read.readPromoWindowsStrict();
    expect(reply.ok && reply.windows.map((w) => w.id)).toEqual([W1, W3]);
    expect(reply.ok && reply.windows[1]!.setting.startsAt).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    const query = store.log[0]!;
    expect(query.chain.find((s) => s.name === "eq")!.args).toEqual([
      "enabled",
      true,
    ]);
    expect(
      query.chain.filter((s) => s.name === "order").map((s) => s.args),
    ).toEqual([
      ["starts_at", { ascending: true, nullsFirst: true }],
      ["id", { ascending: true }],
    ]);
  });

  test("a row the schema refuses is skipped and logged; the others still show", async () => {
    put(
      saved(W1, { content: { es: text({ title: "<b>" }), en: text() } }),
      saved(W2, { ...december }),
    );
    const loud = quiet();
    const reply = await read.readPromoWindowsStrict();
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(reply.ok && reply.windows.map((w) => w.id)).toEqual([W2]);
    expect(logged).toBeGreaterThan(0);
  });

  test("none on is a stable answer: no windows", async () => {
    put(saved(W1, { enabled: false }));
    expect(await read.readPromoWindowsStrict()).toEqual({
      ok: true,
      windows: [],
    });
  });

  test("a read the database refused, and one that threw, are `ok: false`, never 'no window'", async () => {
    put(saved(W1));
    const loud = quiet();
    answer = (table) =>
      table === "promo_windows"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await read.readPromoWindowsStrict()).toEqual({ ok: false });
    answer = () => {
      throw new Error("down");
    };
    expect(await read.readPromoWindowsStrict()).toEqual({ ok: false });
    loud.mockRestore();
  });

  test("it reads a page at a time to the end: past the thousand rows one request answers", async () => {
    for (let i = 0; i < 1_005; i++) {
      put(
        saved(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, {
          starts_at: new Date(
            Date.UTC(2027, 0, 1) + i * 86_400_000,
          ).toISOString(),
          ends_at: new Date(
            Date.UTC(2027, 0, 1) + i * 86_400_000 + 3_600_000,
          ).toISOString(),
        }),
      );
    }
    const reply = await read.readPromoWindowsStrict();
    expect(reply.ok && reply.windows).toHaveLength(1_005);
  });
});

describe("the dashboard's list", () => {
  test("every window, newest first, with its version; one that cannot be read is listed by its name with no window", async () => {
    put(
      saved(W1, { name: "Diciembre", created_at: "2026-11-01T00:00:00.000Z" }),
      saved(W2, {
        name: "  Rota  ",
        enabled: false,
        content: "x",
        created_at: "2026-11-20T00:00:00.000Z",
      }),
      saved(W3, {
        name: "Enero",
        enabled: false,
        created_at: "2026-11-25T00:00:00.000Z",
        updated_at: "2026-11-25T08:00:00+00:00",
      }),
    );
    const reply = await actions.listPromoWindows("token");
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.windows.map((w) => [w.id, w.name])).toEqual([
      [W3, "Enero"],
      [W2, "Rota"],
      [W1, "Diciembre"],
    ]);
    expect(reply.windows[0]!.updatedAt).toBe("2026-11-25T08:00:00.000Z");
    expect(reply.windows[1]!.window).toBeNull();
    expect(reply.windows[2]!.window?.name).toBe("Diciembre");
    expect(dropped).toEqual([]);
  });

  test("an empty table is an empty list", async () => {
    expect(await actions.listPromoWindows("token")).toEqual({
      ok: true,
      windows: [],
    });
  });

  test("a read that fails is a failure, never an empty list", async () => {
    put(saved(W1));
    const loud = quiet();
    answer = (table) =>
      table === "promo_windows"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await actions.listPromoWindows("token")).toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
  });

  test("a read that never answers is a timeout", async () => {
    const loud = quiet();
    answer = () => new Promise<Answer>(() => {});
    expect(
      await read.listPromoWindowsForAdmin("token", { deadlineMs: 40 }),
    ).toEqual({ ok: false, error: "timeout" });
    loud.mockRestore();
  });
});

describe("one window, for its page", () => {
  test("the window and its version, in UTC with milliseconds", async () => {
    put(
      saved(W1, {
        ...december,
        name: "Diciembre",
        updated_at: "2026-12-01T09:00:00+00:00",
      }),
    );
    const reply = await actions.getPromoWindow("token", W1);
    expect(reply).toMatchObject({
      ok: true,
      id: W1,
      updatedAt: SEEN,
      unreadable: false,
    });
    expect(reply.ok && reply.setting.name).toBe("Diciembre");
    expect(reply.ok && reply.setting.endsAt).toBe("2026-12-31T23:59:59.999Z");
  });

  test("an id in capitals is the same window", async () => {
    put(saved(W1));
    expect(
      await actions.getPromoWindow("token", W1.toUpperCase()),
    ).toMatchObject({ ok: true, id: W1 });
  });

  test.each([
    ["not-a-uuid"],
    [""],
    [null],
    [42],
    ["00000000-0000-0000-0000-000000000000"],
  ])("an id like %p names no row: not_found, with no query", async (id) => {
    expect(await actions.getPromoWindow("token", id)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(store.log).toEqual([]);
  });

  test("a window that is not there is not_found", async () => {
    expect(await actions.getPromoWindow("token", W1)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("a row the schema refuses opens as the default, under its own name, and says so", async () => {
    put(saved(W1, { name: "Rota", content: "x" }));
    expect(await actions.getPromoWindow("token", W1)).toEqual({
      ok: true,
      id: W1,
      setting: { ...defaultPromoModal(), name: "Rota" },
      updatedAt: SEEN,
      unreadable: true,
    });
  });

  test("a row whose version cannot be read cannot be saved: a failure", async () => {
    put(saved(W1, { updated_at: "not a date" }));
    expect(await actions.getPromoWindow("token", W1)).toEqual({
      ok: false,
      error: "failed",
    });
  });

  test("a read that fails is a failure, never an empty window to save over the real one", async () => {
    put(saved(W1));
    const loud = quiet();
    answer = (table) =>
      table === "promo_windows"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await actions.getPromoWindow("token", W1)).toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
  });
});

describe("creating a window", () => {
  test("writes exactly the window's columns, authored by the session's user at this instant, and answers its id", async () => {
    const outcome = await save.createPromoWindowCore(
      "token",
      form({
        name: "  Diciembre  ",
        couponCode: "bienvenida10",
        startsAt: "2026-12-01T00:00:00+00:00",
      }),
      { now: () => NOW },
    );
    expect(outcome.written).toBe(true);
    expect(outcome.reply).toMatchObject({
      ok: true,
      updatedAt: NOW_ISO,
      couponWarning: null,
    });
    expect(windows()).toHaveLength(1);
    const { id, ...row } = windows()[0]!;
    expect(outcome.reply.ok && outcome.reply.id).toBe(id as string);
    expect(row).toEqual({
      name: "Diciembre",
      enabled: true,
      coupon_code: "BIENVENIDA10",
      delay_seconds: 5,
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T23:59:59.999Z",
      content: content(),
      created_by: ADMIN,
      created_at: NOW_ISO,
      updated_by: ADMIN,
      updated_at: NOW_ISO,
    });
  });

  test("through the door, the site's tag is dropped once", async () => {
    const reply = await actions.createPromoWindow("token", form());
    expect(reply.ok).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("a form that is wrong names its field, and nothing is read or written", async () => {
    const cases: [unknown, PromoField | undefined][] = [
      [{ ...form(), name: "" }, "name"],
      [{ ...form(), name: "a".repeat(81) }, "name"],
      [{ ...form(), id: W1 }, undefined],
      [{ ...form(), expectedUpdatedAt: SEEN }, undefined],
      [{ ...form(), createdBy: ADMIN }, undefined],
      [
        form({ content: { es: text({ title: "<b>" }), en: text() } }),
        "content.es.title",
      ],
      [form({ endsAt: "2026-11-01T00:00:00.000Z" }), "endsAt"],
      ["garbage", undefined],
    ];
    for (const [input, field] of cases) {
      const reply = await actions.createPromoWindow("token", input);
      expect(reply).toEqual(
        field
          ? { ok: false, error: "invalid", field }
          : { ok: false, error: "invalid" },
      );
    }
    expect(store.log).toEqual([]);
    expect(dropped).toEqual([]);
  });

  test("a coupon that does not exist is refused on its field, before anything is written", async () => {
    const reply = await actions.createPromoWindow(
      "token",
      form({ couponCode: "NOEXISTE" }),
    );
    expect(reply).toEqual({
      ok: false,
      error: "unknown_coupon",
      field: "couponCode",
    });
    expect(writes()).toEqual([]);
    expect(dropped).toEqual([]);
  });

  test("a coupon is looked up in capitals, however it was typed", async () => {
    const reply = await actions.createPromoWindow(
      "token",
      form({ couponCode: "  bienvenida10" }),
    );
    expect(reply.ok).toBe(true);
    const query = store.log.find((q) => q.table === "coupons")!;
    expect(query.chain.find((s) => s.name === "eq")!.args).toEqual([
      "code",
      "BIENVENIDA10",
    ]);
  });

  test("a coupon that works carries no warning, and with no limit its uses are not even read", async () => {
    const { reply } = await save.createPromoWindowCore("token", form(), {
      now: () => NOW,
    });
    expect(reply).toMatchObject({ ok: true, couponWarning: null });
    expect(store.log.some((q) => q.table === "coupon_redemptions")).toBe(false);
  });

  test.each([
    ["switched off", { active: false }, "inactive"],
    ["not started", { starts_at: "2027-01-01T00:00:00.000Z" }, "not_started"],
    ["expired", { ends_at: "2026-12-01T00:00:00.000Z" }, "expired"],
  ] as const)(
    "a coupon %s is allowed, saved, and the answer says why",
    async (_name, patch, warning) => {
      Object.assign(store.tables.coupons![0]!, patch);
      const { reply, written } = await save.createPromoWindowCore(
        "token",
        form(),
        { now: () => NOW },
      );
      expect(reply).toMatchObject({
        ok: true,
        updatedAt: NOW_ISO,
        couponWarning: warning,
      });
      expect(written).toBe(true);
      expect(windows()).toHaveLength(1);
    },
  );

  test("a coupon used up is warned about, counting only the uses of bookings that are not cancelled", async () => {
    Object.assign(store.tables.coupons![0]!, { max_redemptions: 2 });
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
    const first = await save.createPromoWindowCore(
      "token",
      form({ enabled: false }),
      { now: () => NOW },
    );
    expect(first.reply).toMatchObject({ ok: true, couponWarning: "exhausted" });

    // Free one of the two: the coupon works again.
    store.tables.bookings![1]!.status = "cancelled";
    const again = await save.createPromoWindowCore(
      "token",
      form({ enabled: false }),
      { now: () => NOW },
    );
    expect(again.reply).toMatchObject({ ok: true, couponWarning: null });
  });

  test("the uses of another coupon are not this one's", async () => {
    Object.assign(store.tables.coupons![0]!, { max_redemptions: 1 });
    store.tables.bookings!.push({ id: "b1", status: "confirmed" });
    store.tables.coupon_redemptions!.push({
      id: "r1",
      coupon_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      booking_id: "b1",
    });
    const { reply } = await save.createPromoWindowCore("token", form(), {
      now: () => NOW,
    });
    expect(reply).toMatchObject({ ok: true, couponWarning: null });
  });

  test("no coupon reads no coupon", async () => {
    await actions.createPromoWindow("token", form({ couponCode: null }));
    expect(store.log.some((q) => q.table === "coupons")).toBe(false);
  });

  test("a window may be created half written, switched off, with no coupon", async () => {
    const empty = { eyebrow: "", title: "", body: "", button: "" };
    const { reply } = await save.createPromoWindowCore(
      "token",
      form({
        enabled: false,
        couponCode: null,
        content: { es: empty, en: empty },
      }),
      { now: () => NOW },
    );
    expect(reply.ok).toBe(true);
    expect(windows()).toHaveLength(1);
  });
});

describe("two windows that are on never share a moment", () => {
  test("creating one ON over another that is on is refused, NAMING it, on the dates, and nothing is written", async () => {
    put(saved(W1, { name: "Diciembre", ...december }));
    const reply = await actions.createPromoWindow(
      "token",
      form({ startsAt: "2026-12-15T00:00:00.000Z", endsAt: null }),
    );
    expect(reply).toEqual({
      ok: false,
      error: "overlaps",
      field: "startsAt",
      overlapsWith: { id: W1, name: "Diciembre" },
    });
    expect(writes()).toEqual([]);
    expect(windows()).toHaveLength(1);
    expect(dropped).toEqual([]);
  });

  test("the one named is the first by start, open starts first", async () => {
    put(
      saved(W3, {
        name: "Tercera",
        starts_at: "2026-12-20T00:00:00.000Z",
        ends_at: null,
      }),
      saved(W2, { name: "Segunda", ...december }),
      saved(W1, {
        name: "Primera",
        starts_at: null,
        ends_at: "2026-12-02T00:00:00.000Z",
      }),
    );
    const reply = await actions.createPromoWindow(
      "token",
      form({ startsAt: null, endsAt: null }),
    );
    expect(reply).toMatchObject({ overlapsWith: { id: W1, name: "Primera" } });
  });

  test("windows that are OFF are not in the way, and a window created OFF reads nobody", async () => {
    put(saved(W1, { enabled: false, ...december }));
    expect(await actions.createPromoWindow("token", form())).toMatchObject({
      ok: true,
    });
    store.log.length = 0;
    put(saved(W2, { ...december }));
    expect(
      await actions.createPromoWindow("token", form({ enabled: false })),
    ).toMatchObject({ ok: true });
    // Only the coupon was read: the windows that are on were not asked.
    expect(
      store.log.filter(
        (q) =>
          q.table === "promo_windows" &&
          !q.chain.some((s) => s.name === "insert"),
      ),
    ).toEqual([]);
  });

  test("a window that does not touch is let through: December ends, January starts", async () => {
    put(saved(W1, { ...december }));
    expect(
      await actions.createPromoWindow("token", form(january)),
    ).toMatchObject({ ok: true });
  });

  test("the database's own refusal (23P01) is `overlaps` too, with no name, nothing written, and the site is not told", async () => {
    answer = (table, kind) =>
      table === "promo_windows" && kind === "insert"
        ? {
            data: null,
            error: {
              code: "23P01",
              message:
                'conflicting key value violates exclusion constraint "promo_windows_no_overlap"',
            },
          }
        : undefined;
    const outcome = await save.createPromoWindowCore("token", form());
    expect(outcome).toEqual({
      reply: { ok: false, error: "overlaps", field: "startsAt" },
      written: false,
    });
    expect(await actions.createPromoWindow("token", form())).toEqual({
      ok: false,
      error: "overlaps",
      field: "startsAt",
    });
    expect(dropped).toEqual([]);
  });

  test("the constraint's name alone, wherever the client put it, is read the same", async () => {
    answer = (table, kind) =>
      table === "promo_windows" && kind === "insert"
        ? {
            data: null,
            error: { message: "wrapped: promo_windows_no_overlap" },
          }
        : undefined;
    const outcome = await save.createPromoWindowCore("token", form());
    expect(outcome.reply).toMatchObject({ error: "overlaps" });
    expect(outcome.written).toBe(false);
  });

  test("a read of the windows that are on that fails stops the save: it is never let through on a guess", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "promo_windows" && kind === "select"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await actions.createPromoWindow("token", form())).toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
    expect(writes()).toEqual([]);
    expect(dropped).toEqual([]);
  });
});

describe("when a write does not answer cleanly", () => {
  test("an error with no SQLSTATE may have landed: `failed`, and the site is told", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "promo_windows" && kind === "insert"
        ? { data: null, error: { message: "502 Bad Gateway" } }
        : undefined;
    const outcome = await save.createPromoWindowCore("token", form());
    expect(outcome).toEqual({
      reply: { ok: false, error: "failed" },
      written: true,
    });
    await actions.createPromoWindow("token", form());
    loud.mockRestore();
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("an error the database answered (a SQLSTATE) wrote nothing: `failed`, and the site is not told", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "promo_windows" && kind === "insert"
        ? { data: null, error: { code: "23514", message: "check" } }
        : undefined;
    expect(await save.createPromoWindowCore("token", form())).toEqual({
      reply: { ok: false, error: "failed" },
      written: false,
    });
    loud.mockRestore();
  });

  test("a write that never answers is a timeout that may have landed", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "promo_windows" && kind === "insert"
        ? new Promise<Answer>(() => {})
        : undefined;
    expect(
      await save.createPromoWindowCore("token", form(), { deadlineMs: 40 }),
    ).toEqual({ reply: { ok: false, error: "timeout" }, written: true });
    loud.mockRestore();
  });

  test("a coupon read that never answers is a timeout that wrote nothing", async () => {
    const loud = quiet();
    answer = (table) =>
      table === "coupons" ? new Promise<Answer>(() => {}) : undefined;
    expect(
      await save.createPromoWindowCore("token", form(), { deadlineMs: 40 }),
    ).toEqual({ reply: { ok: false, error: "timeout" }, written: false });
    loud.mockRestore();
    expect(windows()).toEqual([]);
  });

  test("the database's text never reaches the answer", async () => {
    const loud = quiet();
    answer = (table) => {
      if (table === "coupons")
        throw new Error("password=hunter2 at db.internal");
      return undefined;
    };
    const reply = await actions.createPromoWindow("token", form());
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(reply)).not.toContain("hunter2");
  });
});

describe("editing a window", () => {
  const edit = (
    over: Partial<PromoModalInput> = {},
    version: unknown = SEEN,
  ) => ({
    id: W1,
    expectedUpdatedAt: version,
    ...form(over),
  });

  test("ONE conditional update on the id and the version shown, writing the window and who and when", async () => {
    put(
      saved(W1, {
        ...december,
        created_by: "someone",
        created_at: "2026-11-01T00:00:00.000Z",
      }),
    );
    const outcome = await save.updatePromoWindowCore(
      "token",
      edit({ name: "Navidad" }),
      { now: () => NOW },
    );
    expect(outcome).toEqual({
      reply: { ok: true, id: W1, updatedAt: NOW_ISO, couponWarning: null },
      written: true,
    });
    const update = writes()[0]!;
    expect(
      update.chain.filter((s) => s.name === "eq").map((s) => s.args),
    ).toEqual([
      ["id", W1],
      ["updated_at", SEEN],
    ]);
    expect(windows()[0]).toEqual({
      id: W1,
      name: "Navidad",
      enabled: true,
      coupon_code: "BIENVENIDA10",
      delay_seconds: 5,
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T23:59:59.999Z",
      content: content(),
      // Who created it, and when, is never rewritten.
      created_by: "someone",
      created_at: "2026-11-01T00:00:00.000Z",
      updated_by: ADMIN,
      updated_at: NOW_ISO,
    });
  });

  test("through the door, the tag is dropped once", async () => {
    put(saved(W1, { ...december }));
    expect(await actions.updatePromoWindow("token", edit())).toMatchObject({
      ok: true,
    });
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("a version that is no longer the row's is stale, and nothing is written", async () => {
    put(saved(W1, { ...december, updated_at: "2026-12-05T00:00:00.000Z" }));
    const outcome = await save.updatePromoWindowCore("token", edit());
    expect(outcome).toEqual({
      reply: { ok: false, error: "stale" },
      written: false,
    });
    expect(windows()[0]!.name).toBe("Ventana 1");
    expect(await actions.updatePromoWindow("token", edit())).toEqual({
      ok: false,
      error: "stale",
    });
    expect(dropped).toEqual([]);
  });

  test("a window that is gone is not_found", async () => {
    expect(await save.updatePromoWindowCore("token", edit())).toEqual({
      reply: { ok: false, error: "not_found" },
      written: false,
    });
  });

  test("a version is REQUIRED: none, null, or one that is not an instant with milliseconds is invalid", async () => {
    put(saved(W1));
    const { expectedUpdatedAt, ...unversioned } = edit();
    void expectedUpdatedAt;
    for (const input of [
      unversioned,
      edit({}, null),
      edit({}, "2026-12-01T09:00:00Z"),
      edit({}, 7),
      { ...edit(), id: "not-a-uuid" },
      { ...edit(), id: undefined },
      "garbage",
    ]) {
      expect(await actions.updatePromoWindow("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(writes()).toEqual([]);
  });

  test("the form's own refusals name their field", async () => {
    put(saved(W1));
    expect(
      await actions.updatePromoWindow("token", edit({ name: " " })),
    ).toEqual({
      ok: false,
      error: "invalid",
      field: "name",
    });
    expect(
      await actions.updatePromoWindow("token", { ...edit(), extra: 1 }),
    ).toEqual({ ok: false, error: "invalid" });
  });

  test("its own dates are never in its way: an edit that keeps a window on over the same span goes through", async () => {
    put(saved(W1, { ...december }));
    expect(await actions.updatePromoWindow("token", edit())).toMatchObject({
      ok: true,
    });
  });

  test("moving it onto another window that is on is refused, naming the other", async () => {
    put(
      saved(W1, { ...december }),
      saved(W2, {
        name: "Enero",
        starts_at: january.startsAt,
        ends_at: january.endsAt,
      }),
    );
    expect(
      await actions.updatePromoWindow(
        "token",
        edit({ endsAt: "2027-01-05T00:00:00.000Z" }),
      ),
    ).toEqual({
      ok: false,
      error: "overlaps",
      field: "startsAt",
      overlapsWith: { id: W2, name: "Enero" },
    });
    expect(writes()).toEqual([]);
  });

  test("switched off in the edit, it may share dates with anybody", async () => {
    put(saved(W1, { ...december }), saved(W2, { ...december }));
    expect(
      await actions.updatePromoWindow("token", edit({ enabled: false })),
    ).toMatchObject({ ok: true });
  });

  test("the database's refusal of the update is `overlaps`", async () => {
    put(saved(W1, { ...december }));
    answer = (table, kind) =>
      table === "promo_windows" && kind === "update"
        ? { data: null, error: { code: "23P01", message: "x" } }
        : undefined;
    expect(await save.updatePromoWindowCore("token", edit())).toEqual({
      reply: { ok: false, error: "overlaps", field: "startsAt" },
      written: false,
    });
  });
});

describe("the switch", () => {
  test("off writes the switch, the instant and the administrator, and nothing else", async () => {
    put(
      saved(W1, {
        name: "Diciembre",
        ...december,
        coupon_code: "BIENVENIDA10",
      }),
    );
    const before = { ...windows()[0]! };
    const outcome = await save.setPromoWindowEnabledCore(
      "token",
      { id: W1, enabled: false },
      { now: () => NOW },
    );
    expect(outcome).toEqual({
      reply: { ok: true, id: W1, updatedAt: NOW_ISO, couponWarning: null },
      written: true,
    });
    const update = writes()[0]!;
    expect(update.chain.find((s) => s.name === "update")!.args[0]).toEqual({
      enabled: false,
      updated_by: ADMIN,
      updated_at: NOW_ISO,
    });
    expect(windows()[0]).toEqual({
      ...before,
      enabled: false,
      updated_by: ADMIN,
      updated_at: NOW_ISO,
    });
    // Switching off reads nothing first: it is never refused for its dates.
    expect(store.log).toHaveLength(1);
  });

  test("on, alone, goes through and says what its coupon is like", async () => {
    Object.assign(store.tables.coupons![0]!, {
      ends_at: "2026-01-01T00:00:00.000Z",
    });
    put(saved(W1, { enabled: false, coupon_code: "BIENVENIDA10" }));
    expect(
      await save.setPromoWindowEnabledCore(
        "token",
        { id: W1, enabled: true },
        { now: () => NOW },
      ),
    ).toEqual({
      reply: { ok: true, id: W1, updatedAt: NOW_ISO, couponWarning: "expired" },
      written: true,
    });
    expect(windows()[0]!.enabled).toBe(true);
  });

  test("on over another window that is on is refused, naming it, and it stays off", async () => {
    put(
      saved(W1, { enabled: false, ...december }),
      saved(W2, { name: "Siempre", starts_at: null, ends_at: null }),
    );
    expect(
      await actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
    ).toEqual({
      ok: false,
      error: "overlaps",
      field: "startsAt",
      overlapsWith: { id: W2, name: "Siempre" },
    });
    expect(windows()[0]!.enabled).toBe(false);
    expect(writes()).toEqual([]);
    expect(dropped).toEqual([]);
  });

  test("on for a window that is not there is not_found, off too", async () => {
    expect(
      await actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await save.setPromoWindowEnabledCore("token", { id: W1, enabled: false }),
    ).toEqual({ reply: { ok: false, error: "not_found" }, written: false });
  });

  test("on with a coupon that is gone is refused", async () => {
    put(saved(W1, { enabled: false, coupon_code: "NOEXISTE" }));
    expect(
      await actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
    ).toEqual({ ok: false, error: "unknown_coupon" });
    expect(windows()[0]!.enabled).toBe(false);
  });

  describe("a window that asks for an address and names no coupon", () => {
    const captureContent = () => ({
      kind: "capture",
      es: { ...text(), topLine: "Bienvenida a Essentia", fineprint: "" },
      en: { ...text({ button: "Book" }), topLine: "", fineprint: "" },
    });

    test("on is refused as the save refuses it (`invalid` on the coupon), nothing is written and the tag stays", async () => {
      put(
        saved(W1, {
          enabled: false,
          coupon_code: null,
          content: captureContent(),
        }),
      );
      expect(
        await actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
      ).toEqual({ ok: false, error: "invalid", field: "couponCode" });
      expect(windows()[0]!.enabled).toBe(false);
      expect(writes()).toEqual([]);
      expect(dropped).toEqual([]);
    });

    test("the same window with a coupon goes on", async () => {
      put(
        saved(W1, {
          enabled: false,
          coupon_code: "BIENVENIDA10",
          content: captureContent(),
        }),
      );
      expect(
        await actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
      ).toMatchObject({ ok: true, id: W1 });
      expect(windows()[0]!.enabled).toBe(true);
    });

    test("a button window with no coupon still goes on: it is an announcement", async () => {
      put(saved(W1, { enabled: false, coupon_code: null }));
      expect(
        await actions.setPromoWindowEnabled("token", { id: W1, enabled: true }),
      ).toMatchObject({ ok: true, id: W1 });
    });

    test("one left on (by hand, or by an older build) still READS: listed with its window, opened with its own texts, and it can be switched off", async () => {
      put(
        saved(W1, {
          name: "Captación",
          enabled: true,
          coupon_code: null,
          content: captureContent(),
        }),
      );
      const list = await actions.listPromoWindows("token");
      expect(list.ok && list.windows[0]!.window?.content.kind).toBe("capture");
      const page = await actions.getPromoWindow("token", W1);
      expect(page).toMatchObject({ ok: true, unreadable: false });
      expect(page.ok && page.setting.content.es.topLine).toBe(
        "Bienvenida a Essentia",
      );
      expect(
        await actions.setPromoWindowEnabled("token", {
          id: W1,
          enabled: false,
        }),
      ).toMatchObject({ ok: true, id: W1 });
      expect(windows()[0]!.enabled).toBe(false);
    });

    test("its page cannot save it on without a coupon: the save names the coupon", async () => {
      put(
        saved(W1, {
          enabled: true,
          coupon_code: null,
          content: captureContent(),
        }),
      );
      expect(
        await actions.updatePromoWindow("token", {
          id: W1,
          expectedUpdatedAt: SEEN,
          ...form({ couponCode: null, content: captureContent() as never }),
        }),
      ).toEqual({ ok: false, error: "invalid", field: "couponCode" });
      expect(writes()).toEqual([]);
    });
  });

  test("strict: the id a uuid, the switch a real boolean, no other key", async () => {
    put(saved(W1));
    for (const input of [
      { id: W1, enabled: "true" },
      { id: W1 },
      { id: "x", enabled: true },
      { id: W1, enabled: true, name: "x" },
      null,
    ]) {
      expect(await actions.setPromoWindowEnabled("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(store.log).toEqual([]);
  });

  test("through the door, a switch that wrote drops the tag", async () => {
    put(saved(W1));
    await actions.setPromoWindowEnabled("token", { id: W1, enabled: false });
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("the database's refusal of the switch is `overlaps`", async () => {
    put(saved(W1, { enabled: false }));
    answer = (table, kind) =>
      table === "promo_windows" && kind === "update"
        ? { data: null, error: { code: "23P01", message: "x" } }
        : undefined;
    expect(
      await save.setPromoWindowEnabledCore("token", { id: W1, enabled: true }),
    ).toEqual({
      reply: { ok: false, error: "overlaps", field: "startsAt" },
      written: false,
    });
  });
});

describe("deleting a window", () => {
  test("deletes that one, on or off, and the tag is dropped", async () => {
    put(saved(W1), saved(W2, { enabled: false }));
    expect(await actions.deletePromoWindow("token", { id: W1 })).toEqual({
      ok: true,
    });
    expect(windows().map((w) => w.id)).toEqual([W2]);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("one that is not there is not_found, and the site is not told", async () => {
    expect(await save.deletePromoWindowCore("token", { id: W1 })).toEqual({
      reply: { ok: false, error: "not_found" },
      written: false,
    });
    expect(await actions.deletePromoWindow("token", { id: W1 })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(dropped).toEqual([]);
  });

  test("strict: `{ id }` and nothing else", async () => {
    put(saved(W1));
    for (const input of [{ id: "x" }, { id: W1, force: true }, {}, W1]) {
      expect(await actions.deletePromoWindow("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(windows()).toHaveLength(1);
  });
});

describe("the single window of before", () => {
  test("no read or write of a window touches `app_settings`: the payments row and the old window's stay as they were", async () => {
    const before: Row[] = [
      {
        key: "payments",
        value: { fullPaymentDiscountPercent: 0 },
        updated_at: "2026-11-03T08:21:35.290Z",
        updated_by: null,
      },
      {
        key: "promo_modal",
        value: { ...defaultPromoModal(), enabled: true },
        updated_at: SEEN,
        updated_by: null,
      },
    ];
    store.tables.app_settings!.push(...structuredClone(before));
    put(saved(W1, { enabled: false }));
    await read.readPromoWindowsStrict();
    await actions.listPromoWindows("token");
    await actions.getPromoWindow("token", W1);
    expect(
      (await actions.createPromoWindow("token", form({ enabled: false }))).ok,
    ).toBe(true);
    expect(
      (
        await actions.updatePromoWindow("token", {
          id: W1,
          expectedUpdatedAt: SEEN,
          ...form({ enabled: false }),
        })
      ).ok,
    ).toBe(true);
    expect(
      (await actions.setPromoWindowEnabled("token", { id: W1, enabled: false }))
        .ok,
    ).toBe(true);
    expect((await actions.deletePromoWindow("token", { id: W1 })).ok).toBe(
      true,
    );
    expect(store.log.filter((q) => q.table === "app_settings")).toEqual([]);
    expect(store.tables.app_settings).toEqual(before);
  });
});

describe("the row a save writes: the shape production reads", () => {
  // Production reads `content` and each language with a STRICT schema: a row
  // with a key it does not know is unreadable to it, and the live site loses
  // the window. So a button window is written to its row EXACTLY as before.
  const stray = (over: Record<string, string> = {}) => ({
    ...text(),
    topLine: "Antes era una ventana que pide el correo",
    fineprint: "Letra pequeña de antes",
    ...over,
  });
  const leaks = (row: Row) => {
    const wire = JSON.stringify(row.content);
    return {
      kind: wire.includes('"kind"'),
      topLine: wire.includes("topLine"),
      fineprint: wire.includes("fineprint"),
    };
  };
  const clean = { kind: false, topLine: false, fineprint: false };

  test("a window created as a button has no kind, no top line and no small print in its row, even if the request still carries the lines of an earlier capture window", async () => {
    for (const kind of [undefined, "button" as const]) {
      windows().length = 0;
      const reply = await actions.createPromoWindow(
        "token",
        form({
          content: {
            ...(kind ? { kind } : {}),
            es: stray(),
            en: stray({ title: "10 % off", button: "Book" }),
          },
        }),
      );
      expect(reply.ok).toBe(true);
      expect(windows()).toHaveLength(1);
      expect(leaks(windows()[0]!)).toEqual(clean);
      expect(Object.keys(windows()[0]!.content as object)).toEqual([
        "es",
        "en",
      ]);
    }
  });

  test("an edit of a button window writes the same shape: the lines of an earlier capture window are dropped, never kept", async () => {
    put(saved(W1));
    const reply = await actions.updatePromoWindow("token", {
      id: W1,
      expectedUpdatedAt: SEEN,
      ...form({ content: { es: stray(), en: stray() } }),
    });
    expect(reply.ok).toBe(true);
    expect(leaks(windows()[0]!)).toEqual(clean);
  });

  test("a window made a capture window is written with its kind and its two lines, and reads back as a capture window (saving it never turns it into a button)", async () => {
    const reply = await actions.createPromoWindow(
      "token",
      form({
        content: {
          kind: "capture",
          es: stray({ topLine: "Bienvenida a Essentia", fineprint: "Válido." }),
          en: stray({ topLine: "Welcome", fineprint: "Valid." }),
        },
      }),
    );
    expect(reply.ok).toBe(true);
    expect(leaks(windows()[0]!)).toEqual({
      kind: true,
      topLine: true,
      fineprint: true,
    });
    const back = await read.readPromoWindowsStrict();
    expect(back.ok && back.windows[0]!.setting.content.kind).toBe("capture");
    expect(back.ok && back.windows[0]!.setting.content.es.topLine).toBe(
      "Bienvenida a Essentia",
    );
  });

  test("switching a capture window on with no coupon is refused before anything is written", async () => {
    const reply = await actions.createPromoWindow(
      "token",
      form({
        couponCode: null,
        content: { kind: "capture", es: stray(), en: stray() },
      }),
    );
    expect(reply.ok).toBe(false);
    expect(windows()).toHaveLength(0);
    expect(writes()).toEqual([]);
  });
});
