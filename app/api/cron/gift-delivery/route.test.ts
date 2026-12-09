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
import { NextRequest } from "next/server";
import {
  giftsDb,
  paidGift,
  type GiftDb,
  type Row,
} from "@/lib/gifts/fake-gifts-db";

/**
 * The real delivery cron with the database replaced by an in-memory
 * `gift_cards` (it runs the conditions the code sends) and the mailer
 * replaced. What it pins: who is due and when (the Canary clock), the stamp
 * written BEFORE the email leaves, two runs never sending one card twice, the
 * stamp given back only on an explicit refusal, nothing sent or stamped
 * without a mail key, the secret, and an answer that is counts only.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
};
const ENV = {
  CRON_SECRET: process.env.CRON_SECRET,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
};

type Sent = {
  to: string;
  subject: string;
  blindCopy?: boolean;
  delivery: unknown;
  receipt: unknown;
};

let current: ReturnType<typeof giftsDb>;
let sent: Sent[] = [];
let answers: ("ok" | "refused" | "unknown")[] = [];
let GET: (req: NextRequest) => Promise<Response>;
let POST: (req: NextRequest) => Promise<Response>;

// The pauses between sends are real timers: keep them out of the test.
const realSetTimeout = globalThis.setTimeout;

beforeAll(async () => {
  process.env.CRON_SECRET = "s3cret";
  process.env.RESEND_API_KEY = "re_test";
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: current.db as GiftDb }),
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmailBatch: async ([email]: [
      {
        to: string;
        subject: string;
        blindCopy?: boolean;
      },
    ]) => {
      const row =
        current.rows.find(
          (r) => r.recipient_email === email.to || r.sender_email === email.to,
        ) ?? {};
      sent.push({
        to: email.to,
        subject: email.subject,
        blindCopy: email.blindCopy,
        delivery: row.delivery_claimed_at ?? null,
        receipt: row.receipt_claimed_at ?? null,
      });
      const answer = answers.shift() ?? "ok";
      if (answer === "refused") {
        return { sent: 0, ids: [null], error: "refused", rejected: true };
      }
      if (answer === "unknown") {
        return { sent: 0, ids: [null], error: "no answer", rejected: false };
      }
      return { sent: 1, ids: ["email-1"], error: null, rejected: false };
    },
  }));
  ({ GET, POST } = await import("./route"));
  globalThis.setTimeout = ((fn: () => void) =>
    realSetTimeout(fn, 0)) as unknown as typeof setTimeout;
});

afterAll(() => {
  globalThis.setTimeout = realSetTimeout;
  setSystemTime();
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  for (const [key, value] of Object.entries(ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** 10:00 in the Canaries (UTC in winter) on the 7th of December 2026. */
const MORNING = new Date("2026-12-07T10:00:00Z");

beforeEach(() => {
  sent = [];
  answers = [];
  process.env.CRON_SECRET = "s3cret";
  process.env.RESEND_API_KEY = "re_test";
  setSystemTime(MORNING);
  current = giftsDb([]);
});

function call(method: "GET" | "POST", secret: string | null = "s3cret") {
  const req = new NextRequest(
    "https://app.example.test/api/cron/gift-delivery",
    {
      method,
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    },
  );
  return (method === "GET" ? GET : POST)(req);
}

const gift = (over: Row = {}): Row =>
  paidGift({ receipt_claimed_at: "2026-12-07T09:00:00.000Z", ...over });

const byId = (id: string) => current.rows.find((r) => r.id === id)!;

describe("GET/POST /api/cron/gift-delivery: the door", () => {
  test("needs the secret", async () => {
    current = giftsDb([gift()]);
    expect((await call("GET", null)).status).toBe(403);
    expect((await call("GET", "wrong")).status).toBe(403);
    expect((await call("POST", "wrong")).status).toBe(403);
    expect(sent).toEqual([]);
    expect(current.calls).toEqual([]);
  });

  test("is an error without a configured secret", async () => {
    delete process.env.CRON_SECRET;
    expect((await call("GET")).status).toBe(500);
  });

  test("accepts GET and POST", async () => {
    expect((await call("GET")).status).toBe(200);
    expect((await call("POST")).status).toBe(200);
  });

  test("with no mail key it stamps nothing and sends nothing", async () => {
    delete process.env.RESEND_API_KEY;
    current = giftsDb([gift({ receipt_claimed_at: null })]);
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await call("GET");
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(sent).toEqual([]);
    expect(byId("g-1").delivery_claimed_at).toBeNull();
    expect(byId("g-1").receipt_claimed_at).toBeNull();
    expect(current.calls).toEqual([]);
  });
});

describe("who is due", () => {
  test("a card to go out right after the payment, at any hour", async () => {
    setSystemTime(new Date("2026-12-07T02:00:00Z"));
    current = giftsDb([gift({ deliver_on: null })]);
    await call("GET");
    expect(sent.map((s) => s.to)).toEqual(["lucia@example.test"]);
    expect(byId("g-1").status).toBe("delivered");
  });

  test("a card set for today goes out at 08:00 in the Canaries and not before", async () => {
    setSystemTime(new Date("2026-12-07T07:59:00Z"));
    current = giftsDb([gift({ deliver_on: "2026-12-07" })]);
    await call("GET");
    expect(sent).toEqual([]);
    expect(byId("g-1").delivery_claimed_at).toBeNull();

    setSystemTime(new Date("2026-12-07T08:00:00Z"));
    await call("GET");
    expect(sent.map((s) => s.to)).toEqual(["lucia@example.test"]);
  });

  test("the clock is the Canaries': in summer 08:00 there is 07:00 UTC", async () => {
    current = giftsDb([gift({ deliver_on: "2026-07-14" })]);
    setSystemTime(new Date("2026-07-14T06:59:00Z"));
    await call("GET");
    expect(sent).toEqual([]);
    setSystemTime(new Date("2026-07-14T07:00:00Z"));
    await call("GET");
    expect(sent).toHaveLength(1);
  });

  test("a card that was due on an earlier day still goes out", async () => {
    current = giftsDb([gift({ deliver_on: "2026-12-01" })]);
    await call("GET");
    expect(sent).toHaveLength(1);
  });

  test("a card set for a later day does not", async () => {
    current = giftsDb([gift({ deliver_on: "2026-12-08" })]);
    await call("GET");
    expect(sent).toEqual([]);
    expect(byId("g-1").status).toBe("paid");
  });

  test("never a card that is pending, delivered, redeemed, cancelled or failed", async () => {
    current = giftsDb(
      ["pending", "delivered", "redeemed", "cancelled", "failed"].map(
        (status, index) =>
          gift({
            id: `g-${index}`,
            status,
            delivered_at:
              status === "delivered" ? "2026-12-06T10:00:00Z" : null,
            redeemed_at: status === "redeemed" ? "2026-12-06T10:00:00Z" : null,
            receipt_claimed_at: "2026-12-06T10:00:00Z",
          }),
      ),
    );
    await call("GET");
    expect(sent).toEqual([]);
  });

  test("never a card past its last day: not stamped, not sent, said to the team by id alone", async () => {
    current = giftsDb([
      gift({ id: "g-old", deliver_on: null, expires_at: "2026-12-06" }),
      gift({
        id: "g-old-day",
        deliver_on: "2026-12-01",
        expires_at: "2026-12-06",
      }),
      // Its last day is today: it still works, so it still goes.
      gift({ id: "g-today", deliver_on: null, expires_at: "2026-12-07" }),
    ]);
    const logs = spyOn(console, "error").mockImplementation(() => {});
    const res = await call("GET");
    const logged = JSON.stringify(logs.mock.calls);
    logs.mockRestore();
    expect(sent.map((s) => s.to)).toEqual(["lucia@example.test"]);
    expect(byId("g-today").status).toBe("delivered");
    for (const id of ["g-old", "g-old-day"]) {
      expect(byId(id).status).toBe("paid");
      expect(byId(id).delivery_claimed_at).toBeNull();
      expect(logged).toContain(`gift ${id} reached its last day`);
    }
    // The answer counts them; the log names no person and no code.
    expect(((await res.json()) as { expired: number }).expired).toBe(2);
    for (const personal of ["Ana", "Lucía", "example.test", "ESS-"]) {
      expect(logged).not.toContain(personal);
    }
  });

  test("the reads of cards to send ask for cards still valid today", async () => {
    current = giftsDb([gift()]);
    await call("GET");
    const cardReads = current.calls.filter(
      (c) =>
        c.kind === "select" &&
        c.filters.includes('eq(status,"paid")') &&
        c.filters.includes("is(delivery_claimed_at,null)"),
    );
    // Right after payment, set for a day, and the lapsed ones.
    expect(cardReads).toHaveLength(3);
    expect(
      cardReads.filter((c) =>
        c.filters.includes('gte(expires_at,"2026-12-07")'),
      ),
    ).toHaveLength(2);
    expect(
      cardReads.filter((c) =>
        c.filters.includes('lt(expires_at,"2026-12-07")'),
      ),
    ).toHaveLength(1);
  });

  test("it never looks at whether gifts are on sale", async () => {
    const source = await Bun.file(
      new URL("./route.ts", import.meta.url).pathname,
    ).text();
    expect(source).not.toContain("giftsOnSale");
    expect(source).not.toContain("GIFTS_ON_SALE");
  });
});

describe("the stamp comes first, and a card goes out once", () => {
  test("the card's stamp is written before the email leaves, and the card is then delivered", async () => {
    current = giftsDb([gift()]);
    await call("GET");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.delivery).not.toBeNull();
    expect(sent[0]!.blindCopy).toBe(false);
    expect(byId("g-1").status).toBe("delivered");
    expect(byId("g-1").delivered_at).toBeTruthy();
  });

  test("two runs send one card once", async () => {
    current = giftsDb([gift()]);
    await Promise.all([call("GET"), call("POST")]);
    await call("GET");
    expect(sent.filter((s) => s.to === "lucia@example.test")).toHaveLength(1);
  });

  test("a card the team cancels between the run's read and its stamp is not e-mailed", async () => {
    current = giftsDb([gift()], {
      beforeUpdate: (patch, rows) => {
        if ("delivery_claimed_at" in patch) rows[0]!.status = "cancelled";
      },
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await call("GET");
    quiet.mockRestore();
    expect(sent).toEqual([]);
    expect(byId("g-1").status).toBe("cancelled");
    expect(byId("g-1").delivery_claimed_at).toBeNull();
  });

  test("a card somebody else stamped is not sent by this run", async () => {
    current = giftsDb([gift({ delivery_claimed_at: "2026-12-07T09:59:00Z" })]);
    await call("GET");
    expect(sent).toEqual([]);
  });

  test("the stamp is given back ONLY when Resend explicitly refused the card", async () => {
    current = giftsDb([gift()]);
    answers = ["refused"];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await call("GET");
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(byId("g-1").delivery_claimed_at).toBeNull();
    expect(byId("g-1").status).toBe("paid");
    // The next run tries again and succeeds.
    await call("GET");
    expect(byId("g-1").status).toBe("delivered");
  });

  test("a send with no answer keeps the stamp and is never repeated by a run", async () => {
    current = giftsDb([gift()]);
    answers = ["unknown"];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await call("GET");
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(byId("g-1").delivery_claimed_at).not.toBeNull();
    expect(byId("g-1").status).toBe("paid");
    sent = [];
    await call("GET");
    await call("GET");
    expect(sent).toEqual([]);
  });
});

describe("receipts", () => {
  test("a receipt the webhook could not send is sent, once, stamped first", async () => {
    current = giftsDb([
      gift({
        status: "delivered",
        delivered_at: "2026-12-07T09:00:00Z",
        receipt_claimed_at: null,
      }),
    ]);
    await call("GET");
    expect(sent.map((s) => s.to)).toEqual(["ana@example.test"]);
    expect(sent[0]!.receipt).not.toBeNull();
    await call("GET");
    expect(sent).toHaveLength(1);
  });

  test("a refused receipt gets its stamp back and is tried next run", async () => {
    current = giftsDb([
      gift({ status: "delivered", receipt_claimed_at: null }),
    ]);
    answers = ["refused"];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await call("GET");
    quiet.mockRestore();
    expect(byId("g-1").receipt_claimed_at).toBeNull();
    await call("GET");
    expect(byId("g-1").receipt_claimed_at).not.toBeNull();
  });

  test("a card that is not paid has no receipt owed", async () => {
    current = giftsDb([
      gift({ status: "pending", code: null, receipt_claimed_at: null }),
    ]);
    await call("GET");
    expect(sent).toEqual([]);
  });
});

describe("the answer", () => {
  test("is counts and nothing else: no name, address or code", async () => {
    current = giftsDb([
      gift({ receipt_claimed_at: null }),
      gift({ id: "g-2", receipt_claimed_at: null, deliver_on: "2027-01-01" }),
    ]);
    const res = await call("GET");
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      ok: true,
      cards: { sent: 1, refused: 0, unknown: 0, skipped: 0 },
      receipts: { sent: 2, refused: 0, unknown: 0, skipped: 0 },
      expired: 0,
    });
    for (const personal of ["Ana", "Lucía", "example.test", "ESS-"]) {
      expect(text).not.toContain(personal);
    }
  });

  test("a failed read is a 500 and sends nothing", async () => {
    current = giftsDb([gift()], { failAll: { code: "42P01", message: "x" } });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await call("GET");
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(sent).toEqual([]);
  });
});
