import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { z } from "zod";
import {
  fakeAdminDb,
  kindOf,
  type Answer,
  type Kind,
  type Row,
} from "@/lib/coupons/fake-coupon-admin-db";
import { newClientConditions } from "@/lib/coupons/eligibility";
import { TOOL_ACCESS } from "@/lib/mcp/access";
import type { ToolResult, ToolServer } from "@/lib/mcp/tool";

/**
 * The five tools of coupons and the welcome windows, run for real through
 * the role gate (`defineTool`) over the in-memory database the coupon code is
 * tested with. What is under test: who may use them (administrators only, and
 * nothing is read before the role is checked: the uses carry customers'
 * addresses), the exact answer of each (keys and figures), the paging, the
 * ways a call can be wrong or fail, that a read that fails is an error and
 * never a list or a window that looks complete, and that what a window shows
 * is what the public route's own loader and decision answer for that row.
 *
 * `coupons` and `coupon_redemptions` are fakes of tables that the live database
 * has (the migration is applied) but this suite cannot see, and so is
 * `promo_windows` (its migration is applied since 2026-11-29): see
 * `fake-coupon-admin-db.ts` for what a fake cannot show (the embed through the
 * foreign key, PostgREST's own parsing of a filter). The clock is pinned.
 * Modules are put back afterwards.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const C1 = "c0000001-0000-4000-8000-000000000001";
const C2 = "c0000002-0000-4000-8000-000000000002";
const C3 = "c0000003-0000-4000-8000-000000000003";
const C4 = "c0000004-0000-4000-8000-000000000004";
const C5 = "c0000005-0000-4000-8000-000000000005";
const C6 = "c0000006-0000-4000-8000-000000000006";
const C7 = "c0000007-0000-4000-8000-000000000007";
const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const GONE = "6f1c2a3e-1111-4222-8333-444455556662";
const TIER = "7a2d3b4f-2222-4333-8444-555566667777";
const TIER_UNKNOWN = "99999999-9999-4999-8999-999999999999";
const NOW = new Date("2026-12-15T12:00:00.000Z");

/**
 * What a tool answers is JSON that a test reads by key; typing every shape
 * here would only restate the assertions that pin their keys.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Shaped = any;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let store: ReturnType<typeof fakeAdminDb>;
let answer: (
  table: string,
  kind: Kind,
) => Answer | undefined | Promise<Answer | undefined> = () => undefined;

type Registered = {
  config: { inputSchema: z.ZodRawShape };
  run: (args: unknown, extra: unknown) => Promise<ToolResult>;
};
const tools = new Map<string, Registered>();

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: store.db }),
  }));
  const { registerCouponTools } = await import("./coupons");
  const server: ToolServer = {
    registerTool(name, config, callback) {
      tools.set(name, {
        config,
        run: async (args, extra) =>
          (await (callback as (a: unknown, e: unknown) => Promise<ToolResult>)(
            args,
            extra,
          )) as ToolResult,
      });
    },
  };
  registerCouponTools(server);
  setSystemTime(NOW);
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  setSystemTime();
});

beforeEach(() => {
  answer = () => undefined;
  store = fakeAdminDb(
    {
      coupons: [],
      coupon_redemptions: [],
      bookings: [],
      service_settings: [],
      service_tiers: [],
      campaign_segments: [],
      app_settings: [],
      promo_windows: [],
    },
    { answer: (table, kind) => answer(table, kind) },
  );
});

const as = (role: string | undefined) => ({
  authInfo: { scopes: ["mcp:read"], extra: { userId: ADMIN, role } },
});

/** Calls a tool the way the SDK does: the arguments go through its schema first. */
async function call(
  name: string,
  args: Record<string, unknown> = {},
  // `null` is a caller with no role at all (a default would swallow `undefined`).
  role: string | null = "admin",
): Promise<ToolResult> {
  const tool = tools.get(name);
  if (!tool) throw new Error(`no tool ${name}`);
  const parsed = z.object(tool.config.inputSchema).parse(args);
  return tool.run(parsed, as(role ?? undefined));
}

const body = (result: ToolResult) => {
  expect(result.isError).toBeUndefined();
  return JSON.parse(result.content[0]!.text) as Shaped;
};
const failure = (result: ToolResult) => {
  expect(result.isError).toBe(true);
  return result.content[0]!.text;
};

const coupon = (over: Row = {}): Row => ({
  id: C1,
  code: "WELCOME10",
  name: "Welcome",
  discount_type: "percent",
  discount_value: 10,
  service_ids: [],
  tier_ids: [],
  starts_at: null,
  ends_at: null,
  max_redemptions: null,
  max_per_client: 1,
  eligibility: { kind: "everyone" },
  active: true,
  created_at: "2026-11-01T09:00:00+00:00",
  updated_at: "2026-11-02T09:00:00+00:00",
  created_by: ADMIN,
  ...over,
});
const put = (...rows: Row[]) => store.tables.coupons!.push(...rows);

let serial = 0;
function redeem(couponId: string, status: string | undefined, over: Row = {}) {
  const n = ++serial;
  const booking = `b${String(n).padStart(7, "0")}`;
  if (status !== undefined) {
    store.tables.bookings!.push({
      id: booking,
      status,
      payment_status: "paid",
      amount_paid_eur: 63,
    });
  }
  store.tables.coupon_redemptions!.push({
    id: `r${String(n).padStart(7, "0")}`,
    coupon_id: couponId,
    booking_id: booking,
    email: "ana@x.com",
    code: "WELCOME10",
    list_cents: 7_000,
    discount_cents: 700,
    final_cents: 6_300,
    created_at: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T10:00:00+00:00`,
    ...over,
  });
}

/** Every table the tools touch, so a role that is refused is seen to read none. */
const touched = () => store.log.map((q) => q.table);

const quiet = () => spyOn(console, "error").mockImplementation(() => {});

const NAMES = [
  "list_coupons",
  "get_coupon",
  "list_coupon_uses",
  "list_welcome_windows",
  "get_welcome_window",
] as const;
const ARGS: Record<(typeof NAMES)[number], Record<string, unknown>> = {
  list_coupons: {},
  get_coupon: { id: C1 },
  list_coupon_uses: { id: C1 },
  list_welcome_windows: {},
  get_welcome_window: {},
};

describe("who may use them", () => {
  test("the five are registered, and by the role table they are the administrator's alone", () => {
    expect([...tools.keys()].sort()).toEqual([...NAMES].sort());
    for (const name of NAMES) expect(TOOL_ACCESS[name]).toEqual(["admin"]);
  });

  test("an administrator is served by each", async () => {
    put(coupon());
    for (const name of NAMES) {
      const result = await call(name, ARGS[name]);
      expect({ name, error: result.isError }).toEqual({
        name,
        error: undefined,
      });
    }
  });

  test.each(["staff", "partner", "client", "", null])(
    "%p is refused by every tool, before anything is read",
    async (role) => {
      put(coupon());
      redeem(C1, "confirmed");
      for (const name of NAMES) {
        const result = await call(name, ARGS[name], role);
        expect(failure(result)).toContain("Forbidden");
        // Nothing of the customers' addresses, nor of the discounts, was read.
        expect(result.content[0]!.text).not.toContain("ana@x.com");
      }
      expect(touched()).toEqual([]);
    },
  );

  test("a call with no authorization at all is refused too", async () => {
    for (const name of NAMES) {
      const tool = tools.get(name)!;
      const parsed = z.object(tool.config.inputSchema).parse(ARGS[name]);
      expect(failure(await tool.run(parsed, {}))).toContain("Forbidden");
    }
    expect(touched()).toEqual([]);
  });
});

describe("list_coupons", () => {
  function seed() {
    put(
      coupon({ id: C1, code: "WELCOME10", name: "Bienvenida" }),
      coupon({
        id: C2,
        code: "FIXED5",
        name: "Cinco euros",
        discount_type: "fixed",
        discount_value: 500,
        service_ids: ["manual-therapies", "gone-service"],
        tier_ids: [TIER, TIER_UNKNOWN],
        starts_at: "2026-12-01T00:00:00+00:00",
        ends_at: "2026-12-31T23:59:59.999+00:00",
        max_redemptions: 50,
        max_per_client: 2,
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: true,
            newsletterOnly: true,
          }),
        },
        created_at: "2026-11-20T09:00:00+00:00",
      }),
      coupon({
        id: C3,
        code: "OLD",
        name: "Pasado",
        ends_at: "2026-11-30T23:59:59.999+00:00",
        created_at: "2026-11-03T09:00:00+00:00",
      }),
      coupon({
        id: C4,
        code: "OFF",
        name: "Apagado",
        active: false,
        created_at: "2026-11-04T09:00:00+00:00",
      }),
      coupon({
        id: C5,
        code: "FULL",
        name: "Agotado",
        max_redemptions: 2,
        created_at: "2026-11-05T09:00:00+00:00",
      }),
      coupon({
        id: C6,
        code: "SOON",
        name: "Pronto",
        starts_at: "2027-01-01T00:00:00+00:00",
        created_at: "2026-11-06T09:00:00+00:00",
      }),
      coupon({
        id: C7,
        code: "SEGMENTED",
        name: "Para el segmento",
        eligibility: { kind: "segment", segmentId: SEGMENT },
        created_at: "2026-11-07T09:00:00+00:00",
      }),
    );
    redeem(C5, "confirmed");
    redeem(C5, "pending");
    // A cancelled use frees its place: it is not counted.
    redeem(C5, "cancelled");
    store.tables.service_settings!.push({
      id: "manual-therapies",
      title: "Manual therapies",
    });
    store.tables.service_tiers!.push({
      id: TIER,
      service_id: "manual-therapies",
      label: "Deep tissue 60",
    });
    store.tables.campaign_segments!.push({ id: SEGMENT, name: "Clientes ES" });
  }

  test("the page, newest first, with the exact keys of a coupon", async () => {
    seed();
    const list = body(await call("list_coupons"));
    expect(Object.keys(list).sort()).toEqual([
      "coupons",
      "limit",
      "offset",
      "total",
    ]);
    expect(list.total).toBe(7);
    expect(list.offset).toBe(0);
    expect(list.limit).toBe(20);
    expect(list.coupons.map((c: Shaped) => c.code)).toEqual([
      "FIXED5",
      "SEGMENTED",
      "SOON",
      "FULL",
      "OFF",
      "OLD",
      "WELCOME10",
    ]);
    for (const shaped of list.coupons) {
      expect(Object.keys(shaped).sort()).toEqual([
        "active",
        "applies_to",
        "code",
        "discount",
        "ends_at",
        "ends_on",
        "id",
        "max_per_client",
        "max_redemptions",
        "name",
        "segment",
        "segment_missing",
        "starts_at",
        "starts_on",
        "state",
        "uses",
        "uses_left",
        "who",
      ]);
    }
  });

  test("a fixed coupon in euros, its scope by name with the ids, who it is for, and its dates both ways", async () => {
    seed();
    const list = body(await call("list_coupons", { search: "fixed5" }));
    expect(list.total).toBe(1);
    expect(list.coupons[0]).toEqual({
      id: C2,
      code: "FIXED5",
      name: "Cinco euros",
      discount: { type: "fixed", amount_eur: 5 },
      applies_to: {
        everything: false,
        services: [
          { id: "manual-therapies", name: "Manual therapies" },
          { id: "gone-service", name: null },
        ],
        treatments: [
          { id: TIER, name: "Deep tissue 60", service: "Manual therapies" },
          { id: TIER_UNKNOWN, name: null, service: null },
        ],
      },
      who: "new_clients_and_newsletter",
      segment: null,
      segment_missing: false,
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T23:59:59.999Z",
      starts_on: "2026-12-01",
      ends_on: "2026-12-31",
      max_redemptions: 50,
      max_per_client: 2,
      uses: 0,
      uses_left: 50,
      active: true,
      state: "active",
    });
  });

  test("a coupon for everyone applies to everything, and a segment is named", async () => {
    seed();
    const all = body(await call("list_coupons")).coupons as Shaped[];
    const welcome = all.find((c) => c.code === "WELCOME10");
    expect(welcome.applies_to).toEqual({
      everything: true,
      services: [],
      treatments: [],
    });
    expect(welcome.who).toBe("everyone");
    expect(welcome.discount).toEqual({ type: "percent", percent: 10 });
    const segmented = all.find((c) => c.code === "SEGMENTED");
    expect([segmented.who, segmented.segment]).toEqual([
      "segment",
      { id: SEGMENT, name: "Clientes ES" },
    ]);
  });

  test("a segment that is gone is flagged, with no name", async () => {
    put(
      coupon({
        eligibility: { kind: "segment", segmentId: GONE },
      }),
    );
    const [only] = body(await call("list_coupons")).coupons;
    expect(only.segment).toEqual({ id: GONE, name: null });
    expect(only.segment_missing).toBe(true);
  });

  test("each status is the derived state, and a use of a cancelled booking is not a use", async () => {
    seed();
    const codes = async (status: string) =>
      (body(await call("list_coupons", { status })).coupons as Shaped[])
        .map((c) => c.code)
        .sort();
    expect(await codes("active")).toEqual(["FIXED5", "SEGMENTED", "WELCOME10"]);
    expect(await codes("inactive")).toEqual(["OFF"]);
    expect(await codes("expired")).toEqual(["OLD"]);
    expect(await codes("not_started")).toEqual(["SOON"]);
    expect(await codes("exhausted")).toEqual(["FULL"]);
    expect((await codes("all")).length).toBe(7);
    const full = (
      body(await call("list_coupons", { search: "FULL" })).coupons as Shaped[]
    )[0];
    expect([full.uses, full.uses_left, full.state]).toEqual([
      2,
      0,
      "exhausted",
    ]);
  });

  test("search is a part of the code or the name, whatever the case or the accents", async () => {
    seed();
    const found = async (search: string) =>
      (body(await call("list_coupons", { search })).coupons as Shaped[]).map(
        (c) => c.code,
      );
    expect(await found("bienv")).toEqual(["WELCOME10"]);
    expect(await found("CINCO")).toEqual(["FIXED5"]);
    expect(await found("segmento")).toEqual(["SEGMENTED"]);
    expect(await found("zzz")).toEqual([]);
  });

  test("the paging is the others': limit and offset slice the matches, and total says how many there are", async () => {
    seed();
    const first = body(await call("list_coupons", { limit: 3 }));
    expect(first.coupons.map((c: Shaped) => c.code)).toEqual([
      "FIXED5",
      "SEGMENTED",
      "SOON",
    ]);
    expect(first.total).toBe(7);
    const second = body(await call("list_coupons", { limit: 3, offset: 3 }));
    expect(second.coupons.map((c: Shaped) => c.code)).toEqual([
      "FULL",
      "OFF",
      "OLD",
    ]);
    expect([second.offset, second.limit]).toEqual([3, 3]);
    const past = body(await call("list_coupons", { offset: 100 }));
    expect([past.total, past.coupons]).toEqual([7, []]);
  });

  test("the bounds of the paging are the shared ones", async () => {
    const schema = z.object(tools.get("list_coupons")!.config.inputSchema);
    expect(schema.safeParse({ limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ limit: 51 }).success).toBe(false);
    expect(schema.safeParse({ offset: -1 }).success).toBe(false);
    expect(schema.safeParse({ status: "bogus" }).success).toBe(false);
    expect(schema.parse({})).toEqual({ status: "all", limit: 20, offset: 0 });
  });

  test("no coupons is an empty page, not an error", async () => {
    expect(body(await call("list_coupons"))).toEqual({
      total: 0,
      offset: 0,
      limit: 20,
      coupons: [],
    });
  });

  test("the names are read only for the coupons on the page", async () => {
    seed();
    store.log.length = 0;
    await call("list_coupons", { limit: 1, offset: 6 });
    // The last page holds WELCOME10, which names no service, session type or segment.
    const named = store.log.filter((q) =>
      ["service_settings", "service_tiers", "campaign_segments"].includes(
        q.table,
      ),
    );
    expect(named.every((q) => kindOf(q.chain) === "select")).toBe(true);
    expect(store.log.some((q) => q.table === "service_tiers")).toBe(false);
  });

  test("a read that fails is an error, never a list that looks complete, and the database's text is not repeated", async () => {
    const loud = quiet();
    seed();
    answer = (table) =>
      table === "coupon_redemptions"
        ? { data: null, error: { message: 'relation "secret_table" is gone' } }
        : undefined;
    const text = failure(await call("list_coupons"));
    expect(text).toBe("Could not read the coupons.");
    expect(text).not.toContain("secret_table");
    loud.mockRestore();
  });

  test("tables that do not exist are a plain error", async () => {
    const loud = quiet();
    answer = (table) =>
      table === "coupons"
        ? {
            data: null,
            error: {
              code: "42P01",
              message: 'relation "coupons" does not exist',
            },
          }
        : undefined;
    expect(failure(await call("list_coupons"))).toBe(
      "Could not read the coupons.",
    );
    loud.mockRestore();
  });

  test("a segment or a name that could not be looked up fails the call: it is not shown as missing", async () => {
    const loud = quiet();
    seed();
    for (const table of ["campaign_segments", "service_settings"]) {
      answer = (t) =>
        t === table ? { data: null, error: { message: "boom" } } : undefined;
      expect(failure(await call("list_coupons"))).toBe(
        "Could not read the coupons.",
      );
    }
    loud.mockRestore();
  });

  test("it only ever reads", async () => {
    seed();
    await call("list_coupons");
    expect(store.log.every((q) => kindOf(q.chain) === "select")).toBe(true);
  });
});

describe("get_coupon", () => {
  beforeEach(() => {
    put(
      coupon({
        id: C2,
        code: "FIXED5",
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({ newClients: true }),
        },
      }),
    );
    redeem(C2, "confirmed", { code: "FIXED5" });
    redeem(C2, "cancelled", { code: "FIXED5" });
  });

  test("by id: the same as the list plus the creator and the totals, with the exact keys", async () => {
    const got = body(await call("get_coupon", { id: C2 }));
    expect(Object.keys(got).sort()).toEqual(
      [
        "active",
        "applies_to",
        "code",
        "conditions",
        "created_at",
        "created_by",
        "discount",
        "ends_at",
        "ends_on",
        "id",
        "max_per_client",
        "max_redemptions",
        "name",
        "segment",
        "segment_missing",
        "starts_at",
        "starts_on",
        "state",
        "totals",
        "updated_at",
        "uses",
        "uses_left",
        "who",
      ].sort(),
    );
    expect(got).toMatchObject({
      id: C2,
      code: "FIXED5",
      who: "new_clients",
      created_at: "2026-11-01T09:00:00.000Z",
      updated_at: "2026-11-02T09:00:00.000Z",
      created_by: ADMIN,
      uses: 1,
    });
    expect(got.conditions).toEqual(newClientConditions({ newClients: true }));
  });

  test("the totals are the dashboard's: live uses only, the discount taken and what the bookings hold, in euros", async () => {
    const got = body(await call("get_coupon", { id: C2 }));
    expect(got.totals).toEqual({ uses: 1, discount_eur: 7, paid_eur: 63 });
  });

  test("a refund lowers what the bookings hold, and a refunded booking holds nothing", async () => {
    store.tables.bookings!.length = 0;
    store.tables.bookings!.push(
      {
        id: "x1",
        status: "confirmed",
        payment_status: "paid",
        amount_paid_eur: 40.5,
      },
      {
        id: "x2",
        status: "confirmed",
        payment_status: "refunded",
        amount_paid_eur: 63,
      },
      {
        id: "x3",
        status: "cancelled",
        payment_status: "paid",
        amount_paid_eur: 63,
      },
    );
    store.tables.coupon_redemptions!.length = 0;
    for (const [i, id] of ["x1", "x2", "x3"].entries()) {
      store.tables.coupon_redemptions!.push({
        id: `t${i}`,
        coupon_id: C2,
        booking_id: id,
        email: "a@x.com",
        code: "FIXED5",
        list_cents: 100,
        discount_cents: 333,
        final_cents: 0,
        created_at: "2026-11-10T10:00:00+00:00",
      });
    }
    const got = body(await call("get_coupon", { id: C2 }));
    // Two live uses (the cancelled one is out): 2 x 3.33 taken, 40.50 held.
    expect(got.totals).toEqual({ uses: 2, discount_eur: 6.66, paid_eur: 40.5 });
  });

  test("by code, in any case and with spaces around it", async () => {
    for (const code of ["FIXED5", "fixed5", "  Fixed5 "]) {
      expect(body(await call("get_coupon", { code })).id).toBe(C2);
    }
  });

  test("one of id or code, exactly: neither and both are refused, and nothing is read", async () => {
    expect(failure(await call("get_coupon", {}))).toBe(
      "Give exactly one of id or code.",
    );
    expect(failure(await call("get_coupon", { id: C2, code: "FIXED5" }))).toBe(
      "Give exactly one of id or code.",
    );
    expect(touched()).toEqual([]);
  });

  test("a coupon that is not there is said so, by id and by code", async () => {
    expect(
      failure(
        await call("get_coupon", {
          id: "99999999-9999-4999-8999-999999999999",
        }),
      ),
    ).toBe("No coupon has that id.");
    expect(failure(await call("get_coupon", { code: "NOPE99" }))).toBe(
      "No coupon has that code.",
    );
  });

  test("an id that is not a uuid never reaches the database: the schema refuses it, and so does the nil uuid", async () => {
    const schema = z.object(tools.get("get_coupon")!.config.inputSchema);
    expect(schema.safeParse({ id: "not-an-id" }).success).toBe(false);
    expect(
      failure(
        await call("get_coupon", {
          id: "00000000-0000-0000-0000-000000000000",
        }),
      ),
    ).toBe("That is not a coupon id.");
    expect(touched()).toEqual([]);
  });

  test("a code that cannot be one is refused before the database, the way the lookups refuse it", async () => {
    for (const code of ["ab", "has space", "x".repeat(40), "ß-ß-ß", "a;b"]) {
      const text = failure(await call("get_coupon", { code }));
      expect(text).toContain("not a valid coupon code");
    }
    expect(touched()).toEqual([]);
  });

  test("a read that fails is an error, and a coupon whose uses cannot be read is not shown with zero totals", async () => {
    const loud = quiet();
    answer = (table) =>
      table === "coupon_redemptions"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(failure(await call("get_coupon", { id: C2 }))).toBe(
      "Could not read the coupon.",
    );
    loud.mockRestore();
  });
});

describe("list_coupon_uses", () => {
  beforeEach(() => {
    put(coupon());
  });

  test("the uses, newest first, with the exact keys, money in euros and what became of each", async () => {
    redeem(C1, "confirmed", {
      id: "r-old",
      email: "old@x.com",
      created_at: "2026-11-10T10:00:00+00:00",
    });
    redeem(C1, "cancelled", {
      id: "r-new",
      email: "new@x.com",
      created_at: "2026-11-20T10:00:00+00:00",
      list_cents: 8_000,
      discount_cents: 1_000,
      final_cents: 7_000,
    });
    const got = body(await call("list_coupon_uses", { id: C1 }));
    expect(Object.keys(got).sort()).toEqual([
      "coupon_id",
      "has_more",
      "limit",
      "offset",
      "totals",
      "uses",
    ]);
    expect(got.coupon_id).toBe(C1);
    expect(got.has_more).toBe(false);
    expect(got.uses.map((u: Shaped) => u.id)).toEqual(["r-new", "r-old"]);
    expect(got.uses[0]).toEqual({
      id: "r-new",
      booking_id: expect.any(String),
      email: "new@x.com",
      code: "WELCOME10",
      list_eur: 80,
      discount_eur: 10,
      final_eur: 70,
      used_at: "2026-11-20T10:00:00.000Z",
      booking_status: "cancelled",
      live: false,
    });
    expect(got.uses[1]).toMatchObject({
      booking_status: "confirmed",
      live: true,
    });
    // One live use: the cancelled one is history, not part of the totals.
    expect(got.totals).toEqual({ uses: 1, discount_eur: 7, paid_eur: 63 });
  });

  test("a use whose booking cannot be seen is listed and counts", async () => {
    redeem(C1, undefined);
    const got = body(await call("list_coupon_uses", { id: C1 }));
    expect(got.uses[0]).toMatchObject({ booking_status: null, live: true });
    expect(got.totals.uses).toBe(1);
  });

  test("only this coupon's uses", async () => {
    put(coupon({ id: C2, code: "TWO" }));
    redeem(C1, "confirmed");
    redeem(C2, "confirmed");
    expect(body(await call("list_coupon_uses", { id: C1 })).uses).toHaveLength(
      1,
    );
  });

  test("it pages by offset, past the 500 the dashboard shows, and says when there is more", async () => {
    for (let i = 0; i < 520; i++) {
      redeem(C1, "confirmed", {
        id: `r-${String(i).padStart(4, "0")}`,
        created_at: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString(),
      });
    }
    const first = body(await call("list_coupon_uses", { id: C1, limit: 50 }));
    expect(first.uses).toHaveLength(50);
    expect(first.has_more).toBe(true);
    expect(first.uses[0].id).toBe("r-0519");
    const last = body(
      await call("list_coupon_uses", { id: C1, limit: 50, offset: 500 }),
    );
    expect(last.uses.map((u: Shaped) => u.id)).toEqual(
      Array.from(
        { length: 20 },
        (_, i) => `r-${String(19 - i).padStart(4, "0")}`,
      ),
    );
    expect(last.has_more).toBe(false);
    // The totals are over ALL its live uses, whatever the page.
    expect(first.totals.uses).toBe(520);
    expect(last.totals.uses).toBe(520);
    const empty = body(await call("list_coupon_uses", { id: C1, offset: 600 }));
    expect([empty.uses, empty.has_more]).toEqual([[], false]);
  });

  test("a page is exactly full and has no more: has_more is false", async () => {
    for (let i = 0; i < 3; i++) redeem(C1, "confirmed");
    const got = body(await call("list_coupon_uses", { id: C1, limit: 3 }));
    expect([got.uses.length, got.has_more]).toEqual([3, false]);
  });

  test("a coupon that is not there is an error, not an empty list", async () => {
    expect(
      failure(
        await call("list_coupon_uses", {
          id: "99999999-9999-4999-8999-999999999999",
        }),
      ),
    ).toBe("No coupon has that id.");
  });

  test("an id that is not a uuid is refused by the schema, and the nil one by the handler, before any read", async () => {
    const schema = z.object(tools.get("list_coupon_uses")!.config.inputSchema);
    expect(schema.safeParse({ id: "x" }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
    expect(
      failure(
        await call("list_coupon_uses", {
          id: "00000000-0000-0000-0000-000000000000",
        }),
      ),
    ).toBe("That is not a coupon id.");
    expect(touched()).toEqual([]);
  });

  test("a read that fails is an error, never an empty list", async () => {
    const loud = quiet();
    redeem(C1, "confirmed");
    answer = (table) =>
      table === "coupon_redemptions"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(failure(await call("list_coupon_uses", { id: C1 }))).toBe(
      "Could not read the uses of the coupon.",
    );
    loud.mockRestore();
  });
});

// ── The welcome windows (`promo_windows`) ───────────────────────────────

const W1 = "d0000001-0000-4000-8000-000000000001";
const W2 = "d0000002-0000-4000-8000-000000000002";
const W3 = "d0000003-0000-4000-8000-000000000003";
const W4 = "d0000004-0000-4000-8000-000000000004";
const W5 = "d0000005-0000-4000-8000-000000000005";

const spanish = () => ({
  eyebrow: "Bienvenida",
  title: "10 % menos",
  body: "Solo para ti",
  button: "Reservar",
  url: "",
});
const blank = () => ({ eyebrow: "", title: "", body: "", button: "", url: "" });

/** A row of `promo_windows` as PostgREST answers it. */
const windowRow = (over: Row = {}): Row => ({
  id: W1,
  name: "Bienvenida · diciembre",
  enabled: true,
  coupon_code: "WELCOME10",
  delay_seconds: 7,
  starts_at: "2026-12-01T00:00:00+00:00",
  ends_at: "2026-12-31T23:59:59.999+00:00",
  content: { es: spanish(), en: blank() },
  created_by: ADMIN,
  created_at: "2026-11-29T10:00:00+00:00",
  updated_by: ADMIN,
  updated_at: "2026-12-01T10:00:00+00:00",
  ...over,
});
const putWindow = (...rows: Row[]) => store.tables.promo_windows!.push(...rows);

/** Five windows that keep the table's rule (two that are on never overlap). */
function seedWindows() {
  put(coupon());
  putWindow(
    // On now: December, with the coupon.
    windowRow({ id: W1, created_at: "2026-11-29T10:00:00+00:00" }),
    // On, from January, with no coupon.
    windowRow({
      id: W2,
      name: "Año nuevo",
      coupon_code: null,
      starts_at: "2027-01-01T00:00:00+00:00",
      ends_at: "2027-01-31T23:59:59.999+00:00",
      created_at: "2026-12-05T10:00:00+00:00",
    }),
    // On, but November is over.
    windowRow({
      id: W3,
      name: "Apertura",
      starts_at: "2026-11-01T00:00:00+00:00",
      ends_at: "2026-11-30T23:59:59.999+00:00",
      created_at: "2026-10-20T10:00:00+00:00",
    }),
    // Off, with no dates.
    windowRow({
      id: W4,
      name: "Verano",
      enabled: false,
      starts_at: null,
      ends_at: null,
      created_at: "2026-12-10T10:00:00+00:00",
    }),
    // Stored, but not a window the schema accepts.
    windowRow({
      id: W5,
      name: "Rota",
      enabled: false,
      content: { es: "not a text" },
      created_at: "2026-12-12T10:00:00+00:00",
    }),
  );
}

describe("list_welcome_windows", () => {
  test("every window, newest first, each with its state, and the exact keys", async () => {
    seedWindows();
    const got = body(await call("list_welcome_windows"));
    expect(Object.keys(got).sort()).toEqual([
      "as_of",
      "limit",
      "offset",
      "total",
      "windows",
    ]);
    expect(got).toMatchObject({
      total: 5,
      offset: 0,
      limit: 20,
      as_of: "2026-12-15T12:00:00.000Z",
    });
    expect(
      got.windows.map((w: Shaped) => [w.id, w.state, w.shows_now]),
    ).toEqual([
      [W5, "unreadable", false],
      [W4, "off", false],
      [W2, "scheduled", false],
      [W1, "showing", true],
      [W3, "ended", false],
    ]);
    const showing = got.windows.find((w: Shaped) => w.id === W1);
    expect(showing).toEqual({
      id: W1,
      name: "Bienvenida · diciembre",
      enabled: true,
      kind: "button",
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T23:59:59.999Z",
      starts_on: "2026-12-01",
      ends_on: "2026-12-31",
      dates_state: "open",
      complete_languages: ["es"],
      coupon_code: "WELCOME10",
      coupon: {
        code: "WELCOME10",
        found: true,
        id: C1,
        name: "Welcome",
        discount: { type: "percent", percent: 10 },
        state: "active",
        uses_left: null,
        warning: null,
      },
      state: "showing",
      shows_now: true,
      updated_at: "2026-12-01T10:00:00.000Z",
    });
    // The unreadable row keeps its name and says nothing more.
    expect(got.windows[0]).toMatchObject({
      name: "Rota",
      enabled: null,
      coupon_code: null,
      coupon: null,
      complete_languages: [],
    });
    // The window of January names no coupon, and November's ended.
    expect(got.windows[2]).toMatchObject({
      coupon_code: null,
      coupon: null,
      dates_state: "not_started",
      starts_on: "2027-01-01",
    });
    expect(got.windows[4].dates_state).toBe("ended");
  });

  test("a window that is on and inside its dates but shows nowhere is blocked: its coupon does not work, or no language is written", async () => {
    put(coupon({ active: false }));
    putWindow(windowRow());
    let got = body(await call("list_welcome_windows")).windows[0];
    expect(got).toMatchObject({
      state: "blocked",
      shows_now: false,
      coupon: { warning: "inactive" },
    });

    store.tables.coupons!.length = 0;
    got = body(await call("list_welcome_windows")).windows[0];
    expect(got).toMatchObject({
      state: "blocked",
      coupon: { found: false, warning: "missing" },
    });

    store.tables.promo_windows![0]!.coupon_code = null;
    store.tables.promo_windows![0]!.content = { es: blank(), en: blank() };
    got = body(await call("list_welcome_windows")).windows[0];
    expect(got).toMatchObject({
      state: "blocked",
      complete_languages: [],
      coupon: null,
    });
  });

  test("search is a part of the name, whatever the case or the accents", async () => {
    seedWindows();
    const ids = async (search: string) =>
      body(await call("list_welcome_windows", { search })).windows.map(
        (w: Shaped) => w.id,
      );
    expect(await ids("ANO NUEVO")).toEqual([W2]);
    expect(await ids("bienvenida")).toEqual([W1]);
    expect(await ids("rota")).toEqual([W5]);
    expect(await ids("navidad")).toEqual([]);
    expect(
      body(await call("list_welcome_windows", { search: "a" })).total,
    ).toBe(5);
  });

  test("the paging is the others': limit and offset slice the matches, and total says how many there are", async () => {
    seedWindows();
    const first = body(await call("list_welcome_windows", { limit: 2 }));
    expect(first.total).toBe(5);
    expect(first.windows.map((w: Shaped) => w.id)).toEqual([W5, W4]);
    const next = body(
      await call("list_welcome_windows", { limit: 2, offset: 2 }),
    );
    expect(next.windows.map((w: Shaped) => w.id)).toEqual([W2, W1]);
    const past = body(await call("list_welcome_windows", { offset: 10 }));
    expect([past.total, past.windows]).toEqual([5, []]);
    const schema = z.object(
      tools.get("list_welcome_windows")!.config.inputSchema,
    );
    expect(schema.safeParse({ limit: 51 }).success).toBe(false);
    expect(schema.safeParse({ offset: -1 }).success).toBe(false);
    expect(schema.safeParse({ search: "x".repeat(81) }).success).toBe(false);
  });

  test("the coupons are read only for the windows on the page, each code once", async () => {
    seedWindows();
    putWindow(
      windowRow({
        id: "d0000006-0000-4000-8000-000000000006",
        name: "Otra con el mismo cupón",
        enabled: false,
        created_at: "2026-12-14T10:00:00+00:00",
      }),
    );
    // The page holds the newest two: the copy and the unreadable row.
    await call("list_welcome_windows", { limit: 2 });
    expect(touched().filter((table) => table === "coupons")).toHaveLength(1);
    store.log.length = 0;
    // The newest three: still one code, read once.
    await call("list_welcome_windows", { limit: 3 });
    expect(touched().filter((table) => table === "coupons")).toHaveLength(1);
    store.log.length = 0;
    // None of these names a coupon: the coupons are not touched at all (the
    // windows are read a page at a time, to an empty page).
    await call("list_welcome_windows", { limit: 1, offset: 1 });
    expect(new Set(touched())).toEqual(new Set(["promo_windows"]));
  });

  test("no windows is an empty page, not an error", async () => {
    expect(body(await call("list_welcome_windows"))).toMatchObject({
      total: 0,
      windows: [],
    });
  });

  test("a read that fails is an error, never a list that looks complete, and the database's text is not repeated", async () => {
    const loud = quiet();
    seedWindows();
    answer = (table) =>
      table === "promo_windows"
        ? { data: null, error: { message: "relation promo_windows boom" } }
        : undefined;
    let text = failure(await call("list_welcome_windows"));
    expect(text).toBe("Could not read the welcome windows.");
    answer = (table) =>
      table === "coupons"
        ? { data: null, error: { code: "42P01", message: "no such table" } }
        : undefined;
    text = failure(await call("list_welcome_windows"));
    expect(text).toBe("Could not read the welcome windows.");
    loud.mockRestore();
  });

  test("it only ever reads, and never the old key of `app_settings`", async () => {
    seedWindows();
    store.tables.app_settings!.push({
      key: "promo_modal",
      value: {},
      updated_at: "2026-12-01T10:00:00+00:00",
    });
    await call("list_welcome_windows");
    expect(store.log.every((q) => kindOf(q.chain) === "select")).toBe(true);
    expect(touched()).not.toContain("app_settings");
  });
});

describe("get_welcome_window", () => {
  test("with no window at all, and no id, it says so and nothing else", async () => {
    const got = body(await call("get_welcome_window"));
    expect(got).toEqual({
      shows_now: false,
      note: expect.stringContaining("There is no welcome window"),
      as_of: "2026-12-15T12:00:00.000Z",
    });
  });

  test("with no id: the window the site shows now, with the exact answer", async () => {
    seedWindows();
    const got = body(await call("get_welcome_window"));
    expect(Object.keys(got).sort()).toEqual([
      "as_of",
      "coupon",
      "dates_state",
      "delay_seconds",
      "enabled",
      "ends_at",
      "ends_on",
      "id",
      "kind",
      "languages",
      "name",
      "shows_now",
      "starts_at",
      "starts_on",
      "state",
      "unreadable",
      "updated_at",
    ]);
    expect(got).toMatchObject({
      id: W1,
      name: "Bienvenida · diciembre",
      unreadable: false,
      updated_at: "2026-12-01T10:00:00.000Z",
      enabled: true,
      delay_seconds: 7,
      starts_on: "2026-12-01",
      ends_on: "2026-12-31",
      dates_state: "open",
      state: "showing",
      shows_now: true,
      as_of: "2026-12-15T12:00:00.000Z",
    });
    expect(got.coupon).toEqual({
      code: "WELCOME10",
      found: true,
      id: C1,
      name: "Welcome",
      discount: { type: "percent", percent: 10 },
      state: "active",
      uses_left: null,
      warning: null,
    });
    expect(got.languages.es).toMatchObject({
      complete: true,
      shows_now: true,
      eyebrow: "Bienvenida",
      title: "10 % menos",
      body: "Solo para ti",
      button: "Reservar",
      url: null,
    });
    expect(got.languages.es.version).toMatch(/^[0-9a-f]{16}$/);
    expect(got.languages.en).toMatchObject({
      complete: false,
      shows_now: false,
      version: null,
    });
  });

  test("with no id and windows that do not show now, it says none shows; the coupons of windows that cannot show are not read", async () => {
    seedWindows();
    store.tables.promo_windows = store.tables.promo_windows!.filter(
      (row) => row.id !== W1,
    );
    const got = body(await call("get_welcome_window"));
    expect(got).toEqual({
      shows_now: false,
      note: expect.stringContaining("list_welcome_windows"),
      as_of: "2026-12-15T12:00:00.000Z",
    });
    expect(new Set(touched())).toEqual(new Set(["promo_windows"]));
  });

  test("with no id, a window that is open but whose coupon does not work is not the one showing", async () => {
    put(coupon({ max_redemptions: 1 }));
    redeem(C1, "confirmed");
    putWindow(windowRow());
    expect(body(await call("get_welcome_window")).shows_now).toBe(false);
    // The cancelled booking frees the use, and the window shows again.
    store.tables.bookings![0]!.status = "cancelled";
    expect(body(await call("get_welcome_window")).id).toBe(W1);
  });

  test("by id: that window, whether or not it shows, with its coupon judged even while it is off", async () => {
    seedWindows();
    store.tables.coupons![0]!.active = false;
    const off = body(await call("get_welcome_window", { id: W4 }));
    expect(off).toMatchObject({
      id: W4,
      name: "Verano",
      enabled: false,
      state: "off",
      shows_now: false,
      starts_at: null,
      ends_on: null,
      coupon: { warning: "inactive" },
    });
    expect(off.languages.es).toMatchObject({ shows_now: false, version: null });
    const later = body(await call("get_welcome_window", { id: W2 }));
    expect(later).toMatchObject({
      id: W2,
      state: "scheduled",
      dates_state: "not_started",
      coupon: null,
    });
    // An id in capitals names the same row.
    expect(
      body(await call("get_welcome_window", { id: W2.toUpperCase() })).id,
    ).toBe(W2);
  });

  test("by id: a window that is not there is said so, and an id that can name no row never reaches the database", async () => {
    seedWindows();
    expect(
      failure(
        await call("get_welcome_window", {
          id: "d0000009-0000-4000-8000-000000000009",
        }),
      ),
    ).toBe("No welcome window has that id.");
    store.log.length = 0;
    expect(
      failure(
        await call("get_welcome_window", {
          id: "00000000-0000-0000-0000-000000000000",
        }),
      ),
    ).toBe("No welcome window has that id.");
    expect(touched()).toEqual([]);
    const schema = z.object(
      tools.get("get_welcome_window")!.config.inputSchema,
    );
    expect(schema.safeParse({ id: "W1" }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(true);
  });

  test("by id: a row that is not a window is unreadable, by its name, and its texts are not made up", async () => {
    seedWindows();
    const got = body(await call("get_welcome_window", { id: W5 }));
    expect(got).toEqual({
      id: W5,
      name: "Rota",
      unreadable: true,
      updated_at: "2026-12-01T10:00:00.000Z",
      state: "unreadable",
      shows_now: false,
      note: expect.stringContaining("not a window this site can read"),
      as_of: "2026-12-15T12:00:00.000Z",
    });
  });

  test("by id: a window whose version cannot be read is an error, as the page treats it", async () => {
    const loud = quiet();
    putWindow(windowRow({ updated_at: "not a date" }));
    expect(failure(await call("get_welcome_window", { id: W1 }))).toBe(
      "Could not read the welcome window.",
    );
    loud.mockRestore();
  });

  test("the version is the one the public route sends for that row: its own loader and decision over the same database", async () => {
    seedWindows();
    const { loadPromoSnapshot } = await import("@/lib/promo/public-load");
    const { decidePublicPromo } = await import("@/lib/promo/public");
    const snapshot = await loadPromoSnapshot({ db: store.db, now: () => NOW });
    const reply = decidePublicPromo(snapshot, "es", NOW);
    expect(reply.show).toBe(true);
    const route = reply.show ? reply.version : null;
    expect(
      body(await call("get_welcome_window", { id: W1 })).languages.es.version,
    ).toBe(route);
    expect(body(await call("get_welcome_window")).languages.es.version).toBe(
      route,
    );
    // English is not written: the route shows nothing, and the tool says so.
    expect(decidePublicPromo(snapshot, "en", NOW).show).toBe(false);
    expect(
      body(await call("get_welcome_window", { id: W1 })).languages.en.version,
    ).toBeNull();
  });

  test("a coupon that does not work stops the window, and the warning says why: used up, off, over and gone", async () => {
    putWindow(windowRow());
    const run = async () => body(await call("get_welcome_window", { id: W1 }));

    put(coupon({ max_redemptions: 1 }));
    redeem(C1, "confirmed");
    let got = await run();
    expect(got.coupon).toMatchObject({
      state: "exhausted",
      warning: "exhausted",
      uses_left: 0,
    });
    expect([got.languages.es.shows_now, got.state]).toEqual([false, "blocked"]);
    store.tables.bookings![0]!.status = "cancelled";
    got = await run();
    expect(got.coupon).toMatchObject({
      state: "active",
      warning: null,
      uses_left: 1,
    });
    expect([got.languages.es.shows_now, got.state]).toEqual([true, "showing"]);

    store.tables.coupons![0]!.active = false;
    got = await run();
    expect(got.coupon.warning).toBe("inactive");
    expect(got.languages.es.shows_now).toBe(false);

    store.tables.coupons![0]!.active = true;
    store.tables.coupons![0]!.ends_at = "2026-12-01T00:00:00+00:00";
    got = await run();
    expect(got.coupon.warning).toBe("expired");

    store.tables.coupons!.length = 0;
    got = await run();
    expect(got.coupon).toEqual({
      code: "WELCOME10",
      found: false,
      id: null,
      name: null,
      discount: null,
      state: null,
      uses_left: null,
      warning: "missing",
    });
    expect(got.languages.es.shows_now).toBe(false);
  });

  test("a window with no coupon announces on its own, and the coupons are never asked for", async () => {
    putWindow(windowRow({ coupon_code: null }));
    const got = body(await call("get_welcome_window", { id: W1 }));
    expect(got.coupon).toBeNull();
    expect(got.languages.es.shows_now).toBe(true);
    expect(touched()).toEqual(["promo_windows"]);
  });

  test("its dates are inclusive: AT the last instant it shows, a millisecond later it has ended", async () => {
    put(coupon());
    putWindow(windowRow());
    setSystemTime(new Date("2026-12-31T23:59:59.999Z"));
    try {
      let got = body(await call("get_welcome_window", { id: W1 }));
      expect([got.languages.es.shows_now, got.state]).toEqual([
        true,
        "showing",
      ]);
      setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
      got = body(await call("get_welcome_window", { id: W1 }));
      expect([got.dates_state, got.state, got.shows_now]).toEqual([
        "ended",
        "ended",
        false,
      ]);
    } finally {
      setSystemTime(NOW);
    }
  });

  test("a button address is reported as saved", async () => {
    put(coupon());
    const content = { es: { ...spanish(), url: "/es/reserva" }, en: blank() };
    putWindow(windowRow({ content }));
    expect(
      body(await call("get_welcome_window", { id: W1 })).languages.es.url,
    ).toBe("/es/reserva");
  });

  test("a failed read is an error, never 'off': the windows, the window, and the coupon it names", async () => {
    const loud = quiet();
    seedWindows();
    answer = (table) =>
      table === "promo_windows"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(failure(await call("get_welcome_window"))).toBe(
      "Could not read the welcome window.",
    );
    expect(failure(await call("get_welcome_window", { id: W1 }))).toBe(
      "Could not read the welcome window.",
    );
    answer = (table) =>
      table === "coupons"
        ? { data: null, error: { code: "42P01", message: "no such table" } }
        : undefined;
    expect(failure(await call("get_welcome_window"))).toBe(
      "Could not read the welcome window.",
    );
    expect(failure(await call("get_welcome_window", { id: W1 }))).toBe(
      "Could not read the welcome window.",
    );
    loud.mockRestore();
  });

  test("it only ever reads, and the old key of `app_settings` is not a window any more", async () => {
    put(coupon());
    store.tables.app_settings!.push({
      key: "promo_modal",
      value: {
        enabled: true,
        couponCode: "WELCOME10",
        delaySeconds: 7,
        startsAt: null,
        endsAt: null,
        content: { es: spanish(), en: blank() },
      },
      updated_at: "2026-12-01T10:00:00+00:00",
    });
    expect(body(await call("get_welcome_window")).shows_now).toBe(false);
    putWindow(windowRow());
    await call("get_welcome_window");
    await call("get_welcome_window", { id: W1 });
    expect(store.log.every((q) => kindOf(q.chain) === "select")).toBe(true);
    expect(touched()).not.toContain("app_settings");
  });
});

describe("what the tools never do", () => {
  test("no tool writes whatever it is asked, whatever the arguments", async () => {
    seedWindows();
    redeem(C1, "confirmed");
    store.tables.app_settings!.push({
      key: "promo_modal",
      value: {},
      updated_at: "2026-12-01T10:00:00+00:00",
    });
    const before = JSON.stringify(store.tables);
    await call("list_coupons", { search: "x'; drop table coupons; --" });
    await call("get_coupon", { id: C1 });
    await call("get_coupon", { code: "WELCOME10" });
    await call("list_coupon_uses", { id: C1 });
    await call("list_welcome_windows", {
      search: "x'; drop table promo_windows; --",
    });
    await call("get_welcome_window");
    await call("get_welcome_window", { id: W1 });
    expect(JSON.stringify(store.tables)).toBe(before);
    expect(store.log.every((q) => kindOf(q.chain) === "select")).toBe(true);
    expect(store.log.length).toBeGreaterThan(0);
  });
});
