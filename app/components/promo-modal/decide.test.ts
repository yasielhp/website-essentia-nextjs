import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { routing } from "../../../i18n/routing";
import type { PromoReply } from "@/lib/promo/response";
import {
  consentAnswered,
  discountLine,
  EXCLUDED_ROUTES,
  isPromoPath,
  isTextEntry,
  normalisePath,
  PROMO_STATE_KEY,
  promoLocale,
  promoVerdict,
  readStoredPromo,
  remainingDelayMs,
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
  code: "BIENVENIDA10",
  discount: { type: "percent", value: 10 },
  text: {
    eyebrow: "Bienvenida",
    title: "10 % en tu primera sesión",
    body: "Reserva online.",
    button: "Reservar",
  },
};

/** A gate in which the window shows; each test spoils one thing. */
const gate = (over: Partial<PromoGate> = {}): PromoGate => ({
  pathname: "/",
  reply: REPLY,
  consentAnswered: true,
  stored: null,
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
    "/dashboard/coupons/popup",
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
    "/contact",
    "/shop",
    "/reviews",
    "/privacy",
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
      /^\/(booking|bonus|consent|newsletter|sign-in|sign-up|forgot-password|reset-password|unlock-account)(\/|$)|\/bonus\/|\/register$/;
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
      version: "abc",
      state: "closed",
    });
    expect(readStoredPromo(storage)).toEqual({
      version: "abc",
      state: "closed",
    });
    writeStoredPromo("abc", "applied", storage);
    expect(readStoredPromo(storage)).toEqual({
      version: "abc",
      state: "applied",
    });
  });

  test("nothing, or anything that is not exactly that, reads as nothing remembered", () => {
    expect(readStoredPromo(memory())).toBeNull();
    expect(readStoredPromo(null)).toBeNull();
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
    ]) {
      expect(readStoredPromo(memory(bad))).toBeNull();
    }
  });

  test("a storage that throws (a private window) never breaks anything: nothing read, nothing kept", () => {
    expect(readStoredPromo(throwing)).toBeNull();
    expect(writeStoredPromo("abc", "closed", throwing)).toBe(false);
    expect(writeStoredPromo("abc", "closed", null)).toBe(false);
    expect(writeStoredPromo("", "closed", memory())).toBe(false);
  });

  test("the browser's own storage being absent or throwing on lookup is the same", () => {
    // Under bun there is no `localStorage`: the defaults must still answer.
    expect(readStoredPromo()).toBeNull();
    expect(writeStoredPromo("abc", "closed")).toBe(false);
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
    for (const state of ["closed", "applied"] as const) {
      expect(
        promoVerdict(
          gate({ stored: { version: REPLY.show ? REPLY.version : "", state } }),
        ),
      ).toEqual({ kind: "never", why: "dismissed" });
    }
    expect(
      promoVerdict(
        gate({ stored: { version: "0000000000000000", state: "closed" } }),
      ),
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
    const es = discountLine({ type: "fixed", value: 700 }, "es");
    const en = discountLine({ type: "fixed", value: 700 }, "en");
    expect(es.key).toBe("discountFixed");
    // 700 cents is 7 euros, not 700.
    expect((es.values as { amount: string }).amount).toMatch(/^7,00\s€$/);
    expect((en.values as { amount: string }).amount).toBe("€7.00");
    expect(
      (
        discountLine({ type: "fixed", value: 12_550 }, "es").values as {
          amount: string;
        }
      ).amount,
    ).toMatch(/^125,50\s€$/);
  });

  test("the locale is Spanish when it says so and English for anything else", () => {
    expect(promoLocale("es")).toBe("es");
    for (const other of ["en", "fr", "", null, undefined]) {
      expect(promoLocale(other)).toBe("en");
    }
  });
});
