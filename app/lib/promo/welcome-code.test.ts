import {
  afterAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

/**
 * The sender of the code e-mail, with Resend's door replaced: what goes to it
 * (the address, never a blind copy, the unsubscribe headers, a link on the
 * app's own origin), and that a refusal is a fixed line in the log and not the
 * address.
 */

const sent: Record<string, unknown>[] = [];
let answer: { error: { message: string } | null; id?: string | null } = {
  error: null,
  id: "m1",
};
let throws = false;

const real = { send: { ...(await import("@/emails/send")) } };
mock.module("@/emails/send", () => ({
  ...real.send,
  sendEmail: async (message: Record<string, unknown>) => {
    if (throws) throw new Error("resend down: nobody@example.test");
    sent.push(message);
    return answer;
  },
}));
afterAll(() => {
  mock.module("@/emails/send", () => real.send);
});

const { discountText, sendWelcomeCode, unsubscribeUrlFor } =
  await import("./welcome-code");

const TOKEN = "11111111-2222-4333-8444-555555555555";
const order = {
  to: "visitor@example.test",
  locale: "es" as const,
  code: "BIENVENIDA10",
  discount: { type: "percent" as const, value: 10 },
  unsubscribeToken: TOKEN,
};

beforeEach(() => {
  sent.length = 0;
  answer = { error: null, id: "m1" };
  throws = false;
});

describe("what is sent", () => {
  test("to the address, never blind-copied to the office, tagged, with the unsubscribe headers every campaign carries", async () => {
    expect(await sendWelcomeCode(order)).toBe(true);
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe(order.to);
    // `sendEmail` copies the office by default: a captured address must not go there.
    expect(message.blindCopy).toBe(false);
    expect(message.tags).toEqual({ kind: "welcome_code" });
    const url = unsubscribeUrlFor(TOKEN, "es", "https://app.example.test");
    expect(url).toBe(
      `https://app.example.test/es/newsletter/unsubscribe?token=${TOKEN}`,
    );
    const headers = message.headers as Record<string, string>;
    // The header is the ONE-CLICK address a mail provider POSTs to (RFC
    // 8058); the body's link (below) stays the page.
    expect(headers["List-Unsubscribe"]).toMatch(
      new RegExp(`^<.*/api/newsletter/one-click\\?token=${TOKEN}&lang=es>$`),
    );
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  test("the e-mail holds the code, a booking link with it applied and the unsubscribe link, in her language", async () => {
    await sendWelcomeCode(order);
    const html = String(sent[0]!.html);
    expect(html).toContain("BIENVENIDA10");
    expect(html).toMatch(/\/es\/reserva\?cupon=BIENVENIDA10/);
    expect(html).toContain(`/es/newsletter/unsubscribe?token=${TOKEN}`);
    expect(sent[0]!.subject).toBe("Tu bienvenida a Essentia");

    sent.length = 0;
    await sendWelcomeCode({ ...order, locale: "en" });
    const english = String(sent[0]!.html);
    expect(english).toMatch(/\/booking\?cupon=BIENVENIDA10/);
    expect(english).toContain(`/newsletter/unsubscribe?token=${TOKEN}`);
    expect(english).not.toContain("/es/newsletter");
    expect(sent[0]!.subject).toBe("Welcome to Essentia");
  });
});

describe("the discount, said without the word «descuento»", () => {
  test("a percent is its figure; a fixed amount is euros in her language", () => {
    expect(discountText({ type: "percent", value: 10 }, "es")).toBe("10 %");
    expect(
      discountText({ type: "fixed", value: 700 }, "es").replace(/\s/g, " "),
    ).toBe("7 €");
    expect(discountText({ type: "fixed", value: 750 }, "en")).toBe("€7.50");
  });
});

describe("when Resend does not take it", () => {
  test("a refusal or a throw is false and a fixed line: the address is never in the log", async () => {
    const lines: string[] = [];
    const quiet = spyOn(console, "error").mockImplementation((...a) => {
      lines.push(a.map(String).join(" "));
    });
    answer = { error: { message: "Invalid `to` field: visitor@example.test" } };
    expect(await sendWelcomeCode(order)).toBe(false);
    throws = true;
    expect(await sendWelcomeCode(order)).toBe(false);
    quiet.mockRestore();
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).not.toContain("example.test");
      expect(line).not.toContain("BIENVENIDA10");
    }
  });
});
