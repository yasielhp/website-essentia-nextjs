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
import { z } from "zod";
import { fakeAdminDb } from "@/lib/coupons/fake-coupon-admin-db";
import { giftsDb, paidGift } from "@/lib/gifts/fake-gifts-db";
import { TOOL_ACCESS } from "@/lib/mcp/access";
import type { ToolResult, ToolServer } from "@/lib/mcp/tool";

/**
 * The tools that change the panel's things, run for real through the role gate
 * (`defineTool`), the real `requireRole` (the caller travels as a verified
 * person) and the panel's own cores over an in-memory database. What is under
 * test: the write scope, the roles, that a retry never doubles anything, that
 * every tool is in the access table and says what it does, and that the
 * database's text never comes back.
 */

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const PLAN = "d0000000-0000-4000-8000-000000000001";
const TIER = "7a2d3b4f-2222-4333-8444-555566667777";
const BOOKING = "b0000000-0000-4000-8000-000000000001";
const GIFT = "e0000000-0000-4000-8000-000000000001";
const REQUEST = "f0000000-0000-4000-8000-000000000001";

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  cache: { ...(await import("next/cache")) },
};

let database: unknown;
let touched = 0;
const dropped: string[] = [];

type Registered = {
  config: {
    description: string;
    inputSchema: z.ZodRawShape;
    annotations?: Record<string, boolean>;
    _meta?: { securitySchemes: { scopes: string[] }[] };
  };
  run: (args: unknown, extra: unknown) => Promise<ToolResult>;
};
const tools = new Map<string, Registered>();
let writers: string[] = [];

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      touched++;
      return { database };
    },
  }));
  mock.module("next/cache", () => ({
    ...real.cache,
    revalidatePath: () => {},
    revalidateTag: (tag: string) => {
      dropped.push(tag);
    },
  }));
  const server: ToolServer = {
    registerTool(name, config, callback) {
      tools.set(name, {
        config: config as unknown as Registered["config"],
        run: async (args, extra) =>
          (await (callback as (a: unknown, e: unknown) => Promise<ToolResult>)(
            args,
            extra,
          )) as ToolResult,
      });
    },
  };
  const { registerCouponWriteTools } = await import("./coupons-write");
  const { registerGiftTools } = await import("./gifts");
  const { registerOperationTools } = await import("./operations");
  const { registerVoucherTools } = await import("./vouchers");
  registerCouponWriteTools(server);
  registerGiftTools(server);
  registerOperationTools(server);
  registerVoucherTools(server);
  writers = [...tools.keys()].filter((name) => !/^(list|get)_/.test(name));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("next/cache", () => real.cache);
});

let store: ReturnType<typeof fakeAdminDb>;

beforeEach(() => {
  touched = 0;
  dropped.length = 0;
  store = fakeAdminDb({
    bonus_plans: [
      {
        id: PLAN,
        tier_id: TIER,
        sessions: 5,
        price_eur: 300,
        validity_days: 180,
        active: true,
      },
    ],
    contact_bonuses: [],
    contacts: [
      { id: CONTACT, email: "ana@example.test", first_name: "Ana", phone: "1" },
    ],
    coupons: [],
    coupon_redemptions: [],
    service_settings: [],
    service_tiers: [],
    promo_windows: [],
    booking_events: [],
    bookings: [
      {
        id: BOOKING,
        price_eur: 100,
        amount_paid_eur: 0,
        payment_status: "pending",
        payment_mode: "none",
        status: "confirmed",
        date: "2027-01-10",
        time: "10:00",
        partner_id: null,
      },
    ],
  });
  database = store.db;
});

const WRITE = ["mcp:read", "essentia:write"];

async function call(
  name: string,
  args: Record<string, unknown> = {},
  role: string | null = "admin",
  scopes: string[] = WRITE,
): Promise<ToolResult> {
  const tool = tools.get(name);
  if (!tool) throw new Error(`no tool ${name}`);
  const parsed = z.object(tool.config.inputSchema).parse(args);
  return tool.run(parsed, {
    authInfo: { scopes, extra: { userId: USER, role: role ?? undefined } },
  });
}

const said = (result: ToolResult) => result.content[0]!.text;
const ok = (result: ToolResult) => {
  expect([result.isError ?? false, said(result)]).toEqual([
    false,
    said(result),
  ]);
  return JSON.parse(said(result));
};

describe("every tool", () => {
  test("is in the access table and says whether it reads or writes", () => {
    for (const [name, tool] of tools) {
      expect(Object.keys(TOOL_ACCESS)).toContain(name);
      const reads = /^(list|get)_/.test(name);
      expect([name, tool.config.annotations?.readOnlyHint]).toEqual([
        name,
        reads,
      ]);
    }
  });

  test("that writes asks for essentia:write, and says so", () => {
    for (const name of writers) {
      expect([
        name,
        tools.get(name)!.config._meta!.securitySchemes[0]!.scopes,
      ]).toEqual([name, WRITE]);
    }
  });

  test("refuses a partner, a client and nobody before touching anything", async () => {
    for (const [name, tool] of tools) {
      for (const role of ["partner", "client", null]) {
        const result = await tool.run(
          {},
          { authInfo: { scopes: WRITE, extra: { userId: USER, role } } },
        );
        expect([name, said(result).startsWith("Forbidden")]).toEqual([
          name,
          true,
        ]);
      }
    }
    expect(touched).toBe(0);
  });

  test("that writes refuses a connection without the scope, the blog's included", async () => {
    for (const name of writers) {
      for (const scopes of [["mcp:read"], ["mcp:read", "blog:write"]]) {
        const result = await tools
          .get(name)!
          .run(
            {},
            { authInfo: { scopes, extra: { userId: USER, role: "admin" } } },
          );
        expect([name, said(result).startsWith("Unauthorized")]).toEqual([
          name,
          true,
        ]);
        const [challenge] = result._meta!["mcp/www_authenticate"] as string[];
        expect(challenge).toContain("essentia:write");
      }
    }
    expect(touched).toBe(0);
  });

  test("of coupons, windows, plans and messages refuses staff", async () => {
    const admins = Object.entries(TOOL_ACCESS)
      .filter(([name, roles]) => tools.has(name) && roles.length === 1)
      .map(([name]) => name);
    expect(admins.sort()).toEqual([
      "create_coupon",
      "list_automatic_messages",
      "save_bonus_plan",
      "set_automatic_message_enabled",
      "set_coupon_active",
      "set_welcome_window_enabled",
      "update_coupon",
    ]);
    for (const name of admins) {
      const result = await tools.get(name)!.run(
        {},
        {
          authInfo: { scopes: WRITE, extra: { userId: USER, role: "staff" } },
        },
      );
      expect(said(result)).toStartWith("Forbidden");
    }
    expect(touched).toBe(0);
  });
});

describe("selling a bonus", () => {
  const sale = {
    request_id: REQUEST,
    contact_id: CONTACT,
    plan_id: PLAN,
    paid_method: "card",
  };

  test("by staff, twice, makes one bonus in her name", async () => {
    expect(ok(await call("sell_bonus", sale, "staff"))).toEqual({
      sold: true,
      id: REQUEST,
    });
    ok(await call("sell_bonus", sale, "staff"));
    expect(store.tables.contact_bonuses).toHaveLength(1);
    expect(store.tables.contact_bonuses![0]).toMatchObject({
      id: REQUEST,
      created_by: USER,
      price_eur: 300,
    });
  });

  test("with the id of another sale is refused", async () => {
    ok(await call("sell_bonus", sale));
    const other = await call("sell_bonus", {
      ...sale,
      contact_id: BOOKING,
    });
    expect(other.isError).toBe(true);
    expect(store.tables.contact_bonuses).toHaveLength(1);
  });
});

describe("changing and voiding a sold bonus", () => {
  const bonus_id = REQUEST;
  const stored = () => store.tables.contact_bonuses![0]!;

  beforeEach(async () => {
    ok(
      await call("sell_bonus", {
        request_id: bonus_id,
        contact_id: CONTACT,
        plan_id: PLAN,
        paid_method: "cash",
      }),
    );
  });

  test("by staff, the same twice over", async () => {
    const change = { bonus_id, sessions_total: 7, notes: "Ampliado" };
    ok(await call("update_contact_bonus", change, "staff"));
    ok(await call("update_contact_bonus", change, "staff"));
    expect(stored()).toMatchObject({ sessions_total: 7, notes: "Ampliado" });
    ok(await call("void_contact_bonus", { bonus_id }, "staff"));
    const at = stored().voided_at;
    ok(await call("void_contact_bonus", { bonus_id }, "staff"));
    expect(stored().voided_at).toBe(at);
    const refused = await call("update_contact_bonus", change);
    expect(said(refused)).toContain("voided");
  });

  test("an id nobody has is said so", async () => {
    const other = await call("void_contact_bonus", { bonus_id: BOOKING });
    expect([other.isError, said(other)]).toEqual([
      true,
      "No bonus has that id.",
    ]);
  });
});

describe("recording a payment", () => {
  const payment = {
    booking_id: BOOKING,
    amount_eur: 40,
    method: "cash",
    expected_paid_eur: 0,
  };

  test("adds it once: the retry finds another figure", async () => {
    ok(await call("record_payment", payment, "staff"));
    const again = await call("record_payment", payment, "staff");
    expect(again.isError).toBe(true);
    expect(said(again)).toContain("Nothing was recorded");
    expect(store.tables.bookings![0]!.amount_paid_eur).toBe(40);
  });
});

describe("coupons", () => {
  const coupon = {
    code: "verano",
    name: "Verano",
    discount_type: "percent",
    percent: 10,
    service_ids: [],
    tier_ids: [],
    starts_on: null,
    ends_on: "2027-06-30",
    max_redemptions: null,
    max_per_client: 1,
    who: "everyone",
    active: true,
  };

  beforeEach(() => {
    store.tables.service_tiers!.push({
      id: TIER,
      service_id: "manual-therapies",
      price_eur: 70,
      price_center_eur: 70,
      active: true,
    });
  });

  test("a creation repeated answers with the one there is", async () => {
    const made = ok(await call("create_coupon", coupon));
    expect(made.created).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
    const again = ok(await call("create_coupon", coupon));
    expect(again).toMatchObject({ already_exists: true, id: made.id });
    expect(store.tables.coupons).toHaveLength(1);
    expect(store.tables.coupons![0]!.created_by).toBe(USER);
  });

  test("another coupon with that code is refused", async () => {
    ok(await call("create_coupon", coupon));
    const limited = await call("create_coupon", {
      ...coupon,
      max_per_client: 3,
    });
    expect(said(limited)).toContain("already has that code");
    const other = await call("create_coupon", { ...coupon, percent: 20 });
    expect(said(other)).toContain("already has that code");
  });

  test("a change needs the version seen", async () => {
    const { id } = ok(await call("create_coupon", coupon));
    const seen = store.tables.coupons![0]!.updated_at as string;
    const stale = await call("update_coupon", {
      id,
      name: "Otro",
      expected_updated_at: "2020-01-01T00:00:00.000Z",
    });
    expect(said(stale)).toContain("changed since you read it");
    ok(
      await call("update_coupon", {
        id,
        name: "Otro",
        expected_updated_at: seen,
      }),
    );
    expect(store.tables.coupons![0]).toMatchObject({
      name: "Otro",
      discount_value: 10,
      active: true,
    });
    ok(await call("set_coupon_active", { id, active: false }));
    expect(store.tables.coupons![0]!.active).toBe(false);
  });
});

describe("gift cards", () => {
  test("staff cancels once; the second time says so", async () => {
    const gifts = giftsDb([paidGift({ id: GIFT })]);
    database = gifts.db;
    ok(await call("cancel_gift_card", { id: GIFT }, "staff"));
    const again = await call("cancel_gift_card", { id: GIFT }, "staff");
    expect(said(again)).toContain("already cancelled");
  });
});

describe("contacts and bookings", () => {
  test("an address already there is not overwritten", async () => {
    const result = ok(
      await call("create_contact", {
        first_name: "Otra",
        last_name: "Persona",
        email: "ANA@example.test",
        language: "es",
      }),
    );
    expect(result).toEqual({ created: false, id: CONTACT });
    expect(store.tables.contacts![0]!.first_name).toBe("Ana");
  });

  const row = {
    id: BOOKING,
    service_id: "manual-therapies",
    service_title: "Manual therapies",
    tier_id: TIER,
    duration: "60 min",
    date: "2027-01-10",
    time: "10:00",
    location: "centro",
    location_address: null,
    notes: null,
    staff_id: USER,
    first_name: "Ana",
    last_name: "Ruiz",
    email: "ana@example.test",
    phone: null,
    status: "confirmed",
    partner_id: null,
    service_tiers: { label: "Espira" },
  };
  const seen = {
    id: BOOKING,
    expected_date: "2027-01-10",
    expected_time: "10:00",
    expected_status: "confirmed",
  };
  const saves: Record<string, unknown>[] = [];
  function bookingDb() {
    saves.length = 0;
    const fake = fakeAdminDb(
      { bookings: [row], booking_events: [], profiles: [] },
      {
        // The fake knows no embed of the session type.
        answer: (table, kind) =>
          table === "bookings" && kind === "select"
            ? { data: row, error: null }
            : undefined,
      },
    );
    database = Object.assign(fake.db, {
      rpc: async (_name: string, args: { p_payload: unknown }) => {
        saves.push(args.p_payload as Record<string, unknown>);
        return { data: row, error: null };
      },
    });
  }

  test("a booking changed since it was read is not written", async () => {
    bookingDb();
    const result = await call("update_booking", {
      ...seen,
      expected_time: "09:00",
      notes: "x",
    });
    expect(said(result)).toContain("not as you last saw it");
    expect(saves).toEqual([]);
  });

  test("a day or hour the edit screen does not offer is not written", async () => {
    bookingDb();
    for (const change of [{ time: "03:00" }, { date: "2020-01-01" }]) {
      const result = await call("update_booking", { ...seen, ...change });
      expect(said(result)).toContain("does not offer");
    }
    expect(saves).toEqual([]);
  });

  test("a change is saved by the panel's action, with no money in it", async () => {
    bookingDb();
    ok(
      await call("update_booking", { ...seen, notes: "Trae toalla" }, "staff"),
    );
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      date: "2027-01-10",
      time: "10:00",
      status: "confirmed",
      notes: "Trae toalla",
      tier_id: TIER,
    });
    for (const key of ["price_eur", "amount_paid_eur", "payment_status"]) {
      expect(saves[0]).not.toHaveProperty(key);
    }
  });
});

describe("the database's own words", () => {
  test("never come back", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    database = fakeAdminDb(
      {},
      {
        answer: () => ({
          data: null,
          error: { message: 'relation "secret_table" does not exist' },
        }),
      },
    ).db;
    for (const [name, args] of [
      [
        "sell_bonus",
        {
          request_id: REQUEST,
          contact_id: CONTACT,
          plan_id: PLAN,
          paid_method: "card",
        },
      ],
      [
        "save_bonus_plan",
        {
          tier_id: TIER,
          sessions: 5,
          price_eur: 1,
          validity_days: 1,
          active: true,
        },
      ],
      [
        "record_payment",
        {
          booking_id: BOOKING,
          amount_eur: 1,
          method: "cash",
          expected_paid_eur: 0,
        },
      ],
      ["cancel_gift_card", { id: GIFT }],
      ["set_coupon_active", { id: GIFT, active: true }],
    ] as const) {
      const result = await call(name, { ...args });
      expect([name, result.isError]).toEqual([name, true]);
      expect(said(result)).not.toContain("secret_table");
    }
    quiet.mockRestore();
  });
});
