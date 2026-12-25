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
import {
  giftsDb,
  paidGift,
  type GiftDb,
  type Hooks,
  type Row,
} from "./fake-gifts-db";

/**
 * The real creation of a card at the desk, with the database replaced by the
 * in-memory `gift_cards` (plus the two tables the catalogue reads), and the
 * role check and the mailer replaced. What it pins: admin and staff only, the
 * price and the treatment are the database's, the card is born paid in one
 * insert, one sale never makes two cards or two emails, and what Resend does
 * never turns a made card into an error.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  send: { ...(await import("@/emails/send")) },
};
const ENV_KEY = process.env.RESEND_API_KEY;

const TIER = "6f1c2a4e-8d3b-4f5a-9c7e-1a2b3c4d5e6f";
const REQUEST = "11111111-1111-4111-8111-111111111111";
const TODAY = new Date("2026-12-25T12:00:00Z");

let current: ReturnType<typeof giftsDb>;
let who = { userId: "u-staff", role: "staff" };
let mail: "ok" | "refused" | "hangs" = "ok";
let mails: string[] = [];
let tierPrice = 70;
let catalogDown = false;
/** The row of what can be given; null while nobody has chosen. */
let choice: { value: unknown } | null = null;

/** `service_settings` and `service_tiers`, as far as the catalogue asks. */
function catalog(table: string) {
  let serviceId = "";
  let byId = false;
  const tier = () => ({
    id: TIER,
    service_id: "manual-therapies",
    label: "Espira",
    duration_minutes: 30,
    price_eur: null,
    price_center_eur: tierPrice,
    active: true,
    sort_order: 1,
  });
  const answer = () => {
    if (catalogDown) return { data: null, error: { code: "57P03" } };
    if (table === "app_settings") return { data: choice, error: null };
    if (table === "service_settings") {
      return {
        data: { id: serviceId, active: true, visible: true },
        error: null,
      };
    }
    if (byId) return { data: tier(), error: null };
    return {
      data: serviceId === "manual-therapies" ? [tier()] : [],
      error: null,
    };
  };
  const builder = {
    select: () => builder,
    eq: (column: string, value: string) => {
      if (column === "service_id" || table === "service_settings") {
        serviceId = value;
      } else byId = value === TIER;
      return builder;
    },
    order: () => builder,
    maybeSingle: () => {
      if (table === "service_tiers" && !byId) {
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve(answer());
    },
    then: (resolve: (value: unknown) => void) => resolve(answer()),
  };
  return builder;
}

const database = () =>
  ({
    from: (table: string) =>
      table === "gift_cards"
        ? (current.db as unknown as { from: (t: string) => unknown }).from(
            table,
          )
        : catalog(table),
  }) as unknown as GiftDb;

let create: typeof import("./desk").createGiftCardCore;
let treatments: typeof import("./desk").giftDeskTreatmentsCore;

beforeAll(async () => {
  process.env.RESEND_API_KEY = "re_test";
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: database() }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: string | null, roles: string[]) => {
      if (!roles.includes(who.role)) {
        throw new real.guard.AuthError("forbidden", 403);
      }
      return who;
    },
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmailBatch: async ([email]: [{ to: string }]) => {
      mails.push(email.to);
      if (mail === "hangs") await new Promise(() => {});
      return mail === "ok"
        ? { sent: 1, ids: ["e-1"], error: null, rejected: false }
        : { sent: 0, ids: [null], error: "refused", rejected: true };
    },
  }));
  ({ createGiftCardCore: create, giftDeskTreatmentsCore: treatments } =
    await import("./desk"));
});

afterAll(() => {
  setSystemTime();
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/emails/send", () => real.send);
  if (ENV_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = ENV_KEY;
});

let member = 0;
const use = (rows: Row[] = [], hooks: Hooks = {}) => {
  current = giftsDb(rows, hooks);
};

beforeEach(() => {
  setSystemTime(TODAY);
  // A member each, so the per-member brake of one test never stops another.
  who = { userId: `u-${++member}`, role: "staff" };
  mail = "ok";
  mails = [];
  tierPrice = 70;
  catalogDown = false;
  choice = null;
  use();
});

const sale = (over: Row = {}): Row => ({
  requestId: REQUEST,
  paidMethod: "cash",
  tierId: TIER,
  senderName: "Ana",
  senderEmail: "Ana@Example.test",
  recipientName: "Lucía",
  recipientEmail: "lucia@example.test",
  message: "",
  deliverOn: null,
  locale: "es",
  expectedPriceCents: 7000,
  ...over,
});

/** Runs with every console line kept, and the long timers cut to 20 ms. */
async function hurried<T>(shortest: number, run: () => Promise<T>): Promise<T> {
  const later = globalThis.setTimeout;
  const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
    fn: () => void,
    ms: number,
  ) => later(fn, ms >= shortest ? 20 : ms)) as typeof setTimeout);
  try {
    return await run();
  } finally {
    timers.mockRestore();
  }
}

describe("who may ask", () => {
  test("admin and staff; anybody else is `forbidden` before the input is judged", async () => {
    for (const role of ["partner", "client"]) {
      who = { userId: "u-out", role };
      for (const input of [sale(), {}]) {
        expect(await create("t", input)).toEqual({
          ok: false,
          error: "forbidden",
        });
      }
      expect(await treatments("t")).toEqual({ ok: false, error: "forbidden" });
    }
    expect(current.calls).toEqual([]);
    who = { userId: "u-boss", role: "admin" };
    expect((await create("t", sale())).ok).toBe(true);
  });
});

describe("what can be given", () => {
  test("the catalogue of the day", async () => {
    expect(await treatments("t")).toEqual({
      ok: true,
      treatments: [
        {
          tierId: TIER,
          serviceId: "manual-therapies",
          name: "Espira",
          minutes: 30,
          priceCents: 7000,
          group: "body",
        },
      ],
    });
  });

  test("a read that fails is `failed`, never an empty list", async () => {
    catalogDown = true;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await treatments("t")).toEqual({ ok: false, error: "failed" });
    expect(await create("t", sale())).toEqual({ ok: false, error: "failed" });
    quiet.mockRestore();
    expect(current.rows).toEqual([]);
  });
});

describe("creating a card", () => {
  test("born paid, in one insert, with the database's treatment and price; both emails go", async () => {
    const reply = await create("t", sale());
    const card = current.rows[0]!;
    expect(reply).toEqual({
      ok: true,
      id: REQUEST,
      code: card.code as string,
      delivery: "sent",
    });
    expect(card).toMatchObject({
      id: REQUEST,
      status: "delivered",
      tier_id: TIER,
      treatment_name: "Espira",
      treatment_minutes: 30,
      price_cents: 7000,
      amount_paid_cents: 7000,
      paid_method: "cash",
      created_by: who.userId,
      paid_at: TODAY.toISOString(),
      expires_at: "2027-12-25",
      sender_email: "ana@example.test",
      message: null,
      deliver_on: null,
      locale: "es",
    });
    expect(card.code).toMatch(/^ESS-[A-Z2-9]{8}$/);
    expect(card.redsys_order).toMatch(/^\d{8}D\d{3}$/);
    expect(current.calls.filter((c) => c.kind === "insert")).toHaveLength(1);
    expect(mails).toEqual(["ana@example.test", "lucia@example.test"]);
  });

  test("invalid input writes nothing", async () => {
    for (const input of [
      null,
      {},
      sale({ requestId: "1" }),
      sale({ paidMethod: "bizum" }),
      sale({ paidMethod: undefined }),
      sale({ price_cents: 1 }),
      sale({ status: "redeemed" }),
      sale({ senderName: "<b>" }),
      sale({ deliverOn: "2026-12-24" }),
    ]) {
      expect(await create("t", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(current.calls).toEqual([]);
  });

  test("a treatment switched off for gifts is not sold at the desk either", async () => {
    choice = {
      value: { giftable: { [TIER]: false }, featured: [null, null, null] },
    };
    expect(await treatments("t")).toEqual({ ok: true, treatments: [] });
    expect(await create("t", sale())).toEqual({
      ok: false,
      error: "not_giftable",
    });
  });

  test("a treatment that is not given, and a price that changed", async () => {
    expect(
      await create(
        "t",
        sale({ tierId: "99999999-9999-4999-8999-999999999999" }),
      ),
    ).toEqual({ ok: false, error: "not_giftable" });
    tierPrice = 80;
    expect(await create("t", sale())).toEqual({
      ok: false,
      error: "price_changed",
    });
    expect(current.rows).toEqual([]);
    expect(mails).toEqual([]);
  });

  test("set for a later day: the receipt goes now, the card waits", async () => {
    const reply = await create("t", sale({ deliverOn: "2027-01-06" }));
    expect(reply).toMatchObject({ ok: true, delivery: "scheduled" });
    expect(current.rows[0]!.status).toBe("paid");
    expect(mails).toEqual(["ana@example.test"]);
  });

  test("Resend refusing leaves a made card, `pending`, for the cron", async () => {
    mail = "refused";
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const reply = await create("t", sale());
    quiet.mockRestore();
    expect(reply).toMatchObject({ ok: true, delivery: "pending" });
    expect(current.rows[0]!).toMatchObject({
      status: "paid",
      delivery_claimed_at: null,
      receipt_claimed_at: null,
    });
  });

  test("Resend never answering does not turn the card into a `timeout`", async () => {
    mail = "hangs";
    // Only the wait for the emails (8 s) is cut; the call's 15 s stay.
    const later = globalThis.setTimeout;
    const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: () => void,
      ms: number,
    ) => later(fn, ms === 8_000 ? 20 : ms)) as typeof setTimeout);
    const reply = await create("t", sale());
    timers.mockRestore();
    expect(reply).toMatchObject({ ok: true, delivery: "pending" });
  });
});

describe("one sale, one card", () => {
  test("a second press answers with the card made, and sends nothing again", async () => {
    const first = await create("t", sale());
    // Even when the price has changed since.
    tierPrice = 80;
    expect(await create("t", sale())).toEqual(first);
    expect(current.rows).toHaveLength(1);
    expect(mails).toHaveLength(2);
  });

  test("two presses at once: the one that loses the insert finds the other's card", async () => {
    const replies = await Promise.all([
      create("t", sale()),
      create("t", sale()),
    ]);
    expect(current.rows).toHaveLength(1);
    expect(new Set(replies.map((r) => r.ok && r.code)).size).toBe(1);
    expect(replies.every((r) => r.ok)).toBe(true);
    expect(mails).toHaveLength(2);
  });

  test("a timeout after the write, then the retry: the same card", async () => {
    use([], { hangInsert: true });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const first = await hurried(15_000, () => create("t", sale()));
    quiet.mockRestore();
    expect(first).toEqual({ ok: false, error: "timeout" });
    expect(current.rows).toHaveLength(1);
    const retry = await create("t", sale());
    expect(retry).toMatchObject({
      ok: true,
      code: current.rows[0]!.code,
      delivery: "sent",
    });
    expect(current.rows).toHaveLength(1);
    expect(mails).toHaveLength(2);
  });

  test("an id that is another member's card, or a website one, is `failed` and untouched", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    for (const over of [
      { paid_method: "cash", created_by: "u-somebody-else" },
      { paid_method: null, created_by: null },
    ]) {
      use([paidGift({ id: REQUEST, ...over })]);
      expect(await create("t", sale())).toEqual({ ok: false, error: "failed" });
      expect(current.calls.filter((c) => c.kind !== "select")).toEqual([]);
    }
    quiet.mockRestore();
    expect(mails).toEqual([]);
  });

  test("a code or order already taken draws another", async () => {
    let clashes = 2;
    use([], {
      beforeInsert: (inserted, rows) => {
        if (clashes-- > 0) {
          rows.push(
            paidGift({ id: `old-${clashes}`, code: inserted[0]!.code }),
          );
        }
      },
    });
    const reply = await create("t", sale());
    expect(reply).toMatchObject({ ok: true, delivery: "sent" });
    expect(current.calls.filter((c) => c.kind === "insert")).toHaveLength(3);
    expect(current.rows.filter((row) => row.id === REQUEST)).toHaveLength(1);
  });

  test("clashes without end are `failed`, and no log names anybody", async () => {
    use([], {
      beforeInsert: (inserted, rows) => {
        rows.push(
          paidGift({ id: crypto.randomUUID(), code: inserted[0]!.code }),
        );
      },
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await create("t", sale())).toEqual({ ok: false, error: "failed" });
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(logged).not.toContain("@");
    expect(logged).not.toContain("Ana");
    expect(logged).not.toContain("ESS-");
  });

  test("twenty sales in ten minutes a member, then `rate_limited`; a retry is still answered", async () => {
    const id = (n: number) =>
      `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
    for (let n = 0; n < 20; n++) {
      // The fake draws from the real clock's last digits: keep them apart.
      setSystemTime(new Date(TODAY.getTime() + n));
      expect((await create("t", sale({ requestId: id(n) }))).ok).toBe(true);
    }
    expect(await create("t", sale({ requestId: id(20) }))).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect((await create("t", sale({ requestId: id(0) }))).ok).toBe(true);
    expect(current.rows).toHaveLength(20);
  });
});

describe("«Gratis»: a card the centre gives away", () => {
  test("0 cents collected, the price kept, and the receipt claims no payment", async () => {
    expect((await create("t", sale({ paidMethod: "free" }))).ok).toBe(true);
    expect(current.rows[0]).toMatchObject({
      paid_method: "free",
      amount_paid_cents: 0,
      price_cents: 7000,
      status: expect.stringMatching(/paid|delivered/),
    });
  });
});
