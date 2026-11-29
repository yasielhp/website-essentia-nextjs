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
import { argsOf, filters } from "@/lib/campaigns/fake-db";
import { couponInputSchema, type CouponField, type CouponInput } from "./save";
import { defaultPromoModal } from "@/lib/promo/schema";
import { newClientConditions, parseEligibility } from "./eligibility";
import {
  fakeAdminDb,
  kindOf,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "./fake-coupon-admin-db";

/**
 * Creating, editing and switching a coupon, run for real (`createCoupon`,
 * `updateCoupon` and `setCouponActive` through their door, and the cores
 * where a deadline has to be shortened) with the session check and the
 * database replaced. A coupon decides what a client is charged, so what is
 * under test is WHO may write it (administrators only, whatever the other
 * role), WHAT may be written (the form's fields and no other, mirroring the
 * table's CHECKs), what has to EXIST (services, session types, segment), the
 * fixed discount that could never apply, the code that cannot change once used,
 * and that every call answers within its limit.
 *
 * `coupons` and `coupon_redemptions` are in the live database (the migration
 * was applied on 2026-11-28), but a test never writes there, so everything
 * stands on `fake-coupon-admin-db.ts`. What it cannot show: the real SDK's text
 * for a duplicate key (the code accepts the SQLSTATE `23505` and the
 * constraint's name), the column types and the CHECKs refusing a row.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CREATOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COUPON = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OTHER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const TIER_80 = "11111111-1111-4111-8111-111111111111";
const TIER_60 = "22222222-2222-4222-8222-222222222222";
const TIER_OFF = "33333333-3333-4333-8333-333333333333";
const TIER_NO_PRICE = "44444444-4444-4444-8444-444444444444";
const TIER_CENTRE = "55555555-5555-4555-8555-555555555555";
const TIER_99_50 = "66666666-6666-4666-8666-666666666666";
const TIER_99_49 = "77777777-7777-4777-8777-777777777777";
const MISSING = "99999999-9999-4999-8999-999999999999";
const BOOKING = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const real = {
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let role: string | null = "admin";
let authHangs = false;
let asked: { token: unknown; allowed: unknown }[] = [];
let store: ReturnType<typeof fakeAdminDb>;
/** What the database answers; `undefined` lets the table answer. */
let answer: (
  table: string,
  kind: Kind,
) => Answer | Promise<Answer> | undefined = () => undefined;

let createCoupon: typeof import("@/actions/coupons").createCoupon;
let updateCoupon: typeof import("@/actions/coupons").updateCoupon;
let setCouponActive: typeof import("@/actions/coupons").setCouponActive;
let saveCouponCore: typeof import("./save").saveCouponCore;
let setCouponActiveCore: typeof import("./save").setCouponActiveCore;

beforeAll(async () => {
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
      asked.push({ token, allowed });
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
  ({ createCoupon, updateCoupon, setCouponActive } =
    await import("@/actions/coupons"));
  ({ saveCouponCore, setCouponActiveCore } = await import("./save"));
});

afterAll(() => {
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

const tables = (): Tables => ({
  service_settings: [{ id: "manual-therapies" }, { id: "facial-therapies" }],
  service_tiers: [
    // 80 EUR on the web (the centre's own price is not the one charged).
    {
      id: TIER_80,
      service_id: "manual-therapies",
      price_eur: 80,
      price_center_eur: 90,
      active: true,
    },
    // `numeric` can come back as text.
    {
      id: TIER_60,
      service_id: "manual-therapies",
      price_eur: "60.00",
      price_center_eur: null,
      active: true,
    },
    {
      id: TIER_OFF,
      service_id: "facial-therapies",
      price_eur: 300,
      price_center_eur: 300,
      active: false,
    },
    {
      id: TIER_NO_PRICE,
      service_id: "facial-therapies",
      price_eur: null,
      price_center_eur: null,
      active: true,
    },
    // The edge of a 99 % coupon: 1 % of 99,50 is 0,995, which rounds to the
    // 1,00 EUR the bank takes; 1 % of 99,49 is 0,99.
    {
      id: TIER_99_50,
      service_id: "red-light-therapy",
      price_eur: 99.5,
      price_center_eur: null,
      active: true,
    },
    {
      id: TIER_99_49,
      service_id: "red-light-therapy",
      price_eur: 99.49,
      price_center_eur: null,
      active: true,
    },
    // No web price: the centre's is the one the booking form charges.
    {
      id: TIER_CENTRE,
      service_id: "red-light-therapy",
      price_eur: null,
      price_center_eur: 120,
      active: true,
    },
  ],
  campaign_segments: [{ id: SEGMENT }],
  coupons: [],
  coupon_redemptions: [],
  bookings: [],
  // The welcome windows (a coupon's code cannot change while one names it);
  // none, until a test saves one. And the old key of the single window,
  // which nothing here reads any more.
  promo_windows: [],
  app_settings: [],
});

beforeEach(() => {
  role = "admin";
  authHangs = false;
  asked = [];
  answer = () => undefined;
  store = fakeAdminDb(tables(), { answer: (t, k) => answer(t, k) });
});

/** Exactly what the dashboard's form sends. */
const form = (over: Partial<CouponInput> = {}): CouponInput => ({
  code: "bienvenida10",
  name: "Welcome",
  discountType: "percent",
  discountValue: 10,
  serviceIds: [],
  tierIds: [],
  startsAt: null,
  endsAt: null,
  maxRedemptions: null,
  maxPerClient: 1,
  eligibility: { kind: "everyone" },
  active: true,
  ...over,
});

const sneak = (extra: Record<string, unknown>) =>
  ({ ...form(), ...extra }) as unknown as CouponInput;

const on = (table: string, kind?: Kind) =>
  store.log.filter(
    (q) =>
      q.table === table && (kind === undefined || kindOf(q.chain) === kind),
  );

const stored = (): Row[] => store.tables.coupons!;

/** A coupon that is already in the table, as the database would hold it. */
const existing = (over: Row = {}): Row => ({
  id: COUPON,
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
  created_at: "2026-11-01T09:00:00.000Z",
  updated_at: "2026-11-01T09:00:00.000Z",
  created_by: CREATOR,
  ...over,
});

const quiet = () => spyOn(console, "error").mockImplementation(() => {});

describe("createCoupon", () => {
  test("an administrator creates it: the code in capitals, her own id as the author, every column of the form and no other", async () => {
    const before = Date.now();
    const reply = await createCoupon("token", form());
    expect(reply).toEqual({
      ok: true,
      id: expect.any(String),
      code: "BIENVENIDA10",
      updatedAt: expect.any(String),
    });
    expect(asked).toEqual([
      { token: "token", allowed: real.guard.ADMIN_ROLES },
    ]);

    const writes = on("coupons", "insert");
    expect(writes).toHaveLength(1);
    const payload = argsOf(writes[0]!.chain, "insert")?.[0] as Row;
    expect(Object.keys(payload).sort()).toEqual(
      [
        "active",
        "code",
        "created_by",
        "discount_type",
        "discount_value",
        "eligibility",
        "ends_at",
        "max_per_client",
        "max_redemptions",
        "name",
        "service_ids",
        "starts_at",
        "tier_ids",
        "updated_at",
      ].sort(),
    );
    expect(payload).toMatchObject({
      code: "BIENVENIDA10",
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
      created_by: ADMIN,
    });
    expect(Date.parse(payload.updated_at as string)).toBeGreaterThanOrEqual(
      before,
    );
    expect(stored()).toHaveLength(1);
  });

  test("the author is the verified session's, never something the browser sends", async () => {
    expect(await createCoupon("token", sneak({ created_by: OTHER }))).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(stored()).toHaveLength(0);
  });

  test("the name is trimmed and the code is stored in capitals whatever was typed", async () => {
    await createCoupon(
      "token",
      form({ code: "  Spring_26-a ", name: "  Spring  " }),
    );
    expect(stored()[0]).toMatchObject({ code: "SPRING_26-A", name: "Spring" });
  });

  test("a fixed amount is stored as the cents that were sent", async () => {
    const reply = await createCoupon(
      "token",
      form({ discountType: "fixed", discountValue: 500 }),
    );
    expect(reply.ok).toBe(true);
    expect(stored()[0]).toMatchObject({
      discount_type: "fixed",
      discount_value: 500,
    });
  });

  test("what it stores is what the judge reads: every kind of eligibility comes back from parseEligibility as it went in", async () => {
    const kinds = [
      { kind: "everyone" },
      { kind: "conditions", conditions: newClientConditions() },
      {
        kind: "conditions",
        conditions: newClientConditions({
          newClients: true,
          newsletterOnly: true,
        }),
      },
      { kind: "segment", segmentId: SEGMENT.toUpperCase() },
    ] as const;
    for (const [index, eligibility] of kinds.entries()) {
      const reply = await createCoupon(
        "token",
        form({ code: `KIND-${index}`, eligibility: eligibility as never }),
      );
      expect(reply.ok).toBe(true);
    }
    const parsed = stored().map((row) => parseEligibility(row.eligibility));
    expect(parsed).toHaveLength(4);
    expect(parsed.every((eligibility) => eligibility !== null)).toBe(true);
    // The segment id is lower case, as the lookup compares it.
    expect(parsed[3]).toEqual({ kind: "segment", segmentId: SEGMENT });
    expect(parsed[1]).toEqual({
      kind: "conditions",
      conditions: newClientConditions(),
    });
  });

  test("the bounds are stored as full UTC instants: a Z is kept and an offset is converted", async () => {
    await createCoupon(
      "token",
      form({
        code: "WINDOW",
        startsAt: "2026-12-01T00:00:00Z",
        endsAt: "2026-12-31T23:59:59+01:00",
      }),
    );
    expect(stored()[0]).toMatchObject({
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T22:59:59.000Z",
    });
  });

  test("the instants the database prints are accepted back (a row can be saved as it was read)", async () => {
    const reply = await createCoupon(
      "token",
      form({
        startsAt: "2026-12-01T00:00:00+00:00",
        endsAt: "2026-12-31T23:59:59.123456+00:00",
      }),
    );
    expect(reply.ok).toBe(true);
  });

  test("tier ids are stored in lower case and a tier alone, without its service, is allowed", async () => {
    const reply = await createCoupon(
      "token",
      form({ tierIds: [TIER_80.toUpperCase()] }),
    );
    expect(reply.ok).toBe(true);
    expect(stored()[0]!.tier_ids).toEqual([TIER_80]);
    expect(stored()[0]!.service_ids).toEqual([]);
  });

  test("a tier of a service that is not the one listed is fine too: the two lists add up", async () => {
    const reply = await createCoupon(
      "token",
      form({ serviceIds: ["facial-therapies"], tierIds: [TIER_80] }),
    );
    expect(reply.ok).toBe(true);
  });

  test("a session type that is switched off can still be named beside one that is on sale: it exists", async () => {
    const reply = await createCoupon(
      "token",
      form({ tierIds: [TIER_OFF, TIER_80] }),
    );
    expect(reply.ok).toBe(true);
  });
});

describe("who may write a coupon", () => {
  const others: [string, string | null][] = [
    ["staff", "staff"],
    ["a partner", "partner"],
    ["a client with an account", "contact"],
    ["somebody with a role nobody knows", "visitor"],
    ["nobody (no profile behind the token)", null],
  ];
  const attempts: [string, () => Promise<unknown>][] = [
    ["create", () => createCoupon("token", form())],
    ["update", () => updateCoupon("token", COUPON, form())],
    ["switch", () => setCouponActive("token", COUPON, false)],
  ];

  for (const [who, as] of others) {
    for (const [what, attempt] of attempts) {
      test(`${who} cannot ${what}: forbidden, nothing is read or written`, async () => {
        store.tables.coupons!.push(existing());
        role = as;
        expect(await attempt()).toEqual({ ok: false, error: "forbidden" });
        expect(store.log).toHaveLength(0);
        expect(stored()[0]).toEqual(existing());
      });
    }
  }

  test("no token at all is refused the same way, so the answer says nothing about which it was", async () => {
    for (const reply of [
      await createCoupon(null, form()),
      await updateCoupon(null, COUPON, form()),
      await setCouponActive(null, COUPON, true),
    ]) {
      expect(reply).toEqual({ ok: false, error: "forbidden" });
    }
    expect(store.log).toHaveLength(0);
  });

  test("the role is checked BEFORE the input: a stranger's malformed form is forbidden, not 'invalid'", async () => {
    role = "partner";
    expect(await createCoupon("token", { nope: 1 })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("what may be saved", () => {
  test.each([
    ["its id", { id: OTHER }],
    ["who made it", { created_by: OTHER }],
    ["when it was made", { created_at: "2020-01-01" }],
    ["a counter of uses", { uses: 0 }],
    ["a status", { status: "approved" }],
    ["the column names of the table", { discount_type: "percent" }],
    ["a segment given beside the eligibility", { segmentId: SEGMENT }],
  ])(
    "a key the form does not have is refused whole: %s",
    async (_name, extra) => {
      expect(await createCoupon("token", sneak(extra))).toEqual({
        ok: false,
        error: "invalid",
      });
      expect(store.log).toHaveLength(0);
    },
  );

  test("the same refusal on an edit: a key the form does not have", async () => {
    stored().push(existing());
    expect(
      await updateCoupon("token", COUPON, sneak({ created_by: OTHER })),
    ).toEqual({ ok: false, error: "invalid" });
    expect(stored()[0]!.created_by).toBe(CREATOR);
    expect(store.log).toHaveLength(0);
  });

  const bad: [string, Record<string, unknown>, CouponField | undefined][] = [
    ["a percent of 0", { discountValue: 0 }, "discountValue"],
    [
      "a percent of 100 (no free sessions)",
      { discountValue: 100 },
      "discountValue",
    ],
    ["a negative percent", { discountValue: -5 }, "discountValue"],
    ["half a percent", { discountValue: 10.5 }, "discountValue"],
    ["a percent in text", { discountValue: "10" }, "discountValue"],
    [
      "a percent that is not a number",
      { discountValue: Number.NaN },
      "discountValue",
    ],
    [
      "an endless percent",
      { discountValue: Number.POSITIVE_INFINITY },
      "discountValue",
    ],
    [
      "a fixed amount of 0",
      { discountType: "fixed", discountValue: 0 },
      "discountValue",
    ],
    [
      "a fixed amount with cents of a cent",
      { discountType: "fixed", discountValue: 5.5 },
      "discountValue",
    ],
    [
      "a fixed amount over a Postgres integer",
      { discountType: "fixed", discountValue: 2_147_483_648 },
      "discountValue",
    ],
    [
      "a kind of discount that does not exist",
      { discountType: "free" },
      "discountType",
    ],
    ["a code that is too short", { code: "ab" }, "code"],
    ["a code with a space inside", { code: "SPRING 26" }, "code"],
    ["a code with a symbol", { code: "SPRING!" }, "code"],
    ["a code of 33 characters", { code: "A".repeat(33) }, "code"],
    [
      "a code that only upper-cases into the pattern (the long s)",
      { code: "ſave10" },
      "code",
    ],
    ["a code that is not text", { code: 12345 }, "code"],
    ["no code", { code: undefined }, "code"],
    ["an empty name", { name: "" }, "name"],
    ["a name of spaces", { name: "   " }, "name"],
    ["a name of 81 characters", { name: "x".repeat(81) }, "name"],
    ["a name with a line break", { name: "a\nb" }, "name"],
    [
      "services that are not a list",
      { serviceIds: "manual-therapies" },
      "serviceIds",
    ],
    ["a service with a comma in it", { serviceIds: ["a,b"] }, "serviceIds"],
    ["a service with a parenthesis", { serviceIds: ["a)"] }, "serviceIds"],
    [
      "the same service twice",
      { serviceIds: ["manual-therapies", "manual-therapies"] },
      "serviceIds",
    ],
    [
      "more than 20 services",
      { serviceIds: Array.from({ length: 21 }, (_, i) => `s${i}`) },
      "serviceIds",
    ],
    ["a session type that is not an id", { tierIds: ["massage"] }, "tierIds"],
    ["the same session type twice", { tierIds: [TIER_80, TIER_80] }, "tierIds"],
    [
      "the same session type twice in two cases",
      { tierIds: [TIER_80, TIER_80.toUpperCase()] },
      "tierIds",
    ],
    [
      "more than 100 session types",
      {
        tierIds: Array.from(
          { length: 101 },
          (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        ),
      },
      "tierIds",
    ],
    [
      "an end before the start",
      { startsAt: "2026-12-10T00:00:00Z", endsAt: "2026-12-01T00:00:00Z" },
      "endsAt",
    ],
    [
      "an end equal to the start (the table's check is strict)",
      { startsAt: "2026-12-10T00:00:00Z", endsAt: "2026-12-10T00:00:00Z" },
      "endsAt",
    ],
    ["a start the rules cannot read", { startsAt: "tomorrow" }, "startsAt"],
    [
      "a time with no zone (it would depend on the server)",
      { startsAt: "2026-12-01T10:00:00" },
      "startsAt",
    ],
    ["a start that is a bare year", { startsAt: "2026" }, "startsAt"],
    [
      "a start in the year 1999",
      { startsAt: "1999-12-31T00:00:00Z" },
      "startsAt",
    ],
    ["an end in the year 2101", { endsAt: "2101-01-02T00:00:00Z" }, "endsAt"],
    [
      "a start that is a date and no instant (it has no zone to mean anything by)",
      { startsAt: "2026-12-01" },
      "startsAt",
    ],
    [
      "an end that is a date and no instant",
      { endsAt: "2026-12-31" },
      "endsAt",
    ],
    [
      "an end with a time and no zone",
      { endsAt: "2026-12-31T23:59:59" },
      "endsAt",
    ],
    [
      "the 30th of February, which Date would roll into March",
      { startsAt: "2026-02-30T10:00:00Z" },
      "startsAt",
    ],
    [
      "the 31st of April, which Date would roll into May",
      { endsAt: "2026-04-31T10:00:00Z" },
      "endsAt",
    ],
    [
      "the 29th of February of a year that is not a leap year",
      { endsAt: "2027-02-29T10:00:00+01:00" },
      "endsAt",
    ],
    ["the 13th month", { startsAt: "2026-13-01T10:00:00Z" }, "startsAt"],
    ["the 24th hour", { startsAt: "2026-12-01T24:00:00Z" }, "startsAt"],
    ["the 60th minute", { startsAt: "2026-12-01T10:60:00Z" }, "startsAt"],
    ["the 60th second", { startsAt: "2026-12-01T10:00:60Z" }, "startsAt"],
    [
      "a zone of 25 hours",
      { startsAt: "2026-12-01T10:00:00+25:00" },
      "startsAt",
    ],
    [
      "a zone of 90 minutes",
      { startsAt: "2026-12-01T10:00:00+01:90" },
      "startsAt",
    ],
    ["a date that is a number", { startsAt: 1_800_000_000_000 }, "startsAt"],
    ["no start field at all", { startsAt: undefined }, "startsAt"],
    ["a limit of 0 uses", { maxRedemptions: 0 }, "maxRedemptions"],
    ["half a use", { maxRedemptions: 1.5 }, "maxRedemptions"],
    [
      "a limit over a Postgres integer",
      { maxRedemptions: 2_147_483_648 },
      "maxRedemptions",
    ],
    ["0 uses per client", { maxPerClient: 0 }, "maxPerClient"],
    ["1001 uses per client", { maxPerClient: 1001 }, "maxPerClient"],
    ["no limit per client", { maxPerClient: null }, "maxPerClient"],
    [
      "an eligibility of a kind that does not exist",
      { eligibility: { kind: "vip" } },
      "eligibility",
    ],
    [
      "an eligibility with a key too many",
      { eligibility: { kind: "everyone", only: 1 } },
      "eligibility",
    ],
    [
      "conditions with a key too many",
      {
        eligibility: {
          kind: "conditions",
          conditions: { ...newClientConditions(), manualIds: [] },
        },
      },
      "eligibility",
    ],
    [
      "a segment that is not an id",
      { eligibility: { kind: "segment", segmentId: "new-clients" } },
      "eligibility",
    ],
    [
      "the nil segment",
      {
        eligibility: {
          kind: "segment",
          segmentId: "00000000-0000-0000-0000-000000000000",
        },
      },
      "eligibility",
    ],
    ["a switch that is not yes or no", { active: "true" }, "active"],
    ["no switch", { active: undefined }, "active"],
  ];
  test.each(bad)(
    "%s is refused and nothing is read or written",
    async (_name, extra, field) => {
      expect(await createCoupon("token", sneak(extra))).toEqual({
        ok: false,
        error: "invalid",
        field,
      });
      expect(store.log).toHaveLength(0);
    },
  );

  test("what is not the form at all is refused without a crash", async () => {
    for (const input of [null, undefined, "code=X", 7, [], {}, true]) {
      expect(await createCoupon("token", input)).toMatchObject({
        ok: false,
        error: "invalid",
      });
    }
    expect(store.log).toHaveLength(0);
  });

  test("the edges that ARE fine: a percent of 1 and of 99, one use, the most per client, up to the top of an integer", async () => {
    for (const [i, extra] of [
      { discountValue: 1 },
      { discountValue: 99 },
      { maxRedemptions: 1 },
      { maxRedemptions: 2_147_483_647 },
      { maxPerClient: 1000 },
      { name: "x".repeat(80) },
      { code: "ABC" },
      { code: "A".repeat(32) },
    ].entries()) {
      const reply = await createCoupon(
        "token",
        form({ code: `EDGE-${i}`, ...extra } as Partial<CouponInput>),
      );
      expect(reply).toMatchObject({ ok: true });
    }
  });

  test("the schema is the one the browser can import", () => {
    expect(couponInputSchema.safeParse(form()).success).toBe(true);
    expect(couponInputSchema.safeParse(sneak({ id: COUPON })).success).toBe(
      false,
    );
  });
});

describe("a code is free, or it is not", () => {
  test("a code another coupon has is refused: code_taken, on the code", async () => {
    stored().push(existing({ code: "BIENVENIDA10" }));
    const quietly = quiet();
    const reply = await createCoupon("token", form());
    quietly.mockRestore();
    expect(reply).toEqual({ ok: false, error: "code_taken", field: "code" });
    expect(stored()).toHaveLength(1);
  });

  test("however it was typed: the same code in another case is the same code", async () => {
    stored().push(existing({ code: "BIENVENIDA10" }));
    const reply = await createCoupon("token", form({ code: "bienVenida10" }));
    expect(reply).toMatchObject({ ok: false, error: "code_taken" });
  });

  test("the unique index is recognised by its name too, not only by the SQLSTATE", async () => {
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? {
            data: null,
            error: {
              message:
                'duplicate key value violates unique constraint "coupons_code_key"',
            },
          }
        : undefined;
    const reply = await createCoupon("token", form());
    expect(reply).toMatchObject({ ok: false, error: "code_taken" });
  });

  test("another error of the database is not a taken code", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? {
            data: null,
            error: { code: "23514", message: "violates check constraint" },
          }
        : undefined;
    const reply = await createCoupon("token", form());
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
  });

  test("a code taken on an edit: moving to another coupon's code is refused and the coupon is as it was", async () => {
    stored().push(
      existing({ code: "ONE" }),
      existing({ id: OTHER, code: "TWO" }),
    );
    const quietly = quiet();
    const reply = await updateCoupon("token", COUPON, form({ code: "TWO" }));
    quietly.mockRestore();
    expect(reply).toEqual({ ok: false, error: "code_taken", field: "code" });
    expect(stored()[0]!.code).toBe("ONE");
  });
});

describe("updateCoupon", () => {
  const edit = (over: Partial<CouponInput> = {}) =>
    form({
      code: "WELCOME10",
      name: "Welcome, edited",
      discountValue: 15,
      ...over,
    });

  test("the whole form is written on that coupon: its columns, the time of the edit, and not the author, the id or the date it was made", async () => {
    stored().push(existing());
    const before = Date.now();
    const reply = await updateCoupon("token", COUPON, edit());
    expect(reply).toEqual({
      ok: true,
      id: COUPON,
      code: "WELCOME10",
      updatedAt: expect.any(String),
    });

    const writes = on("coupons", "update");
    expect(writes).toHaveLength(1);
    expect(filters(writes[0]!.chain)).toEqual({ id: COUPON });
    const payload = argsOf(writes[0]!.chain, "update")?.[0] as Row;
    expect(Object.keys(payload).sort()).toEqual(
      [
        "discount_type",
        "discount_value",
        "eligibility",
        "ends_at",
        "max_per_client",
        "max_redemptions",
        "name",
        "service_ids",
        "starts_at",
        "tier_ids",
        "updated_at",
      ].sort(),
    );

    const row = stored()[0]!;
    expect(row).toMatchObject({
      name: "Welcome, edited",
      discount_value: 15,
      created_by: CREATOR,
      created_at: "2026-11-01T09:00:00.000Z",
      id: COUPON,
    });
    expect(Date.parse(row.updated_at as string)).toBeGreaterThanOrEqual(before);
    expect(row.updated_at).not.toBe("2026-11-01T09:00:00.000Z");
  });

  test("an unchanged code is not rewritten, and is not looked up in the uses either (any case)", async () => {
    stored().push(existing());
    await updateCoupon("token", COUPON, edit({ code: "welcome10" }));
    const payload = argsOf(
      on("coupons", "update")[0]!.chain,
      "update",
    )?.[0] as Row;
    expect("code" in payload).toBe(false);
    expect(on("coupon_redemptions")).toHaveLength(0);
  });

  test("the id may come in capitals: it is the same coupon", async () => {
    stored().push(existing());
    const reply = await updateCoupon("token", COUPON.toUpperCase(), edit());
    expect(reply).toMatchObject({ ok: true, id: COUPON });
  });

  test("the code can change while the coupon has no redemption at all", async () => {
    stored().push(existing());
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ code: "spring26" }),
    );
    expect(reply).toEqual({
      ok: true,
      id: COUPON,
      code: "SPRING26",
      updatedAt: expect.any(String),
    });
    expect(stored()[0]!.code).toBe("SPRING26");
  });

  test("it cannot change once the coupon has one, even one whose booking was cancelled: code_locked, nothing written", async () => {
    stored().push(existing());
    store.tables.coupon_redemptions!.push({
      id: "r1",
      coupon_id: COUPON,
      booking_id: BOOKING,
    });
    store.tables.bookings!.push({ id: BOOKING, status: "cancelled" });
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ code: "SPRING26" }),
    );
    expect(reply).toEqual({ ok: false, error: "code_locked", field: "code" });
    expect(on("coupons", "update")).toHaveLength(0);
    expect(stored()[0]!.code).toBe("WELCOME10");
    // Only the code is locked: everything else of a used coupon can be edited.
    const rest = await updateCoupon("token", COUPON, edit());
    expect(rest).toMatchObject({ ok: true });
    expect(stored()[0]!.discount_value).toBe(15);
  });

  test("a redemption of ANOTHER coupon does not lock this one", async () => {
    stored().push(existing());
    store.tables.coupon_redemptions!.push({
      id: "r1",
      coupon_id: OTHER,
      booking_id: BOOKING,
    });
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ code: "SPRING26" }),
    );
    expect(reply).toMatchObject({ ok: true, code: "SPRING26" });
  });

  describe("a coupon a welcome window names keeps its code", () => {
    // A window announces a coupon by its CODE: renaming that coupon would
    // turn the window off without a word. Every window counts.
    let serial = 0;
    const windowNames = (couponCode: string | null, over: Row = {}) =>
      store.tables.promo_windows!.push({
        id: `eeeeeeee-eeee-4eee-8eee-${String(++serial).padStart(12, "0")}`,
        name: `Ventana ${serial}`,
        enabled: false,
        coupon_code: couponCode,
        delay_seconds: 5,
        starts_at: null,
        ends_at: null,
        content: defaultPromoModal().content,
        updated_at: "2026-12-01T09:00:00.000Z",
        ...over,
      });
    const rename = () =>
      updateCoupon("token", COUPON, edit({ code: "SPRING26" }));
    const refusedInWindow = {
      ok: false as const,
      error: "code_in_window" as const,
      field: "code" as const,
    };

    test("a window names it: the code does not change, nothing is written, and the answer names the field", async () => {
      stored().push(existing());
      windowNames("WELCOME10", { enabled: true });
      expect(await rename()).toEqual(refusedInWindow);
      expect(on("coupons", "update")).toHaveLength(0);
      expect(stored()[0]!.code).toBe("WELCOME10");
      // The windows are asked about the CURRENT code, in one read of one row.
      const reads = on("promo_windows");
      expect(reads).toHaveLength(1);
      expect(reads[0]!.chain.find((s) => s.name === "eq")!.args).toEqual([
        "coupon_code",
        "WELCOME10",
      ]);
      expect(reads[0]!.chain.find((s) => s.name === "limit")!.args).toEqual([
        1,
      ]);
    });

    test("a window that is switched OFF counts: it would break the day it is switched on", async () => {
      stored().push(existing());
      windowNames("WELCOME10", { enabled: false });
      expect(await rename()).toEqual(refusedInWindow);
      expect(stored()[0]!.code).toBe("WELCOME10");
    });

    test("ANY window counts, not only the first: one of several naming it is enough", async () => {
      stored().push(existing());
      windowNames("OTHERCODE", { enabled: true });
      windowNames(null);
      windowNames("WELCOME10", { ends_at: "2026-01-31T22:59:59.999Z" });
      expect(await rename()).toEqual(refusedInWindow);
    });

    test("it is the OLD code that matters: once no window names it (another coupon, or none), the rename goes through", async () => {
      stored().push(existing());
      windowNames("OTHERCODE");
      windowNames(null, { enabled: true });
      expect(await rename()).toMatchObject({ ok: true, code: "SPRING26" });
      expect(stored()[0]!.code).toBe("SPRING26");
    });

    test("no window at all names nothing", async () => {
      stored().push(existing());
      expect(await rename()).toMatchObject({ ok: true, code: "SPRING26" });
    });

    test("the old key of the setting is not read any more: a value there naming it does not lock it", async () => {
      stored().push(existing());
      store.tables.app_settings!.push({
        key: "promo_modal",
        value: { ...defaultPromoModal(), couponCode: "WELCOME10" },
        updated_at: "2026-12-01T09:00:00.000Z",
        updated_by: null,
      });
      expect(await rename()).toMatchObject({ ok: true });
      expect(on("app_settings")).toHaveLength(0);
    });

    test("every other edit of that coupon is free, and the windows are not even read", async () => {
      stored().push(existing());
      windowNames("WELCOME10", { enabled: true });
      const reply = await updateCoupon("token", COUPON, edit());
      expect(reply).toMatchObject({ ok: true, code: "WELCOME10" });
      expect(stored()[0]!.discount_value).toBe(15);
      expect(on("promo_windows")).toHaveLength(0);
    });

    test("a creation never asks: a code nobody has used cannot be in a window by being new", async () => {
      windowNames("SPRING26");
      expect(
        await createCoupon("token", form({ code: "spring26" })),
      ).toMatchObject({ ok: true, code: "SPRING26" });
      expect(on("promo_windows")).toHaveLength(0);
    });

    test("a coupon that has been used says code_locked first, and the windows are not asked", async () => {
      stored().push(existing());
      windowNames("WELCOME10");
      store.tables.coupon_redemptions!.push({
        id: "r1",
        coupon_id: COUPON,
        booking_id: BOOKING,
      });
      store.tables.bookings!.push({ id: BOOKING, status: "confirmed" });
      expect(await rename()).toEqual({
        ok: false,
        error: "code_locked",
        field: "code",
      });
      expect(on("promo_windows")).toHaveLength(0);
    });

    test("a read the database answered with an error never blocks the edit, and is logged", async () => {
      stored().push(existing());
      windowNames("WELCOME10");
      const loud = quiet();
      answer = (table) =>
        table === "promo_windows"
          ? { data: null, error: { message: "boom" } }
          : undefined;
      const reply = await rename();
      const logged = loud.mock.calls.map((call) => String(call[0]));
      loud.mockRestore();
      expect(reply).toMatchObject({ ok: true, code: "SPRING26" });
      expect(logged.some((line) => line.includes("[promo]"))).toBe(true);
    });

    test("a client that throws on that read never blocks the edit either, and says nothing of why", async () => {
      stored().push(existing());
      windowNames("WELCOME10");
      const loud = quiet();
      answer = (table) => {
        if (table === "promo_windows") throw new Error("password=hunter2");
        return undefined;
      };
      const reply = await rename();
      loud.mockRestore();
      expect(reply).toMatchObject({ ok: true, code: "SPRING26" });
      expect(JSON.stringify(reply)).not.toContain("hunter2");
    });

    test("a read that never answers still ends the call at its clock, before any write", async () => {
      stored().push(existing());
      windowNames("WELCOME10");
      const loud = quiet();
      answer = (table) =>
        table === "promo_windows" ? new Promise<Answer>(() => {}) : undefined;
      const result = await saveCouponCore(
        "token",
        { mode: "update", id: COUPON },
        edit({ code: "SPRING26" }),
        { deadlineMs: 40 },
      );
      loud.mockRestore();
      expect(result.reply).toEqual({ ok: false, error: "timeout" });
      expect(result.written).toBe(false);
      expect(on("coupons", "update")).toHaveLength(0);
      expect(stored()[0]!.code).toBe("WELCOME10");
    });

    test("through the door the refusal reaches the form as a field of its own, and the site is not told (nothing was written)", async () => {
      stored().push(existing());
      windowNames("WELCOME10");
      const result = await saveCouponCore(
        "token",
        { mode: "update", id: COUPON },
        edit({ code: "SPRING26" }),
      );
      expect(result).toEqual({ reply: refusedInWindow, written: false });
    });
  });

  test("a coupon that is not there is not_found, and nothing is written", async () => {
    expect(await updateCoupon("token", COUPON, edit())).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(on("coupons", "update")).toHaveLength(0);
  });

  test("a coupon that goes between the read and the write is not_found, not a success", async () => {
    stored().push(existing());
    answer = (table, kind) =>
      table === "coupons" && kind === "update"
        ? { data: [], error: null }
        : undefined;
    expect(await updateCoupon("token", COUPON, edit())).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([
    [""],
    ["1"],
    [`${COUPON} or 1=1`],
    ["00000000-0000-0000-0000-000000000000"],
    [null],
    [undefined],
    [{}],
  ])("%p is not an id: invalid, and nothing is read", async (id) => {
    expect(
      await updateCoupon("token", id as unknown as string, edit()),
    ).toEqual({ ok: false, error: "invalid" });
    expect(store.log).toHaveLength(0);
  });

  test("the same checks as a creation: an edit cannot name a segment that is gone", async () => {
    stored().push(existing());
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ eligibility: { kind: "segment", segmentId: MISSING } }),
    );
    expect(reply).toEqual({ ok: false, error: "unknown_segment" });
    expect(on("coupons", "update")).toHaveLength(0);
  });

  test("an edit cannot make the eligibility unreadable: whatever kind it is changed to is read back by the judge's own parser", async () => {
    stored().push(existing());
    for (const eligibility of [
      { kind: "conditions", conditions: newClientConditions() },
      { kind: "segment", segmentId: SEGMENT },
      { kind: "everyone" },
    ] as const) {
      const reply = await updateCoupon(
        "token",
        COUPON,
        edit({ eligibility: eligibility as never }),
      );
      expect(reply.ok).toBe(true);
      expect(parseEligibility(stored()[0]!.eligibility)).toEqual(eligibility);
    }
    // And what cannot be read is never written.
    const bad = await updateCoupon(
      "token",
      COUPON,
      edit({ eligibility: { kind: "conditions" } as never }),
    );
    expect(bad).toMatchObject({ ok: false, error: "invalid" });
    expect(parseEligibility(stored()[0]!.eligibility)).toEqual({
      kind: "everyone",
    });
  });
});

describe("what it points at has to exist", () => {
  test("a segment that exists is fine; one that does not is unknown_segment, and nothing is written", async () => {
    expect(
      await createCoupon(
        "token",
        form({ eligibility: { kind: "segment", segmentId: SEGMENT } }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      await createCoupon(
        "token",
        form({
          code: "OTHER",
          eligibility: { kind: "segment", segmentId: MISSING },
        }),
      ),
    ).toEqual({ ok: false, error: "unknown_segment" });
    expect(stored()).toHaveLength(1);
  });

  test("the conditions need no segment: the schema decides them, and no segment is read", async () => {
    await createCoupon(
      "token",
      form({
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
    );
    expect(on("campaign_segments")).toHaveLength(0);
    expect(stored()).toHaveLength(1);
  });

  test("a session type that does not exist is unknown_tier", async () => {
    expect(
      await createCoupon("token", form({ tierIds: [TIER_80, MISSING] })),
    ).toEqual({ ok: false, error: "unknown_tier" });
    expect(stored()).toHaveLength(0);
  });

  test("a service that does not exist is unknown_service", async () => {
    expect(
      await createCoupon("token", form({ serviceIds: ["sauna"] })),
    ).toEqual({ ok: false, error: "unknown_service" });
    expect(
      await createCoupon(
        "token",
        form({ serviceIds: ["manual-therapies", "sauna"] }),
      ),
    ).toEqual({ ok: false, error: "unknown_service" });
    expect(stored()).toHaveLength(0);
  });

  test("services that exist are fine, an inactive one too, and nothing is read for an empty list", async () => {
    expect(
      await createCoupon(
        "token",
        form({ serviceIds: ["manual-therapies", "facial-therapies"] }),
      ),
    ).toMatchObject({ ok: true });
    store.log.length = 0;
    await createCoupon("token", form({ code: "EVERYTHING" }));
    expect(on("service_settings")).toHaveLength(0);
    // The only read of session types is the one of the active ones, for the
    // price the discount is judged against.
    expect(on("service_tiers").length).toBeGreaterThan(0);
    expect(
      on("service_tiers").every((q) =>
        q.chain.some((s) => s.name === "eq" && s.args[0] === "active"),
      ),
    ).toBe(true);
  });

  test("the reads are reads: nothing is written to the tables it only looks at", async () => {
    await createCoupon(
      "token",
      form({
        discountType: "fixed",
        discountValue: 500,
        serviceIds: ["manual-therapies"],
        tierIds: [TIER_80],
        eligibility: { kind: "segment", segmentId: SEGMENT },
      }),
    );
    for (const table of [
      "service_settings",
      "service_tiers",
      "campaign_segments",
    ]) {
      expect(on(table).every((q) => kindOf(q.chain) === "select")).toBe(true);
    }
  });
});

describe("a fixed discount that could never apply", () => {
  const fixed = (cents: number, over: Partial<CouponInput> = {}) =>
    createCoupon(
      "token",
      form({ discountType: "fixed", discountValue: cents, ...over }),
    );
  const never = {
    ok: false as const,
    error: "discount_never_applies" as const,
  };

  test("it must leave at least 1 EUR on the most expensive session type it covers: 80 EUR takes 79 off, not 79,01", async () => {
    const only80 = { tierIds: [TIER_80] };
    expect(await fixed(8_000, only80)).toEqual(never);
    // The literal reading ("less than the price") would let these through:
    // they would leave under the bank's minimum and never work.
    expect(await fixed(7_950, only80)).toEqual(never);
    expect(await fixed(7_901, only80)).toEqual(never);
    expect(await fixed(7_900, only80)).toMatchObject({ ok: true });
    expect(await fixed(1, { ...only80, code: "ONE-CENT" })).toMatchObject({
      ok: true,
    });
    expect(stored()).toHaveLength(2);
  });

  test("the price is the web price, as text too; with none, the centre's", async () => {
    // 60.00 as text: 59 off leaves exactly 1 EUR.
    expect(await fixed(5_900, { tierIds: [TIER_60] })).toMatchObject({
      ok: true,
    });
    expect(await fixed(5_901, { tierIds: [TIER_60], code: "TEXT" })).toEqual(
      never,
    );
    // No web price: the centre's 120 is what the form charges.
    expect(
      await fixed(11_900, { tierIds: [TIER_CENTRE], code: "CENTRE" }),
    ).toMatchObject({ ok: true });
    expect(
      await fixed(11_901, { tierIds: [TIER_CENTRE], code: "CENTRE2" }),
    ).toEqual(never);
  });

  test("it only has to apply to SOMETHING it covers: the most expensive one counts, not the cheapest", async () => {
    // 70 EUR off: 80 EUR can take it, 60 EUR cannot.
    expect(
      await fixed(7_000, { serviceIds: ["manual-therapies"] }),
    ).toMatchObject({ ok: true });
  });

  test("the covered set is the service's session types AND the listed ones, active ones only", async () => {
    // The inactive 300 EUR session type is not counted: 250 EUR would only
    // work on it, so nothing a client can book is covered at that amount.
    expect(
      await fixed(25_000, { serviceIds: ["facial-therapies"], code: "FACIAL" }),
    ).toEqual(never);
    // A listed session type of another service raises the highest price.
    expect(
      await fixed(7_000, {
        serviceIds: ["facial-therapies"],
        tierIds: [TIER_80],
        code: "UNION",
      }),
    ).toMatchObject({ ok: true });
  });

  test("with both lists empty it covers every ACTIVE session type, whatever the service", async () => {
    // The dearest active one is 120 EUR (the centre's price) or 80: 100 EUR
    // off applies to the 120 one.
    expect(await fixed(10_000)).toMatchObject({ ok: true });
    expect(await fixed(12_000, { code: "TOOMUCH" })).toEqual(never);
    expect(
      on("service_tiers").some((q) =>
        q.chain.some((s) => s.name === "eq" && s.args[0] === "active"),
      ),
    ).toBe(true);
  });

  test("a coupon that covers nothing with a price would never take anything off", async () => {
    expect(await fixed(500, { tierIds: [TIER_NO_PRICE] })).toEqual(never);
    expect(await fixed(500, { tierIds: [TIER_OFF], code: "OFF" })).toEqual(
      never,
    );
    expect(stored()).toHaveLength(0);
  });

  // A percent is held to it too: 99 % of a treatment under 99,50 EUR leaves
  // less than the 1,00 EUR the bank takes, and `couponDiscountCents` says the
  // coupon does not apply to it.
  test("a percent that would leave under 1 EUR on every treatment it covers is refused, as a fixed amount is", async () => {
    const percent = (value: number, over: Partial<CouponInput> = {}) =>
      createCoupon(
        "token",
        form({
          discountValue: value,
          ...over,
          code: `PCT-${value}-${Math.random().toString(36).slice(2, 7)}`,
        }),
      );
    // 99 % of 60 EUR leaves 0,60; of 80 EUR, 0,80.
    expect(await percent(99, { tierIds: [TIER_60] })).toEqual(never);
    expect(await percent(99, { tierIds: [TIER_80] })).toEqual(never);
    expect(await percent(99, { serviceIds: ["manual-therapies"] })).toEqual(
      never,
    );
    // The edge: 99,50 leaves 0,995, which rounds to 1,00; 99,49 leaves 0,99.
    expect(await percent(99, { tierIds: [TIER_99_50] })).toMatchObject({
      ok: true,
    });
    expect(await percent(99, { tierIds: [TIER_99_49] })).toEqual(never);
    // Scoped to ONLY treatments under 99,50 EUR: refused. One dearer one
    // among them is enough for it to apply somewhere.
    expect(
      await percent(99, { tierIds: [TIER_60, TIER_99_49, TIER_80] }),
    ).toEqual(never);
    expect(await percent(99, { tierIds: [TIER_60, TIER_99_50] })).toMatchObject(
      { ok: true },
    );
    // A smaller percent is fine on the same treatments.
    expect(await percent(50, { tierIds: [TIER_60] })).toMatchObject({
      ok: true,
    });
    expect(stored()).toHaveLength(3);
  });

  test("a percent on everything keeps working: the dearest active treatment decides", async () => {
    // The dearest active one is 120 EUR: 99 % leaves 1,20.
    expect(
      await createCoupon("token", form({ discountValue: 99 })),
    ).toMatchObject({ ok: true });
    // Switch the dearest ones off and 99 % has nothing left to apply to.
    for (const tier of store.tables.service_tiers!) {
      if (Number(tier.price_eur ?? tier.price_center_eur) > 90) {
        tier.active = false;
      }
    }
    expect(
      await createCoupon("token", form({ code: "AGAIN", discountValue: 99 })),
    ).toEqual(never);
  });

  test("a percent that covers nothing on sale at a price is refused too", async () => {
    expect(
      await createCoupon("token", form({ tierIds: [TIER_NO_PRICE] })),
    ).toEqual(never);
    expect(
      await createCoupon("token", form({ code: "OFF", tierIds: [TIER_OFF] })),
    ).toEqual(never);
  });

  test("an edit that turns a coupon into one that never applies is refused, and the coupon is untouched", async () => {
    stored().push(existing({ tier_ids: [TIER_80] }));
    const reply = await updateCoupon(
      "token",
      COUPON,
      form({
        code: "WELCOME10",
        discountType: "fixed",
        discountValue: 8_000,
        tierIds: [TIER_80],
      }),
    );
    expect(reply).toEqual({ ok: false, error: "discount_never_applies" });
    expect(stored()[0]!.discount_type).toBe("percent");
  });

  test("the top of an integer passes the schema and is stopped here, as what it is", async () => {
    expect(await fixed(2_147_483_647)).toEqual(never);
  });
});

describe("setCouponActive", () => {
  test("it writes the switch and the time, and nothing else", async () => {
    stored().push(existing());
    const before = Date.now();
    expect(await setCouponActive("token", COUPON, false)).toEqual({
      ok: true,
      id: COUPON,
      active: false,
      updatedAt: expect.any(String),
    });
    const writes = on("coupons", "update");
    expect(writes).toHaveLength(1);
    expect(filters(writes[0]!.chain)).toEqual({ id: COUPON });
    const payload = argsOf(writes[0]!.chain, "update")?.[0] as Row;
    expect(Object.keys(payload).sort()).toEqual(["active", "updated_at"]);
    expect(payload.active).toBe(false);
    expect(Date.parse(payload.updated_at as string)).toBeGreaterThanOrEqual(
      before,
    );
    // Everything else of the row is as it was.
    expect(stored()[0]).toEqual({
      ...existing(),
      active: false,
      updated_at: payload.updated_at,
    });
    // It reads nothing first: a switch is a single write.
    expect(store.log).toHaveLength(1);
    // The reply carries the instant it wrote, for the next edit to expect.
    expect(
      (await setCouponActive("token", COUPON, true)) as { updatedAt: string },
    ).toMatchObject({ updatedAt: stored()[0]!.updated_at });
  });

  test("it switches on again", async () => {
    stored().push(existing({ active: false }));
    expect(await setCouponActive("token", COUPON, true)).toMatchObject({
      ok: true,
      active: true,
    });
    expect(stored()[0]!.active).toBe(true);
  });

  test("a coupon that is not there is not_found", async () => {
    expect(await setCouponActive("token", COUPON, false)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([
    ["true as text", COUPON, "true"],
    ["1", COUPON, 1],
    ["nothing", COUPON, undefined],
    ["null", COUPON, null],
    ["an id that is not one", "1", true],
    ["no id", undefined, true],
    ["the nil id", "00000000-0000-0000-0000-000000000000", true],
  ])("%s is refused: invalid, and nothing is written", async (_n, id, on_) => {
    expect(
      await setCouponActive("token", id as string, on_ as unknown as boolean),
    ).toEqual({ ok: false, error: "invalid" });
    expect(store.log).toHaveLength(0);
  });

  test("a database that refuses is failed, and its words stay in the log", async () => {
    stored().push(existing());
    const loud = quiet();
    answer = () => ({
      data: null,
      error: { message: 'permission denied for table "coupons"' },
    });
    const reply = await setCouponActive("token", COUPON, false);
    const logged = JSON.stringify(loud.mock.calls);
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(logged).toContain("permission denied");
  });
});

describe("when the database does not take it", () => {
  test("the database's own words stay in the log, never in the answer", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? {
            data: null,
            error: {
              message: 'permission denied for table "coupons"',
              code: "42501",
            },
          }
        : undefined;
    const reply = await createCoupon("token", form());
    const logged = JSON.stringify(loud.mock.calls);
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(reply)).not.toContain("permission");
    expect(logged).toContain("permission denied");
  });

  test("a read that fails is failed, and nothing is written", async () => {
    const loud = quiet();
    answer = (table) =>
      table === "service_settings"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    const reply = await createCoupon(
      "token",
      form({ serviceIds: ["manual-therapies"] }),
    );
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(on("coupons", "insert")).toHaveLength(0);
  });

  test("a client that throws is an answer too, never an exception in the screen", async () => {
    const loud = quiet();
    answer = () => {
      throw new Error("socket hang up");
    };
    await expect(createCoupon("token", form())).resolves.toEqual({
      ok: false,
      error: "failed",
    });
    await expect(setCouponActive("token", COUPON, true)).resolves.toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
  });

  test("a creation that comes back with no row is failed, not a success without an id", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? { data: null, error: null }
        : undefined;
    expect(await createCoupon("token", form())).toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
  });
});

describe("it always answers, and says whether a write may have landed", () => {
  const never = () => new Promise<Answer>(() => {});

  test("a write that never answers is 'no answer in time', within the limit, and it may have been saved", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "coupons" && kind === "insert" ? never() : undefined;
    const started = Date.now();
    const result = await saveCouponCore("token", { mode: "create" }, form(), {
      deadlineMs: 40,
    });
    loud.mockRestore();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result).toEqual({
      reply: { ok: false, error: "timeout" },
      written: true,
    });
  });

  test("a read that never answers is a timeout BEFORE any write: nothing is begun, and nothing may have landed", async () => {
    const loud = quiet();
    answer = (table) => (table === "service_settings" ? never() : undefined);
    const result = await saveCouponCore(
      "token",
      { mode: "create" },
      form({ serviceIds: ["manual-therapies"], tierIds: [TIER_80] }),
      { deadlineMs: 40 },
    );
    loud.mockRestore();
    expect(result).toEqual({
      reply: { ok: false, error: "timeout" },
      written: false,
    });
    // The step after the one that hung was never sent.
    expect(on("service_tiers")).toHaveLength(0);
    expect(on("coupons", "insert")).toHaveLength(0);
  });

  test("a session check that never answers is the same, and nothing was read", async () => {
    const loud = quiet();
    authHangs = true;
    const result = await saveCouponCore("token", { mode: "create" }, form(), {
      deadlineMs: 40,
    });
    loud.mockRestore();
    expect(result).toEqual({
      reply: { ok: false, error: "timeout" },
      written: false,
    });
    expect(store.log).toHaveLength(0);
  });

  test("the switch that never answers is a timeout that may have landed", async () => {
    const loud = quiet();
    answer = () => never();
    const result = await setCouponActiveCore("token", COUPON, true, {
      deadlineMs: 40,
    });
    loud.mockRestore();
    expect(result).toEqual({
      reply: { ok: false, error: "timeout" },
      written: true,
    });
  });

  test("written is true after a save, false after every refusal", async () => {
    expect(await saveCouponCore("token", { mode: "create" }, form())).toEqual({
      reply: {
        ok: true,
        id: expect.any(String),
        code: "BIENVENIDA10",
        updatedAt: expect.any(String),
      },
      written: true,
    });
    const loud = quiet();
    for (const refused of [
      await saveCouponCore("token", { mode: "create" }, form()), // code taken
      await saveCouponCore("token", { mode: "create" }, { nope: 1 }),
      await saveCouponCore("token", { mode: "update", id: MISSING }, form()),
      await setCouponActiveCore("token", MISSING, true), // not found
    ]) {
      expect(refused.reply.ok).toBe(false);
      expect(refused.written).toBe(false);
    }
    role = "staff";
    expect(
      (await saveCouponCore("token", { mode: "create" }, form())).written,
    ).toBe(false);
    loud.mockRestore();
  });

  test("the limit is the server's, not an argument of the action", () => {
    // Every argument of an action comes from the browser.
    expect(createCoupon.length).toBe(2);
    expect(updateCoupon.length).toBe(3);
    expect(setCouponActive.length).toBe(3);
  });
});

describe("an edit never switches the coupon", () => {
  const edit = (over: Partial<CouponInput> = {}) =>
    form({ code: "WELCOME10", name: "Edited", ...over });

  test("a coupon switched off meanwhile stays off when a form that still says on is saved", async () => {
    stored().push(existing());
    // The form opens with the coupon on...
    const opened = existing().active;
    expect(opened).toBe(true);
    // ...somebody switches it off from the list...
    await setCouponActive("token", COUPON, false);
    // ...and the form, still saying on, is saved.
    const reply = await updateCoupon("token", COUPON, edit({ active: true }));
    expect(reply.ok).toBe(true);
    expect(stored()[0]).toMatchObject({ name: "Edited", active: false });
  });

  test("and the other way: one switched on meanwhile stays on", async () => {
    stored().push(existing({ active: false }));
    await setCouponActive("token", COUPON, true);
    await updateCoupon("token", COUPON, edit({ active: false }));
    expect(stored()[0]!.active).toBe(true);
  });

  test("an edit never writes the column at all", async () => {
    stored().push(existing());
    await updateCoupon("token", COUPON, edit({ active: false }));
    const payload = argsOf(on("coupons", "update")[0]!.chain, "update")?.[0];
    expect("active" in (payload as Row)).toBe(false);
  });

  test("a creation still writes it: that is where a coupon is made on or off", async () => {
    await createCoupon("token", form({ active: false }));
    expect(stored()[0]!.active).toBe(false);
  });
});

describe("an edit of a coupon that changed since the form opened", () => {
  const T0 = "2026-11-01T09:00:00.000Z";
  const edit = (over: Record<string, unknown> = {}) =>
    ({
      ...form({ code: "WELCOME10", name: "Edited" }),
      ...over,
    }) as unknown as CouponInput;

  test("an edit that still matches goes through and carries the instant it wrote", async () => {
    stored().push(existing({ updated_at: T0 }));
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ expectedUpdatedAt: T0 }),
    );
    expect(reply).toMatchObject({ ok: true, id: COUPON });
    expect(stored()[0]!.name).toBe("Edited");
    expect((reply as { updatedAt: string }).updatedAt).toBe(
      stored()[0]!.updated_at as string,
    );
    expect(stored()[0]!.updated_at).not.toBe(T0);
    // The condition is part of the write itself, not a check before it.
    const write = on("coupons", "update")[0]!;
    expect(filters(write.chain)).toEqual({ id: COUPON, updated_at: T0 });
    // The expectation is not a column of the coupon.
    const payload = argsOf(write.chain, "update")?.[0] as Row;
    expect("expectedUpdatedAt" in payload).toBe(false);
  });

  test("a coupon somebody else saved meanwhile is stale: nothing is written and it says so", async () => {
    stored().push(existing({ updated_at: "2026-11-02T10:00:00.000Z" }));
    const before = { ...stored()[0]! };
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ expectedUpdatedAt: T0 }),
    );
    expect(reply).toEqual({ ok: false, error: "stale" });
    expect(stored()[0]).toEqual(before);
  });

  test("two edits of the same form: the second one is stale, then goes through with the instant the first returned", async () => {
    stored().push(existing({ updated_at: T0 }));
    const first = await updateCoupon(
      "token",
      COUPON,
      edit({ name: "First", expectedUpdatedAt: T0 }),
    );
    expect(first.ok).toBe(true);
    // Another administrator, still on the form that opened at T0.
    const second = await updateCoupon(
      "token",
      COUPON,
      edit({ name: "Second", expectedUpdatedAt: T0 }),
    );
    expect(second).toEqual({ ok: false, error: "stale" });
    expect(stored()[0]!.name).toBe("First");
    // She reloads (or the first one saves again with what the save returned).
    const again = await updateCoupon(
      "token",
      COUPON,
      edit({
        name: "Third",
        expectedUpdatedAt: (first as { updatedAt: string }).updatedAt,
      }),
    );
    expect(again.ok).toBe(true);
    expect(stored()[0]!.name).toBe("Third");
  });

  test("a switch from the list changes the instant too: an open form is stale until it reloads", async () => {
    stored().push(existing({ updated_at: T0 }));
    await setCouponActive("token", COUPON, false);
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ expectedUpdatedAt: T0 }),
    );
    expect(reply).toEqual({ ok: false, error: "stale" });
    expect(stored()[0]).toMatchObject({ name: "Welcome", active: false });
  });

  test("a coupon that is gone is not_found, not stale", async () => {
    const reply = await updateCoupon(
      "token",
      COUPON,
      edit({ expectedUpdatedAt: T0 }),
    );
    expect(reply).toEqual({ ok: false, error: "not_found" });
    // Gone between the read and the write: the second read tells.
    stored().push(existing({ updated_at: T0 }));
    let reads = 0;
    answer = (table, kind) => {
      if (table !== "coupons") return undefined;
      if (kind === "update") {
        stored().length = 0;
        return { data: [], error: null };
      }
      return ++reads > 1 ? { data: null, error: null } : undefined;
    };
    expect(
      await updateCoupon("token", COUPON, edit({ expectedUpdatedAt: T0 })),
    ).toEqual({ ok: false, error: "not_found" });
  });

  test("without an expectation the old behaviour stands: the last save wins", async () => {
    stored().push(existing({ updated_at: "2026-11-02T10:00:00.000Z" }));
    expect(await updateCoupon("token", COUPON, edit())).toMatchObject({
      ok: true,
    });
    expect(filters(on("coupons", "update")[0]!.chain)).toEqual({ id: COUPON });
    // null and undefined are "no expectation" too.
    expect(
      await updateCoupon("token", COUPON, edit({ expectedUpdatedAt: null })),
    ).toMatchObject({ ok: true });
    expect(
      await updateCoupon(
        "token",
        COUPON,
        edit({ expectedUpdatedAt: undefined }),
      ),
    ).toMatchObject({ ok: true });
  });

  test.each([
    ["a date and no time", "2026-11-01"],
    ["no milliseconds", "2026-11-01T09:00:00Z"],
    ["an offset instead of Z", "2026-11-01T09:00:00.000+00:00"],
    ["a date that rolls over", "2026-02-30T09:00:00.000Z"],
    ["text", "yesterday"],
    ["a number", 1_800_000_000_000],
    ["an empty text", ""],
  ])(
    "an expectation that is %s is refused, and nothing is read",
    async (_n, bad) => {
      stored().push(existing());
      expect(
        await updateCoupon("token", COUPON, edit({ expectedUpdatedAt: bad })),
      ).toEqual({ ok: false, error: "invalid" });
      expect(store.log).toHaveLength(0);
    },
  );

  test("on a creation there is nothing to be stale against: the key is refused like any other", async () => {
    expect(
      await createCoupon("token", edit({ expectedUpdatedAt: T0 })),
    ).toEqual({ ok: false, error: "invalid" });
    expect(store.log).toHaveLength(0);
  });

  test("the other refusals come first when the form itself is wrong", async () => {
    stored().push(existing({ updated_at: "2026-11-02T10:00:00.000Z" }));
    expect(
      await updateCoupon(
        "token",
        COUPON,
        edit({ expectedUpdatedAt: T0, discountValue: 0 }),
      ),
    ).toEqual({ ok: false, error: "invalid", field: "discountValue" });
  });
});

describe("what the conditions name has to exist too", () => {
  const withServices = (services: string[]): Partial<CouponInput> => ({
    eligibility: {
      kind: "conditions",
      conditions: { ...newClientConditions(), services },
    },
  });

  test("a service named in the conditions that exists is fine", async () => {
    expect(
      await createCoupon("token", form(withServices(["manual-therapies"]))),
    ).toMatchObject({ ok: true });
  });

  test("one that does not exist is unknown_service, on the eligibility, and nothing is written", async () => {
    expect(
      await createCoupon(
        "token",
        form(withServices(["manual-therapies", "sauna"])),
      ),
    ).toEqual({ ok: false, error: "unknown_service", field: "eligibility" });
    expect(stored()).toHaveLength(0);
  });

  test("the scope's and the conditions' services are looked up together, once", async () => {
    await createCoupon(
      "token",
      form({
        serviceIds: ["manual-therapies"],
        ...withServices(["manual-therapies", "facial-therapies"]),
      }),
    );
    const lookups = on("service_settings");
    expect(lookups).toHaveLength(1);
    expect(argsOf(lookups[0]!.chain, "in")).toEqual([
      "id",
      ["manual-therapies", "facial-therapies"],
    ]);
  });

  test("a scope service that does not exist is still the scope's own refusal", async () => {
    expect(
      await createCoupon(
        "token",
        form({
          serviceIds: ["sauna"],
          ...withServices(["manual-therapies"]),
        }),
      ),
    ).toEqual({ ok: false, error: "unknown_service" });
  });

  test.each([
    ["a comma", ["a,b"]],
    ["a parenthesis", ["a)"]],
    ["a quote", ['a"b']],
    ["a space", ["manual therapies"]],
    ["nothing", [""]],
    ["more than 64 characters", ["a".repeat(65)]],
    ["more than 20 of them", Array.from({ length: 21 }, (_, i) => `s${i}`)],
  ])("a service with %s is refused by the schema", async (_n, services) => {
    expect(await createCoupon("token", form(withServices(services)))).toEqual({
      ok: false,
      error: "invalid",
      field: "eligibility",
    });
    expect(store.log).toHaveLength(0);
  });
});

describe("a duplicate code and what may have been written", () => {
  test("the SQLSTATE alone is a taken code, whatever the text says", async () => {
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? { data: null, error: { code: "23505", message: "boom" } }
        : undefined;
    expect(await createCoupon("token", form())).toEqual({
      ok: false,
      error: "code_taken",
      field: "code",
    });
    // On an edit too.
    stored().push(existing());
    answer = (table, kind) =>
      table === "coupons" && kind === "update"
        ? { data: null, error: { code: "23505", message: "boom" } }
        : undefined;
    expect(
      await updateCoupon("token", COUPON, form({ code: "WELCOME10" })),
    ).toEqual({ ok: false, error: "code_taken", field: "code" });
  });

  // Typed loosely on purpose: what is compared is the shape, and `toEqual`
  // would otherwise want the reply's whole union spelled out.
  const outcome = (reply: object, written: boolean) =>
    ({ reply, written }) as never;

  test("an error the database ANSWERED with (it has a SQLSTATE) means nothing was written", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? { data: null, error: { code: "23514", message: "check violated" } }
        : undefined;
    expect(await saveCouponCore("token", { mode: "create" }, form())).toEqual(
      outcome({ ok: false, error: "failed" }, false),
    );
    loud.mockRestore();
  });

  test("an error with no code (a gateway's 502 or 504 with a text body) may have been written behind it: written stays true", async () => {
    const loud = quiet();
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? { data: null, error: { message: "<html>502 Bad Gateway</html>" } }
        : undefined;
    expect(await saveCouponCore("token", { mode: "create" }, form())).toEqual(
      outcome({ ok: false, error: "failed" }, true),
    );

    // The same for an edit and for the switch.
    stored().push(existing());
    answer = (table, kind) =>
      table === "coupons" && kind === "update"
        ? { data: null, error: { message: "504 Gateway Timeout" } }
        : undefined;
    expect(
      await saveCouponCore(
        "token",
        { mode: "update", id: COUPON },
        form({ code: "WELCOME10" }),
      ),
    ).toEqual(outcome({ ok: false, error: "failed" }, true));
    expect(await setCouponActiveCore("token", COUPON, false)).toEqual(
      outcome({ ok: false, error: "failed" }, true),
    );
    loud.mockRestore();
  });

  test("a code with no number but the constraint's name is a duplicate, and the database answered", async () => {
    answer = (table, kind) =>
      table === "coupons" && kind === "insert"
        ? {
            data: null,
            error: {
              message:
                'duplicate key value violates unique constraint "coupons_code_key"',
            },
          }
        : undefined;
    expect(
      await saveCouponCore("token", { mode: "create" }, form()),
    ).toMatchObject({
      reply: { ok: false, error: "code_taken" },
      written: false,
    });
  });

  test("the database answering that nothing matched is an answer: written is false", async () => {
    expect(await setCouponActiveCore("token", MISSING, true)).toEqual(
      outcome({ ok: false, error: "not_found" }, false),
    );
  });
});

describe("the clock is stopped when the call ends", () => {
  /** The handle of the timer set with this exact delay, and whether it was cleared. */
  async function timerOf<T>(delay: number, work: () => Promise<T>) {
    const handles: unknown[] = [];
    const set = globalThis.setTimeout;
    const setSpy = spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: () => void,
      ms?: number,
      ...rest: unknown[]
    ) => {
      const handle = (set as (...a: unknown[]) => unknown)(fn, ms, ...rest);
      if (ms === delay) handles.push(handle);
      return handle;
    }) as typeof setTimeout);
    const clear = globalThis.clearTimeout;
    const cleared: unknown[] = [];
    const clearSpy = spyOn(globalThis, "clearTimeout").mockImplementation(((
      handle: unknown,
    ) => {
      cleared.push(handle);
      return (clear as (h: unknown) => void)(handle);
    }) as typeof clearTimeout);
    try {
      await work();
    } finally {
      setSpy.mockRestore();
      clearSpy.mockRestore();
    }
    return { handles, cleared };
  }

  test("after a save, after a refusal and after a failure the deadline's timer is cleared, not left to fire", async () => {
    const loud = quiet();
    const cases: [string, number, () => Promise<unknown>][] = [
      [
        "a save",
        7_001,
        () =>
          saveCouponCore("t", { mode: "create" }, form(), {
            deadlineMs: 7_001,
          }),
      ],
      [
        "a refusal of the form",
        7_002,
        () =>
          saveCouponCore(
            "t",
            { mode: "create" },
            { nope: 1 },
            { deadlineMs: 7_002 },
          ),
      ],
      [
        "a stranger",
        7_003,
        async () => {
          role = "staff";
          await saveCouponCore("t", { mode: "create" }, form(), {
            deadlineMs: 7_003,
          });
        },
      ],
      [
        "a database that throws",
        7_004,
        async () => {
          role = "admin";
          answer = () => {
            throw new Error("socket hang up");
          };
          await saveCouponCore("t", { mode: "create" }, form(), {
            deadlineMs: 7_004,
          });
        },
      ],
    ];
    for (const [what, delay, work] of cases) {
      const { handles, cleared } = await timerOf(delay, work);
      expect({ what, timers: handles.length }).toEqual({ what, timers: 1 });
      expect({ what, cleared: cleared.includes(handles[0]) }).toEqual({
        what,
        cleared: true,
      });
    }
    loud.mockRestore();
  });
});
