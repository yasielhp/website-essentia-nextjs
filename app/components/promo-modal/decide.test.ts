import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { routing } from "../../../i18n/routing";
import type { PromoReply } from "@/lib/promo/response";
import { formatPrice } from "@/utils/format";
import {
  CONSENT_GRACE_MS,
  consentAnswered,
  consentGateOf,
  dismissedVersions,
  discountLine,
  euroAmount,
  EXCLUDED_ROUTES,
  isPromoPath,
  isTextEntry,
  msSinceConsent,
  normalisePath,
  PROMO_REMEMBERED_MAX,
  PROMO_STATE_KEY,
  promoArmed,
  promoLocale,
  promoPillShows,
  promoVerdict,
  readStoredPromo,
  remainingDelayMs,
  storedStateOf,
  TYPING_RECHECK_MS,
  writeStoredPromo,
  type PromoGate,
  type PromoStorage,
} from "./decide";

/**
 * Every rule of when the promotional window may show, as the pure functions
 * the component asks. Nothing here needs a browser: the page's path, the
 * cookie notice, the clock, the tab and the storage are all handed in.
 */

const REPLY: PromoReply = {
  show: true,
  version: "9cf0b4a2d78a419c",
  delayMs: 5000,
  kind: "button",
  code: "BIENVENIDA10",
  discount: { type: "percent", value: 10 },
  href: null,
  text: {
    topLine: "",
    eyebrow: "Bienvenida",
    title: "10 % en tu primera sesión",
    body: "Reserva online.",
    button: "Reservar",
    fineprint: "",
  },
};

/** A gate in which the window shows; each test spoils one thing. */
const gate = (over: Partial<PromoGate> = {}): PromoGate => ({
  pathname: "/",
  reply: REPLY,
  consentAnswered: true,
  msSinceConsent: null,
  dismissed: [],
  sinceLoadMs: 6000,
  tabVisible: true,
  typing: false,
  shownThisPageView: false,
  ...over,
});

describe("the pages where it never shows", () => {
  test.each([
    "/booking",
    "/es/reserva",
    "/booking/confirmation",
    "/es/booking/confirmation",
    "/booking/requested",
    "/booking/cancel",
    "/es/reserva/cancelar",
    "/bonus/confirmation",
    "/es/bonus/confirmation",
    "/wellness/manual-therapies/lymphatic-drainage/bonus/checkout/plan-1",
    "/es/bienestar/terapias-manuales/drenaje/bonus/checkout/plan-1",
    "/consent/abc123",
    "/es/consentimiento/abc123",
    "/newsletter/unsubscribe",
    "/experiences/running-club/register",
    "/es/experiencias/running-club/inscripcion",
    "/contact",
    "/es/contacto",
    "/es/experiencias/programas-educativos/inscripcion",
    "/sign-in",
    "/es/sign-up",
    "/forgot-password",
    "/reset-password",
    "/unlock-account",
    "/account",
    "/account/bookings",
    "/es/account/bookings",
    "/dashboard",
    "/dashboard/settings/welcome-window",
    "/oauth/authorize",
    "/api/promo-modal",
  ])("%s is excluded", (path) => {
    expect(isPromoPath(path)).toBe(false);
  });

  test.each([
    "/",
    "/es",
    "/about",
    "/es/nosotros",
    "/wellness",
    "/es/bienestar/terapias-manuales",
    "/wellness/manual-therapies/lymphatic-drainage",
    "/medicine/intravenous-therapy/nad",
    "/blog",
    "/blog/some-post",
    "/shop",
    "/reviews",
    "/experiences",
    "/experiences/running-club",
  ])("%s may show it", (path) => {
    expect(isPromoPath(path)).toBe(true);
  });

  test("matches on whole segments: a page that merely starts like a booking page is not one", () => {
    expect(isPromoPath("/bookings-of-the-year")).toBe(true);
    expect(isPromoPath("/es/reservas")).toBe(true);
    expect(isPromoPath("/accounting")).toBe(true);
    expect(isPromoPath("/blog/booking")).toBe(true);
    expect(isPromoPath("/booking")).toBe(false);
  });

  test("a trailing slash, a double slash, other case, an encoded letter and a query change nothing", () => {
    for (const path of [
      "/booking/",
      "//booking",
      "/Booking",
      "/es/Reserva/",
      "/%62ooking",
      "/booking?step=3",
      "/booking#top",
      "/es//reserva",
    ]) {
      expect(isPromoPath(path)).toBe(false);
    }
  });

  test("a path that cannot be read is not a page it may show on", () => {
    for (const path of [null, undefined, "", "/%E0%A4%A"]) {
      expect(isPromoPath(path)).toBe(false);
    }
    expect(normalisePath("/es")).toBe("/");
    expect(normalisePath("/en/booking")).toBe("/booking");
  });

  test("the legal pages are never covered: the consent box of a window that asks for an address sends her to read the policy", () => {
    for (const path of ["/privacy", "/terms", "/cookies", "/es/privacy"]) {
      expect(isPromoPath(path)).toBe(false);
    }
    expect(isPromoPath("/wellness")).toBe(true);
  });

  test("every excluded route of the list exists in the routing table, in both languages", () => {
    for (const key of EXCLUDED_ROUTES) {
      expect(Object.keys(routing.pathnames)).toContain(key);
    }
  });

  test("every page of the site that is a flow, as it is on disk, is excluded in each of its spellings", () => {
    const root = join(
      import.meta.dir,
      "..",
      "..",
      "(site)",
      "[locale]",
      "(page)",
    );
    const pages: string[] = [];
    const walk = (dir: string, parts: string[]) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const group = /^\(.*\)$/.test(entry.name);
          walk(join(dir, entry.name), group ? parts : [...parts, entry.name]);
        } else if (entry.name === "page.tsx") {
          pages.push(`/${parts.join("/")}`);
        }
      }
    };
    walk(root, []);
    expect(pages.length).toBeGreaterThan(30);

    const flow =
      /^\/(booking|bonus|consent|newsletter|sign-in|sign-up|forgot-password|reset-password|unlock-account|contact|gifts|privacy|terms|cookies)(\/|$)|\/bonus\/|\/register$/;
    const flows = pages.filter((page) => flow.test(page));
    // The ones the brief names are among them.
    for (const page of [
      "/booking",
      "/booking/cancel",
      "/booking/confirmation",
      "/booking/requested",
      "/bonus/confirmation",
      "/consent/[token]",
    ]) {
      expect(flows).toContain(page);
    }
    const spell = (path: string) => path.replace(/\[[^\]]+\]/g, "x");
    for (const page of flows) {
      const entry = (routing.pathnames as Record<string, unknown>)[page];
      const spellings =
        typeof entry === "string"
          ? [entry]
          : entry && typeof entry === "object"
            ? Object.values(entry as Record<string, string>)
            : [page];
      for (const spelling of spellings) {
        expect({ page, spelling, shows: isPromoPath(spell(spelling)) }).toEqual(
          {
            page,
            spelling,
            shows: false,
          },
        );
        expect(isPromoPath(`/es${spell(spelling)}`)).toBe(false);
      }
    }
    // And no page that is not a flow got excluded by accident.
    for (const page of pages.filter((p) => !flow.test(p))) {
      expect({ page, shows: isPromoPath(spell(page)) }).toEqual({
        page,
        shows: true,
      });
    }
  });
});

describe("the cookie notice", () => {
  test("answered means she chose and no layer of the notice is open", () => {
    expect(consentAnswered({ hasConsented: true, activeUI: "none" })).toBe(
      true,
    );
    expect(consentAnswered({ hasConsented: false, activeUI: "banner" })).toBe(
      false,
    );
    expect(consentAnswered({ hasConsented: false, activeUI: "none" })).toBe(
      false,
    );
    // Chosen before, and she opened the settings: the window waits.
    expect(consentAnswered({ hasConsented: true, activeUI: "dialog" })).toBe(
      false,
    );
    expect(consentAnswered({ hasConsented: true, activeUI: "banner" })).toBe(
      false,
    );
  });
});

describe("what is remembered", () => {
  const memory = (initial: string | null = null) => {
    let value = initial;
    const storage: PromoStorage & { value: () => string | null } = {
      getItem: (key) => (key === PROMO_STATE_KEY ? value : null),
      setItem: (key, next) => {
        if (key === PROMO_STATE_KEY) value = next;
      },
      value: () => value,
    };
    return storage;
  };
  const throwing: PromoStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };

  test("a closed or applied version is written and read back as it was", () => {
    const storage = memory();
    expect(PROMO_STATE_KEY).toBe("essentia_promo:v1");
    expect(writeStoredPromo("abc", "closed", storage)).toBe(true);
    expect(JSON.parse(storage.value()!)).toEqual({
      closed: ["abc"],
      applied: [],
      hidden: [],
    });
    expect(readStoredPromo(storage)).toEqual({
      closed: ["abc"],
      applied: [],
      hidden: [],
    });
    writeStoredPromo("def", "applied", storage);
    expect(readStoredPromo(storage)).toEqual({
      closed: ["abc"],
      applied: ["def"],
      hidden: [],
    });
    expect(dismissedVersions(readStoredPromo(storage)).sort()).toEqual([
      "abc",
      "def",
    ]);
  });

  test("it is language-independent: the Spanish window's version and the English one's are both remembered, so a language switch does not bring the other back", () => {
    const storage = memory();
    writeStoredPromo("spanish0000000a", "closed", storage);
    writeStoredPromo("english0000000b", "closed", storage);
    const remembered = dismissedVersions(readStoredPromo(storage));
    expect(remembered).toContain("spanish0000000a");
    expect(remembered).toContain("english0000000b");
  });

  test("keeps the last four of each kind, the newest, and a version closed again moves to the end", () => {
    expect(PROMO_REMEMBERED_MAX).toBe(4);
    const storage = memory();
    for (const v of ["v1", "v2", "v3", "v4", "v5", "v6"]) {
      writeStoredPromo(v, "closed", storage);
    }
    expect(readStoredPromo(storage).closed).toEqual(["v3", "v4", "v5", "v6"]);
    writeStoredPromo("v3", "closed", storage);
    expect(readStoredPromo(storage).closed).toEqual(["v4", "v5", "v6", "v3"]);
    // The two kinds are counted apart.
    writeStoredPromo("a1", "applied", storage);
    expect(readStoredPromo(storage)).toEqual({
      closed: ["v4", "v5", "v6", "v3"],
      applied: ["a1"],
      hidden: [],
    });
  });

  test("a version is in one list only: using what she once closed moves it", () => {
    const storage = memory();
    writeStoredPromo("abc", "closed", storage);
    writeStoredPromo("abc", "applied", storage);
    expect(readStoredPromo(storage)).toEqual({
      closed: [],
      applied: ["abc"],
      hidden: [],
    });
  });

  test("the first release's shape, { version, state }, is still read, and the next write rewrites it", () => {
    expect(
      readStoredPromo(memory('{"version":"old","state":"closed"}')),
    ).toEqual({ closed: ["old"], applied: [], hidden: [] });
    expect(
      readStoredPromo(memory('{"version":"old","state":"applied"}')),
    ).toEqual({ closed: [], applied: ["old"], hidden: [] });
    const storage = memory('{"version":"old","state":"closed"}');
    writeStoredPromo("new", "closed", storage);
    expect(JSON.parse(storage.value()!)).toEqual({
      closed: ["old", "new"],
      applied: [],
      hidden: [],
    });
  });

  test("nothing, or anything that is not exactly that, reads as nothing remembered", () => {
    const nothing = { closed: [], applied: [], hidden: [] };
    expect(readStoredPromo(memory())).toEqual(nothing);
    expect(readStoredPromo(null)).toEqual(nothing);
    for (const bad of [
      "",
      "not json",
      "null",
      "[]",
      '"closed"',
      "{}",
      '{"version":"abc"}',
      '{"version":"abc","state":"open"}',
      '{"version":"","state":"closed"}',
      '{"version":7,"state":"closed"}',
      '{"closed":"abc"}',
      '{"closed":[1,null,""],"applied":{}}',
    ]) {
      expect({ bad, read: readStoredPromo(memory(bad)) }).toEqual({
        bad,
        read: nothing,
      });
    }
  });

  test("a list is cleaned: strings only, no repeats, no more than the four newest", () => {
    expect(
      readStoredPromo(
        memory(
          JSON.stringify({
            closed: ["a", "a", 3, "b", "c", "d", "e", "f"],
            applied: ["x"],
            hidden: [],
          }),
        ),
      ),
    ).toEqual({ closed: ["c", "d", "e", "f"], applied: ["x"], hidden: [] });
  });

  test("a storage that throws (a private window) never breaks anything: nothing read, nothing kept", () => {
    expect(readStoredPromo(throwing)).toEqual({
      closed: [],
      applied: [],
      hidden: [],
    });
    expect(writeStoredPromo("abc", "closed", throwing)).toBe(false);
    expect(writeStoredPromo("abc", "closed", null)).toBe(false);
    expect(writeStoredPromo("", "closed", memory())).toBe(false);
  });

  test("the browser's own storage being absent or throwing on lookup is the same", () => {
    // Under bun there is no `localStorage`: the defaults must still answer.
    expect(readStoredPromo()).toEqual({ closed: [], applied: [], hidden: [] });
    expect(writeStoredPromo("abc", "closed")).toBe(false);
  });

  test("hiding the button that opens it again moves the version from closed to hidden, and it is still a version that never opens by itself", () => {
    const storage = memory();
    writeStoredPromo("abc", "closed", storage);
    writeStoredPromo("abc", "hidden", storage);
    expect(JSON.parse(storage.value()!)).toEqual({
      closed: [],
      applied: [],
      hidden: ["abc"],
    });
    expect(dismissedVersions(readStoredPromo(storage))).toEqual(["abc"]);
    // Opened from the button and used: it moves on to applied.
    writeStoredPromo("abc", "applied", storage);
    expect(readStoredPromo(storage)).toEqual({
      closed: [],
      applied: ["abc"],
      hidden: [],
    });
  });

  test("a value stored before the button existed has no hidden list and reads as an empty one; the key stays :v1", () => {
    expect(PROMO_STATE_KEY).toBe("essentia_promo:v1");
    const storage = memory('{"closed":["abc"],"applied":["def"]}');
    expect(readStoredPromo(storage)).toEqual({
      closed: ["abc"],
      applied: ["def"],
      hidden: [],
    });
    expect(
      readStoredPromo(memory('{"closed":[],"applied":[],"hidden":{}}')),
    ).toEqual({ closed: [], applied: [], hidden: [] });
  });

  test("what she last did with a version: closed, used or hidden, and nothing for one she never saw", () => {
    const stored = { closed: ["c"], applied: ["a"], hidden: ["h"] };
    expect(storedStateOf(stored, "c")).toBe("closed");
    expect(storedStateOf(stored, "a")).toBe("applied");
    expect(storedStateOf(stored, "h")).toBe("hidden");
    expect(storedStateOf(stored, "new")).toBeNull();
    expect(storedStateOf(stored, "")).toBeNull();
  });

  test("a version found in two lists (a value written by hand) reads as the one that shows the least: never a button back by mistake", () => {
    expect(
      storedStateOf({ closed: ["v"], applied: ["v"], hidden: [] }, "v"),
    ).toBe("applied");
    expect(
      storedStateOf({ closed: ["v"], applied: [], hidden: ["v"] }, "v"),
    ).toBe("hidden");
  });
});

describe("the delay", () => {
  test("is counted from the page load, not from when the component mounted", () => {
    expect(remainingDelayMs(5000, 0)).toBe(5000);
    expect(remainingDelayMs(5000, 3200)).toBe(1800);
    expect(remainingDelayMs(5000, 5000)).toBe(0);
    expect(remainingDelayMs(5000, 8000)).toBe(0);
    expect(remainingDelayMs(0, 10)).toBe(0);
    expect(remainingDelayMs(5000, 4999.2)).toBe(1);
  });

  test("a clock that cannot be read waits the whole delay and never shows at once", () => {
    expect(remainingDelayMs(5000, NaN)).toBe(5000);
    expect(remainingDelayMs(5000, Infinity)).toBe(5000);
  });
});

describe("the verdict", () => {
  test("everything in order shows it, with the version it is", () => {
    expect(promoVerdict(gate())).toEqual({
      kind: "show",
      version: "9cf0b4a2d78a419c",
    });
  });

  test("NEVER on an excluded page, whatever else is in order", () => {
    for (const pathname of [
      "/booking",
      "/es/reserva",
      "/account",
      "/dashboard",
      null,
    ]) {
      expect(promoVerdict(gate({ pathname }))).toEqual({
        kind: "never",
        why: "path",
      });
    }
  });

  test("NEVER again in the same page view", () => {
    expect(promoVerdict(gate({ shownThisPageView: true }))).toEqual({
      kind: "never",
      why: "shown",
    });
  });

  test("NEVER when the route says there is no window", () => {
    expect(promoVerdict(gate({ reply: { show: false } }))).toEqual({
      kind: "never",
      why: "off",
    });
  });

  test("NEVER for a version she already closed or used; a NEW version shows again", () => {
    const version = REPLY.show ? REPLY.version : "";
    expect(promoVerdict(gate({ dismissed: [version] }))).toEqual({
      kind: "never",
      why: "dismissed",
    });
    // Among others she closed.
    expect(
      promoVerdict(gate({ dismissed: ["0000000000000000", version] })),
    ).toEqual({ kind: "never", why: "dismissed" });
    expect(
      promoVerdict(gate({ dismissed: ["0000000000000000"] })),
    ).toMatchObject({ kind: "show" });
  });

  test("WAITS for the reply, and nothing is decided before it", () => {
    expect(promoVerdict(gate({ reply: null }))).toEqual({
      kind: "wait",
      why: "reply",
    });
  });

  test("WAITS while the cookie notice is unanswered, and shows when it is", () => {
    expect(promoVerdict(gate({ consentAnswered: false }))).toEqual({
      kind: "wait",
      why: "consent",
    });
    expect(promoVerdict(gate({ consentAnswered: true }))).toMatchObject({
      kind: "show",
    });
  });

  test("WAITS a moment after she answers the cookie notice, and says how long", () => {
    expect(CONSENT_GRACE_MS).toBe(1500);
    expect(promoVerdict(gate({ msSinceConsent: 0 }))).toEqual({
      kind: "wait",
      why: "grace",
      retryInMs: 1500,
    });
    expect(promoVerdict(gate({ msSinceConsent: 400 }))).toEqual({
      kind: "wait",
      why: "grace",
      retryInMs: 1100,
    });
    expect(promoVerdict(gate({ msSinceConsent: 1499.5 }))).toMatchObject({
      kind: "wait",
      why: "grace",
      retryInMs: 1,
    });
    expect(promoVerdict(gate({ msSinceConsent: 1500 }))).toMatchObject({
      kind: "show",
    });
    // An answer long ago, or not known, waits for nothing.
    expect(promoVerdict(gate({ msSinceConsent: null }))).toMatchObject({
      kind: "show",
    });
    expect(promoVerdict(gate({ msSinceConsent: 86_400_000 }))).toMatchObject({
      kind: "show",
    });
  });

  test("the notice unanswered is still 'consent', not 'grace'", () => {
    expect(
      promoVerdict(gate({ consentAnswered: false, msSinceConsent: 0 })),
    ).toEqual({ kind: "wait", why: "consent" });
  });

  test("WAITS while the tab is hidden", () => {
    expect(promoVerdict(gate({ tabVisible: false }))).toEqual({
      kind: "wait",
      why: "hidden",
    });
  });

  test("WAITS until the delay has passed since the page loaded, and says for how long", () => {
    expect(promoVerdict(gate({ sinceLoadMs: 1000 }))).toEqual({
      kind: "wait",
      why: "delay",
      retryInMs: 4000,
    });
    expect(promoVerdict(gate({ sinceLoadMs: 5000 }))).toMatchObject({
      kind: "show",
    });
  });

  test("WAITS while she is typing, and looks again soon", () => {
    expect(promoVerdict(gate({ typing: true }))).toEqual({
      kind: "wait",
      why: "typing",
      retryInMs: TYPING_RECHECK_MS,
    });
  });

  test("a window with no delay shows at once, once the rest is in order", () => {
    const instant: PromoReply = { ...REPLY, delayMs: 0 } as PromoReply;
    expect(
      promoVerdict(gate({ reply: instant, sinceLoadMs: 0 })),
    ).toMatchObject({ kind: "show" });
  });

  test("a version closed on an excluded page still ends it: the order puts the path first", () => {
    expect(
      promoVerdict(
        gate({
          pathname: "/booking",
          consentAnswered: false,
          tabVisible: false,
          reply: null,
        }),
      ),
    ).toEqual({ kind: "never", why: "path" });
  });
});

describe("who is typing", () => {
  test("a text field, a text area, a select and anything editable; not a button or a checkbox", () => {
    expect(isTextEntry({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTextEntry({ tagName: "INPUT", type: "email" })).toBe(true);
    expect(isTextEntry({ tagName: "INPUT" })).toBe(true);
    expect(isTextEntry({ tagName: "textarea" })).toBe(true);
    expect(isTextEntry({ tagName: "SELECT" })).toBe(true);
    expect(isTextEntry({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTextEntry({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTextEntry({ tagName: "INPUT", type: "submit" })).toBe(false);
    expect(isTextEntry({ tagName: "BUTTON" })).toBe(false);
    expect(isTextEntry({ tagName: "BODY" })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});

describe("what the discount line says", () => {
  test("a percent is its number; a fixed discount is cents printed as euros, in her language", () => {
    expect(discountLine({ type: "percent", value: 10 }, "es")).toEqual({
      key: "discountPercent",
      values: { value: 10 },
    });
    const amount = (cents: number, locale: "es" | "en") =>
      (
        discountLine({ type: "fixed", value: cents }, locale).values as {
          amount: string;
        }
      ).amount;
    expect(discountLine({ type: "fixed", value: 700 }, "es").key).toBe(
      "discountFixed",
    );
    // 700 cents is 7 euros, not 700, and a whole number of euros has no cents.
    expect(amount(700, "es")).toMatch(/^7\s€$/);
    expect(amount(700, "en")).toBe("€7");
    expect(amount(12_550, "es")).toMatch(/^125,50\s€$/);
    expect(amount(12_550, "en")).toBe("€125.50");
  });

  test("a whole number of euros loses its cents («10 € de bienvenida», not «10,00 €»), in both languages; one that is not whole keeps them", () => {
    expect(euroAmount(1000, "es")).toMatch(/^10\s€$/);
    expect(euroAmount(1000, "en")).toBe("€10");
    expect(euroAmount(2500, "es")).toMatch(/^25\s€$/);
    expect(euroAmount(2500, "en")).toBe("€25");
    expect(euroAmount(100, "es")).toMatch(/^1\s€$/);
    expect(euroAmount(750, "es")).toMatch(/^7,50\s€$/);
    expect(euroAmount(750, "en")).toBe("€7.50");
    expect(euroAmount(1001, "es")).toMatch(/^10,01\s€$/);
    expect(euroAmount(1001, "en")).toBe("€10.01");
    // A tenth of a euro is a fraction: two decimals, not one.
    expect(euroAmount(1010, "es")).toMatch(/^10,10\s€$/);
    // Thousands.
    expect(euroAmount(150_000, "es")).toMatch(/^1\.?500\s€$/);
    expect(euroAmount(150_000, "en")).toBe("€1,500");
  });

  test("with cents it is exactly what the rest of the site prints (formatPrice), so the two cannot drift", () => {
    for (const cents of [1, 99, 150, 750, 1001, 12_550, 1_234_567]) {
      for (const locale of ["es", "en"] as const) {
        expect({ cents, locale, text: euroAmount(cents, locale) }).toEqual({
          cents,
          locale,
          text: formatPrice(cents / 100, locale),
        });
      }
    }
  });

  test("an amount that is not a whole number of cents is never cut short", () => {
    expect(euroAmount(1000.5, "en")).toBe(formatPrice(10.005, "en"));
  });

  test("the locale is Spanish when it says so and English for anything else", () => {
    expect(promoLocale("es")).toBe("es");
    for (const other of ["en", "fr", "", null, undefined]) {
      expect(promoLocale(other)).toBe("en");
    }
  });
});

describe("when she answered the cookie notice", () => {
  const NOW = 1_800_000_000_000;

  test("the gate is the consent manager's state and the time of her choice, in epoch ms", () => {
    expect(
      consentGateOf({ hasConsented: true, activeUI: "none", consentTime: NOW }),
    ).toEqual({ answered: true, answeredAtMs: NOW });
    // A time in seconds is read as seconds.
    expect(
      consentGateOf({
        hasConsented: true,
        activeUI: "none",
        consentTime: NOW / 1000,
      }),
    ).toEqual({ answered: true, answeredAtMs: NOW });
    for (const consentTime of [undefined, null, "now", NaN, 0, -5]) {
      expect(
        consentGateOf({ hasConsented: true, activeUI: "none", consentTime })
          .answeredAtMs,
      ).toBeNull();
    }
    expect(
      consentGateOf({
        hasConsented: false,
        activeUI: "banner",
        consentTime: undefined,
      }),
    ).toEqual({ answered: false, answeredAtMs: null });
  });

  test("how long ago: from her choice to now; nothing when it is not known, not answered, or the clock is far off", () => {
    const answered = { answered: true, answeredAtMs: NOW };
    expect(msSinceConsent(answered, NOW + 700)).toBe(700);
    // A clock a hair behind never gives a negative wait.
    expect(msSinceConsent(answered, NOW - 5)).toBe(0);
    // One far behind is no information.
    expect(msSinceConsent(answered, NOW - 3_600_000)).toBeNull();
    expect(
      msSinceConsent({ answered: true, answeredAtMs: null }, NOW),
    ).toBeNull();
    expect(
      msSinceConsent({ answered: false, answeredAtMs: NOW }, NOW + 10),
    ).toBeNull();
    expect(msSinceConsent(answered, NaN)).toBeNull();
  });
});

describe("whether the window's code is worth loading", () => {
  const armed = (over: Partial<Parameters<typeof promoArmed>[0]> = {}) =>
    promoArmed({
      pathname: "/",
      reply: REPLY,
      consentAnswered: true,
      dismissed: [],
      ...over,
    });

  test("when the reply says show, the page may, the notice is answered and she has not closed it", () => {
    expect(armed()).toBe(true);
  });

  test("not on a page that never shows it, not for 'off', not for a closed version, not while the notice waits", () => {
    expect(armed({ pathname: "/booking" })).toBe(false);
    expect(armed({ pathname: "/es/reserva" })).toBe(false);
    expect(armed({ reply: { show: false } })).toBe(false);
    expect(armed({ reply: null })).toBe(false);
    expect(armed({ dismissed: [REPLY.show ? REPLY.version : ""] })).toBe(false);
    expect(armed({ consentAnswered: false })).toBe(false);
  });

  test("it does not wait for the clock's questions: those are for the loaded window", () => {
    // The delay, the grace, the tab and her typing only decide WHEN.
    expect(armed({ reply: { ...REPLY, delayMs: 60_000 } as PromoReply })).toBe(
      true,
    );
  });
});

describe("the button that opens it again", () => {
  /** A gate in which the button shows: she closed this version. */
  const pill = (
    over: Partial<Parameters<typeof promoPillShows>[0]> = {},
  ): boolean =>
    promoPillShows({
      pathname: "/",
      reply: REPLY,
      consentAnswered: true,
      stateOf: (version) =>
        REPLY.show && version === REPLY.version ? "closed" : null,
      ...over,
    });

  test("shows for a version she CLOSED, on a page the window may show on, with the notice answered", () => {
    expect(pill()).toBe(true);
    expect(pill({ pathname: "/es/bienestar" })).toBe(true);
  });

  test("not for a version she used (she has the code), whose button she hid, or that she has not seen yet (it opens by itself then)", () => {
    expect(pill({ stateOf: () => "applied" })).toBe(false);
    expect(pill({ stateOf: () => "hidden" })).toBe(false);
    expect(pill({ stateOf: () => null })).toBe(false);
  });

  test("asks about THIS reply's version: closing another version (the other language, an older text) is not this one", () => {
    expect(
      pill({ stateOf: (version) => (version === "other" ? "closed" : null) }),
    ).toBe(false);
  });

  test("never on the pages the window never shows on: the booking flow, the account, the dashboard", () => {
    for (const pathname of [
      "/booking",
      "/es/reserva",
      "/booking/confirmation",
      "/account",
      "/dashboard/coupons",
      "/sign-in",
      null,
    ]) {
      expect({ pathname, shows: pill({ pathname }) }).toEqual({
        pathname,
        shows: false,
      });
    }
  });

  test("goes when the window does (the route says off: its dates are over, its coupon no longer works), and waits for the route's answer", () => {
    expect(pill({ reply: { show: false } })).toBe(false);
    expect(pill({ reply: null })).toBe(false);
  });

  test("not while the cookie notice waits or its settings are open: never two layers at the bottom", () => {
    expect(pill({ consentAnswered: false })).toBe(false);
  });
});
