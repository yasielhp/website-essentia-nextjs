import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  subscribeFromWindowCore,
  ADDRESS_LIMIT,
  CALLER_LIMIT,
  type WindowSubscribeDeps,
} from "./subscribe";
import type { PromoSnapshot, PromoWindowEntry } from "./public";
import { defaultPromoModal, type PromoModal } from "./schema";
import type { WelcomeCodeSend } from "./welcome-code";

/**
 * The door a capture window sends its address through, run for real with the
 * snapshot, the newsletter and the e-mail replaced. What matters, in this
 * order: the browser names NOTHING but the address (the window and the code are
 * the server's); without the ticked box nothing happens; every good address is
 * answered the same (new, already there, asked again, unsubscribed: the last
 * gets no e-mail and stays off); the e-mail goes after the answer; a stranger
 * cannot be flooded; and nothing logged carries an address or the code.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const CODE = "BIENVENIDA10";

const text = (over: Record<string, string> = {}) => ({
  eyebrow: "TU PRIMER MOMENTO DE BIENESTAR",
  title: "−10 % en tu primera experiencia",
  body: "",
  button: "ACTIVA TU 10 %",
  url: "",
  topLine: "Bienvenida a Essentia",
  fineprint: "",
  ...over,
});

const capture = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida · captación",
  enabled: true,
  couponCode: CODE,
  content: { kind: "capture", es: text(), en: text({ title: "−10 %" }) },
  ...over,
});

const entry = (setting: PromoModal, found = true): PromoWindowEntry => ({
  id: "11111111-1111-4111-8111-111111111111",
  setting,
  coupon: found
    ? {
        kind: "found",
        facts: {
          code: CODE,
          active: true,
          starts_at: null,
          ends_at: null,
          discount_type: "percent",
          discount_value: 10,
          max_redemptions: null,
          liveUses: 0,
        },
      }
    : { kind: "missing" },
});

const snapshot = (setting: PromoModal = capture()): PromoSnapshot => ({
  windows: [entry(setting)],
});

let n = 0;
/** An address and an IP of this test's own: the brakes live in the module's memory. */
const fresh = () => {
  n += 1;
  return { email: `visitor${n}@example.test`, ip: `198.51.100.${n}` };
};

type World = {
  deps: WindowSubscribeDeps;
  subscribed: string[];
  sent: WelcomeCodeSend[];
  delivered: (() => Promise<void>)[];
  skipped: Set<string>;
};

function world(
  over: Partial<WindowSubscribeDeps> = {},
  ip: string | null = fresh().ip,
): World {
  const w: World = {
    deps: {} as WindowSubscribeDeps,
    subscribed: [],
    sent: [],
    delivered: [],
    skipped: new Set(),
  };
  w.deps = {
    visitor: { claims: null, ip },
    load: async () => snapshot(),
    now: () => NOW,
    subscribe: async (email) => {
      w.subscribed.push(email);
      return w.skipped.has(email) ? { ok: true, skipped: true } : { ok: true };
    },
    readToken: async () => "11111111-2222-4333-8444-555555555555",
    send: async (send) => {
      w.sent.push(send);
      return true;
    },
    // Runs the work now, but records that it was handed over after the answer.
    deliver: async (work) => {
      w.delivered.push(work);
      await work();
    },
    ...over,
  };
  return w;
}

const good = (email: string, over: Record<string, unknown> = {}) => ({
  email,
  consent: true,
  locale: "es",
  ...over,
});

let errors: ReturnType<typeof spyOn>;
let logged: string[];
beforeEach(() => {
  logged = [];
  errors = spyOn(console, "error").mockImplementation((...args) => {
    logged.push(args.map(String).join(" "));
  });
});
afterEach(() => errors.mockRestore());

describe("what the browser may send", () => {
  test("an address, the ticked box and the language: nothing else, nothing less", async () => {
    const { email } = fresh();
    for (const body of [
      null,
      "x",
      {},
      { email },
      { email, locale: "es" },
      { email, consent: true },
      { ...good(email), code: "ELMIO20" },
      { ...good(email), windowId: "11111111-1111-4111-8111-111111111111" },
      { ...good(email), couponCode: CODE },
      { ...good(email), amount: 1 },
      good(email, { consent: false }),
      good(email, { consent: "true" }),
      good(email, { consent: 1 }),
      good(email, { locale: "fr" }),
      good("not an address"),
      good(""),
      good(`${"a".repeat(200)}@example.test`),
    ]) {
      const w = world();
      expect(await subscribeFromWindowCore(body, w.deps)).toEqual({
        ok: false,
        error: "invalid",
      });
      expect(w.subscribed).toEqual([]);
      expect(w.sent).toEqual([]);
    }
  });

  test("without the box ticked nothing is subscribed and nothing is sent", async () => {
    const w = world();
    const { email } = fresh();
    expect(
      await subscribeFromWindowCore(good(email, { consent: false }), w.deps),
    ).toEqual({ ok: false, error: "invalid" });
    expect(w.subscribed).toEqual([]);
    expect(w.sent).toEqual([]);
  });
});

describe("which window it is for: the server's choice", () => {
  test("a capture window that is open: the address is subscribed and the code of ITS coupon is sent, in the language she is on", async () => {
    const w = world();
    const { email } = fresh();
    expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
      ok: true,
    });
    expect(w.subscribed).toEqual([email]);
    expect(w.sent).toEqual([
      {
        to: email,
        locale: "es",
        code: CODE,
        discount: { type: "percent", value: 10 },
        unsubscribeToken: "11111111-2222-4333-8444-555555555555",
      },
    ]);
    const english = world();
    const other = fresh();
    await subscribeFromWindowCore(
      good(other.email, { locale: "en" }),
      english.deps,
    );
    expect(english.sent[0]!.locale).toBe("en");
  });

  test("no window open now: nothing is written and nothing is sent", async () => {
    for (const load of [
      async () => ({ windows: [] }),
      async () => snapshot(capture({ enabled: false })),
      async () => snapshot(capture({ endsAt: "2026-12-01T00:00:00.000Z" })),
    ]) {
      const w = world({ load });
      const { email } = fresh();
      expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
        ok: false,
        error: "unavailable",
      });
      expect(w.subscribed).toEqual([]);
      expect(w.sent).toEqual([]);
    }
  });

  test("a window that is open but is a button window, or has no coupon, or whose coupon does not work: no address is taken for it", async () => {
    const button = capture({
      content: { es: text(), en: text() },
    });
    const noCoupon = capture({ couponCode: null });
    for (const load of [
      async () => snapshot(button),
      async () => snapshot(noCoupon),
      async () => ({ windows: [entry(capture(), false)] }),
    ]) {
      const w = world({ load });
      const { email } = fresh();
      expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
        ok: false,
        error: "unavailable",
      });
      expect(w.subscribed).toEqual([]);
      expect(w.sent).toEqual([]);
    }
  });

  test("a snapshot that cannot be read is a failure, not a guess", async () => {
    const w = world({
      load: async () => {
        throw new Error("down");
      },
    });
    const { email } = fresh();
    expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
      ok: false,
      error: "failed",
    });
    expect(w.subscribed).toEqual([]);
  });
});

describe("the window and the route are read from ONE place", () => {
  test("the door and the route both read the kept snapshot, and neither reads the windows' table itself", () => {
    const read = (path: string) =>
      readFileSync(join(import.meta.dir, "..", "..", "..", path), "utf8");
    expect(read("app/lib/promo/subscribe.ts")).toContain("./kept-snapshot");
    expect(read("app/api/promo-modal/route.ts")).toContain(
      "@/lib/promo/kept-snapshot",
    );
    for (const path of [
      "app/lib/promo/subscribe.ts",
      "app/lib/promo/welcome-code.ts",
      "app/actions/promo-subscribe.ts",
    ]) {
      expect(read(path)).not.toMatch(/promo_windows|from\(\s*["'`]coupons/);
    }
  });
});

describe("the same answer for every good address", () => {
  test("new, already on the list and unsubscribed all hear { ok: true }; only the first two get the e-mail", async () => {
    const w = world();
    const a = fresh().email;
    const b = fresh().email;
    const unsubscribed = fresh().email;
    w.skipped.add(unsubscribed);
    const replies = [
      await subscribeFromWindowCore(good(a), w.deps),
      await subscribeFromWindowCore(good(b), w.deps),
      await subscribeFromWindowCore(good(unsubscribed), w.deps),
    ];
    expect(replies).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(w.subscribed).toEqual([a, b, unsubscribed]);
    // The one who unsubscribed stays off, and nothing is e-mailed to it.
    expect(w.sent.map((s) => s.to)).toEqual([a, b]);
  });

  test("the answer carries nothing: not the code, not the address, not whether anything was sent", async () => {
    const w = world();
    const { email } = fresh();
    const reply = await subscribeFromWindowCore(good(email), w.deps);
    expect(JSON.stringify(reply)).toBe('{"ok":true}');
  });

  test("the WhatsApp marketing consent is never in this door", () => {
    const source = readFileSync(join(import.meta.dir, "subscribe.ts"), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/whatsapp|marketing/i);
  });
});

describe("the e-mail", () => {
  test("is handed over to go after the answer, not awaited by it", async () => {
    let delivered = false;
    const w = world({
      deliver: async () => {
        delivered = true;
        // The work is NOT run here: the answer must not depend on it.
      },
    });
    const { email } = fresh();
    expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
      ok: true,
    });
    expect(delivered).toBe(true);
    expect(w.sent).toEqual([]);
  });

  test("never goes without the way to unsubscribe: no token, no e-mail, and the visitor is told to try again", async () => {
    const w = world({ readToken: async () => null });
    const { email } = fresh();
    expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
      ok: false,
      error: "failed",
    });
    expect(w.sent).toEqual([]);
  });

  test("a newsletter that refuses the address sends nothing", async () => {
    const w = world({ subscribe: async () => ({ ok: false, error: "db" }) });
    const { email } = fresh();
    expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
      ok: false,
      error: "failed",
    });
    expect(w.sent).toEqual([]);
  });
});

describe("the brakes", () => {
  test(`a caller has ${CALLER_LIMIT} tries in ten minutes, then rate_limited, and nothing is written for the sixth`, async () => {
    const ip = fresh().ip;
    const w = world({}, ip);
    for (let i = 0; i < CALLER_LIMIT; i += 1) {
      expect(
        await subscribeFromWindowCore(good(fresh().email), w.deps),
      ).toEqual({ ok: true });
    }
    const before = w.subscribed.length;
    expect(await subscribeFromWindowCore(good(fresh().email), w.deps)).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(w.subscribed).toHaveLength(before);
  });

  test("a caller that cannot be told (no address: development) is not limited", async () => {
    const w = world({}, null);
    for (let i = 0; i < CALLER_LIMIT + 2; i += 1) {
      expect(
        await subscribeFromWindowCore(good(fresh().email), w.deps),
      ).toEqual({ ok: true });
    }
  });

  test(`one address gets ${ADDRESS_LIMIT} e-mails a day: the next asks hear the same { ok: true } and no more is sent (a stranger cannot be flooded)`, async () => {
    const { email } = fresh();
    for (let i = 0; i < ADDRESS_LIMIT + 2; i += 1) {
      // A different caller each time: the address is the only thing in common.
      const w = world({}, fresh().ip);
      expect(await subscribeFromWindowCore(good(email), w.deps)).toEqual({
        ok: true,
      });
      expect(w.sent).toHaveLength(i < ADDRESS_LIMIT ? 1 : 0);
    }
  });

  test("the address is counted in lower case", async () => {
    const { email } = fresh();
    let sends = 0;
    for (const variant of [email, email.toUpperCase(), ` ${email} `]) {
      const w = world({}, fresh().ip);
      await subscribeFromWindowCore(good(variant), w.deps);
      sends += w.sent.length;
    }
    expect(sends).toBe(3);
    const w = world({}, fresh().ip);
    await subscribeFromWindowCore(good(email.toUpperCase()), w.deps);
    expect(w.sent).toEqual([]);
  });
});

describe("logs", () => {
  test("nothing logged carries an address or the code, whatever fails", async () => {
    const { email } = fresh();
    await subscribeFromWindowCore(
      good(email),
      world({ readToken: async () => null }).deps,
    );
    await subscribeFromWindowCore(
      good(fresh().email),
      world({ subscribe: async () => ({ ok: false }) }).deps,
    );
    await subscribeFromWindowCore(
      good(fresh().email),
      world({
        load: async () => {
          throw new Error(`boom ${CODE}`);
        },
      }).deps,
    );
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain("@example.test");
      expect(line).not.toContain(CODE);
    }
  });
});
