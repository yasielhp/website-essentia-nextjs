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
  giftsDb,
  paidGift,
  type GiftDb,
  type Row,
} from "@/lib/gifts/fake-gifts-db";

/**
 * The real `handleGiftPaid` and the real delivery, with the database replaced
 * by an in-memory `gift_cards` that RUNS the conditions the code sends, and
 * the mailer replaced. What it pins: the payment is recorded first and in one
 * write (status, amount, time, code and expiry together); a repeated
 * notification changes nothing and sends nothing; a differing amount is
 * recorded and flagged; a refusal from Resend gives the stamp back and an
 * unknown fate keeps it; nothing throws; and no name or address of the two
 * people reaches a log.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
};

type Sent = {
  to: string;
  subject: string;
  html: string;
  blindCopy?: boolean;
  /** The row's stamps at the instant the email left. */
  stamps: { receipt: unknown; delivery: unknown };
};

let current: ReturnType<typeof giftsDb>;
let sent: Sent[] = [];
/** What the next sends answer; empty means success. */
let answers: ("ok" | "refused" | "unknown" | "throw")[] = [];
const ENV_KEY = process.env.RESEND_API_KEY;
let handleGiftPaid: (order: string, cents: number, now?: Date) => Promise<void>;

const ORDER = "12345678G001";
const NOON = new Date("2026-12-07T12:00:00Z");

function boot(rows: Row[], hooks = {}) {
  current = giftsDb(rows, hooks);
}

const pending = (over: Row = {}): Row =>
  paidGift({
    status: "pending",
    code: null,
    paid_at: null,
    expires_at: null,
    amount_paid_cents: null,
    ...over,
  });

beforeAll(async () => {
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
        html: string;
        blindCopy?: boolean;
      },
    ]) => {
      const row = current.rows[0] ?? {};
      sent.push({
        to: email.to,
        subject: email.subject,
        html: email.html,
        blindCopy: email.blindCopy,
        stamps: {
          receipt: row.receipt_claimed_at ?? null,
          delivery: row.delivery_claimed_at ?? null,
        },
      });
      const answer = answers.shift() ?? "ok";
      if (answer === "throw") throw new Error("boom");
      if (answer === "refused") {
        return { sent: 0, ids: [null], error: "refused", rejected: true };
      }
      if (answer === "unknown") {
        return { sent: 0, ids: [null], error: "no answer", rejected: false };
      }
      return { sent: 1, ids: ["email-1"], error: null, rejected: false };
    },
  }));
  ({ handleGiftPaid } = await import("./gift-payments.service"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  if (ENV_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = ENV_KEY;
});

beforeEach(() => {
  sent = [];
  answers = [];
  process.env.RESEND_API_KEY = "re_test";
  boot([pending()]);
});

const card = () => current.rows[0]!;

describe("handleGiftPaid: recording the payment", () => {
  test("records the whole payment in ONE write, with its code and expiry", async () => {
    await handleGiftPaid(ORDER, 7000, NOON);
    const writes = current.calls.filter(
      (c) => c.kind === "update" && c.patch?.status === "paid",
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]!.patch).toMatchObject({
      status: "paid",
      amount_paid_cents: 7000,
      payment_flag: null,
      paid_at: NOON.toISOString(),
      expires_at: "2027-12-07",
    });
    expect(writes[0]!.patch!.code).toMatch(/^ESS-[A-HJKMNP-Z2-9]{8}$/);
    // Conditioned on the order still waiting for its payment.
    expect(writes[0]!.filters).toContain('in(status,["pending","failed"])');
  });

  test("the expiry is twelve months of the Canary calendar", async () => {
    await handleGiftPaid(ORDER, 7000, new Date("2027-02-28T10:00:00Z"));
    expect(card().expires_at).toBe("2028-02-28");
  });

  test("a repeat of the notification changes nothing and sends nothing again", async () => {
    await handleGiftPaid(ORDER, 7000, NOON);
    const first = { ...card() };
    const emails = sent.length;
    const writes = current.calls.filter((c) => c.kind === "update").length;
    await handleGiftPaid(ORDER, 7000, NOON);
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(card()).toEqual(first);
    expect(sent).toHaveLength(emails);
    expect(current.calls.filter((c) => c.kind === "update")).toHaveLength(
      writes,
    );
  });

  test("a failed order that is then paid is still recorded: the money was taken", async () => {
    boot([pending({ status: "failed" })]);
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(card().status).toBe("delivered");
    expect(card().code).toBeTruthy();
  });

  test("a card already paid, delivered or redeemed is left alone", async () => {
    for (const status of ["paid", "delivered", "redeemed"]) {
      boot([paidGift({ status, code: "ESS-KEEPKEEP" })]);
      const quiet = spyOn(console, "error").mockImplementation(() => {});
      await handleGiftPaid(ORDER, 7000, NOON);
      // A repeat is routine: it says nothing.
      expect(quiet).not.toHaveBeenCalled();
      quiet.mockRestore();
      expect(card().code).toBe("ESS-KEEPKEEP");
      expect(sent).toEqual([]);
    }
  });

  test("money for a CANCELLED card is not recorded and is said, by id and order, for the office", async () => {
    boot([paidGift({ status: "cancelled", code: "ESS-KEEPKEEP" })]);
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 7000, NOON);
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(logged).toContain("NOT recorded");
    expect(logged).toContain("g-1");
    expect(logged).toContain(ORDER);
    expect(logged).not.toContain("example.test");
    expect(card().status).toBe("cancelled");
    expect(sent).toEqual([]);
  });

  test("a clash of codes is retried with another code", async () => {
    let clashes = 1;
    boot([pending()], {
      updateError: (patch: Row) =>
        patch.status === "paid" && clashes-- > 0
          ? { code: "23505", message: "duplicate key value" }
          : null,
    });
    await handleGiftPaid(ORDER, 7000, NOON);
    const tries = current.calls.filter(
      (c) => c.kind === "update" && c.patch?.status === "paid",
    );
    expect(tries).toHaveLength(2);
    expect(tries[0]!.patch!.code).not.toBe(tries[1]!.patch!.code);
    expect(card().status).toBe("delivered");
  });

  test("a read that FAILS is not an unknown order: it says the payment was not recorded", async () => {
    boot([pending()], { failAll: { code: "57P01", message: "Ana" } });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 7000, NOON);
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(logged).toContain("PAYMENT NOT RECORDED");
    expect(logged).toContain(ORDER);
    expect(logged).not.toContain("Ana");
    expect(sent).toEqual([]);
  });

  test("an unknown order is traced by its number and writes nothing", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid("00000000G000", 7000, NOON);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("handleGiftPaid: the amount", () => {
  test("an amount that differs is recorded as paid and FLAGGED, and the log names the card, not the people", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 6500, NOON);
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(card().status).toBe("delivered");
    expect(card().amount_paid_cents).toBe(6500);
    expect(card().payment_flag).toBe("amount_mismatch");
    expect(logged).toContain("amount differs");
    expect(logged).toContain("g-1");
  });

  test("an amount that cannot be read is flagged and recorded as unknown", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, Number.NaN, NOON);
    quiet.mockRestore();
    expect(card().status).toBe("delivered");
    expect(card().amount_paid_cents).toBeNull();
    expect(card().payment_flag).toBe("amount_unreadable");
  });

  test("the right amount is not flagged", async () => {
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(card().payment_flag).toBeNull();
  });
});

describe("handleGiftPaid: what it sends", () => {
  test("the receipt to the sender and the card to the recipient, stamps first, no copy of the card to the office", async () => {
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(sent.map((s) => s.to)).toEqual([
      "ana@example.test",
      "lucia@example.test",
    ]);
    const [receipt, cardMail] = sent as [Sent, Sent];
    expect(receipt.subject).toBe("Tu tarjeta regalo Essentia");
    expect(cardMail.subject).toBe("Una tarjeta regalo de Ana Remitente");
    expect(cardMail.blindCopy).toBe(false);
    expect(receipt.blindCopy).toBeUndefined();
    // Each stamp was already written when its email left.
    expect(receipt.stamps.receipt).not.toBeNull();
    expect(cardMail.stamps.delivery).not.toBeNull();
    // The card is the recipient's, with her code; the receipt does not carry it.
    expect(cardMail.html).toContain(String(card().code));
    expect(receipt.html).not.toContain(String(card().code));
    // And the card says no price.
    expect(cardMail.html).not.toMatch(/€|EUR|70,00|70\.00/);
    expect(card().status).toBe("delivered");
    expect(card().delivered_at).toBeTruthy();
  });

  test("in English when the purchase was", async () => {
    boot([pending({ locale: "en" })]);
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(sent[0]!.subject).toBe("Your Essentia gift card");
    expect(sent[1]!.subject).toBe("A gift card from Ana Remitente");
  });

  test("a gift set for a later day gets its receipt now and its card on its day", async () => {
    boot([pending({ deliver_on: "2026-12-25" })]);
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(sent.map((s) => s.to)).toEqual(["ana@example.test"]);
    expect(card().status).toBe("paid");
    expect(card().delivery_claimed_at).toBeNull();
  });

  test("a gift set for today waits for the delivery hour (08:00 in the Canaries)", async () => {
    boot([pending({ deliver_on: "2026-12-07" })]);
    await handleGiftPaid(ORDER, 7000, new Date("2026-12-07T06:59:00Z"));
    expect(sent.map((s) => s.to)).toEqual(["ana@example.test"]);
    expect(card().status).toBe("paid");

    boot([pending({ deliver_on: "2026-12-07" })]);
    sent = [];
    await handleGiftPaid(ORDER, 7000, new Date("2026-12-07T08:00:00Z"));
    expect(sent.map((s) => s.to)).toEqual([
      "ana@example.test",
      "lucia@example.test",
    ]);
  });

  test("a gift to be sent right after the payment goes out at night too", async () => {
    await handleGiftPaid(ORDER, 7000, new Date("2026-12-07T02:00:00Z"));
    expect(sent).toHaveLength(2);
  });

  test("a message with markup is printed as text", async () => {
    boot([
      pending({ message: "<script>alert(1)</script>", sender_name: "A&B" }),
    ]);
    await handleGiftPaid(ORDER, 7000, NOON);
    const html = sent[1]!.html;
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A&amp;B");
  });
});

describe("handleGiftPaid: when the mail does not go", () => {
  test("Resend refusing the card gives its stamp back: the cron tries again; the payment stays recorded", async () => {
    answers = ["ok", "refused"];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 7000, NOON);
    quiet.mockRestore();
    expect(card().status).toBe("paid");
    expect(card().code).toBeTruthy();
    expect(card().delivery_claimed_at).toBeNull();
    expect(card().delivered_at).toBeNull();
    expect(card().receipt_claimed_at).not.toBeNull();
  });

  test("a send with no answer keeps the stamp: never sent twice", async () => {
    answers = ["unknown", "unknown"];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 7000, NOON);
    quiet.mockRestore();
    expect(card().receipt_claimed_at).not.toBeNull();
    expect(card().delivery_claimed_at).not.toBeNull();
    expect(card().delivered_at).toBeNull();
    expect(card().status).toBe("paid");
  });

  test("a mailer that throws keeps the stamps and the payment, and nothing throws", async () => {
    answers = ["throw", "throw"];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 7000, NOON);
    quiet.mockRestore();
    expect(card().status).toBe("paid");
    expect(card().code).toBeTruthy();
    expect(card().delivery_claimed_at).not.toBeNull();
  });

  test("with no mail key nothing is stamped and nothing is sent: the cron has it", async () => {
    delete process.env.RESEND_API_KEY;
    await handleGiftPaid(ORDER, 7000, NOON);
    expect(sent).toEqual([]);
    expect(card().status).toBe("paid");
    expect(card().receipt_claimed_at).toBeNull();
    expect(card().delivery_claimed_at).toBeNull();
  });
});

describe("handleGiftPaid: never throws, never leaks", () => {
  test("a database that is down is logged by order number and does not throw", async () => {
    boot([pending()], { throwAll: true });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await expect(handleGiftPaid(ORDER, 7000, NOON)).resolves.toBeUndefined();
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(logged).toContain(ORDER);
  });

  test("a write the database refuses says the payment was NOT recorded, and sends nothing", async () => {
    boot([pending()], {
      updateError: () => ({ code: "42P01", message: "boom" }),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleGiftPaid(ORDER, 7000, NOON);
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(logged).toContain("PAYMENT NOT RECORDED");
    expect(sent).toEqual([]);
    expect(card().status).toBe("pending");
  });

  test("no log line of any path carries a name, an address or the dedication", async () => {
    const spies = (["error", "warn", "log"] as const).map((level) =>
      spyOn(console, level).mockImplementation(() => {}),
    );
    // Every unhappy path in a row.
    await handleGiftPaid("nope", 1, NOON);
    boot([pending()], { throwAll: true });
    await handleGiftPaid(ORDER, 7000, NOON);
    boot([pending()], { updateError: () => ({ code: "x", message: "Ana" }) });
    await handleGiftPaid(ORDER, 7000, NOON);
    boot([pending()]);
    answers = ["unknown", "refused"];
    await handleGiftPaid(ORDER, 6000, NOON);
    boot([pending()]);
    answers = ["throw", "throw"];
    await handleGiftPaid(ORDER, Number.NaN, NOON);
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const spy of spies) spy.mockRestore();
    expect(logged.length).toBeGreaterThan(10);
    for (const personal of [
      "Ana",
      "Remitente",
      "Lucía",
      "Destinataria",
      "example.test",
      "cariño",
      "Espira",
    ]) {
      expect(logged).not.toContain(personal);
    }
  });
});
