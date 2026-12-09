import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  answerPromoRequest,
  decidePromoWindow,
  decidePublicPromo,
  isPromoSnapshot,
  pickPublicWindow,
  parsePromoLocale,
  PROMO_CACHE_CONTROL,
  PROMO_CACHE_CONTROL_FAILED,
  PROMO_REVALIDATE_SECONDS,
  withoutCookies,
  type PromoCouponFacts,
  type PromoCouponReading,
  type PromoSnapshot,
  type PromoWindowEntry,
} from "./public";
import { parsePromoReply } from "./response";
import { defaultPromoModal, type PromoModal } from "./schema";
import { promoVersionOf } from "./version";

/**
 * The decision of the public route, over snapshots: WHICH window shows, WHEN,
 * WHAT it carries, and that nothing else reaches the browser. The clock is
 * always handed in.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
/** The window's row id (`promo_windows.id`), which the version hashes. */
const ID = "11111111-1111-4111-8111-111111111111";
/** The team's name for it: never in a reply. */
const NAME = "Interno · campaña VIP de diciembre";

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const setting = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: NAME,
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 7,
  content: {
    es: {
      eyebrow: "Bienvenida",
      title: "10 % en tu primera sesión",
      body: "Reserva online y se descuenta al pagar.",
      button: "Reservar",
      url: "",
    },
    en: {
      eyebrow: "Welcome",
      title: "10% off your first session",
      body: "Book online and it comes off when you pay.",
      button: "Book",
      url: "",
    },
  },
  ...over,
});

const facts = (over: Partial<PromoCouponFacts> = {}): PromoCouponFacts => ({
  code: "BIENVENIDA10",
  active: true,
  starts_at: null,
  ends_at: null,
  discount_type: "percent",
  discount_value: 10,
  max_redemptions: null,
  liveUses: 0,
  ...over,
});

const entry = (
  over: {
    id?: string;
    setting?: Partial<PromoModal>;
    coupon?: PromoCouponReading;
  } = {},
): PromoWindowEntry => ({
  id: over.id ?? ID,
  setting: setting(over.setting),
  coupon: over.coupon ?? { kind: "found", facts: facts() },
});

/** A snapshot of ONE window, as most of these cases need. */
const snapshot = (over: Parameters<typeof entry>[0] = {}): PromoSnapshot => ({
  windows: [entry(over)],
});

/** One window as it stands, with its coupon. */
const only = (
  value: PromoModal,
  coupon: PromoCouponReading = { kind: "found", facts: facts() },
): PromoSnapshot => ({ windows: [{ id: ID, setting: value, coupon }] });

const off = { show: false } as const;

describe("when the window shows", () => {
  test("switched on, in dates, written, with a coupon that works: the window of her language", () => {
    expect(decidePublicPromo(snapshot(), "es", NOW)).toEqual({
      show: true,
      version: promoVersionOf(ID, setting(), "es", {
        type: "percent",
        value: 10,
      }),
      delayMs: 7000,
      kind: "button",
      code: "BIENVENIDA10",
      discount: { type: "percent", value: 10 },
      href: null,
      text: {
        topLine: "",
        eyebrow: "Bienvenida",
        title: "10 % en tu primera sesión",
        body: "Reserva online y se descuenta al pagar.",
        button: "Reservar",
        fineprint: "",
      },
    });
    const english = decidePublicPromo(snapshot(), "en", NOW);
    expect(english).toMatchObject({ show: true, text: { button: "Book" } });
  });

  describe("where the button leads", () => {
    const withUrls = (es: string, en = "") => {
      const base = setting();
      return setting({
        content: {
          es: { ...base.content.es, url: es },
          en: { ...base.content.en, url: en },
        },
      });
    };
    const answer = (value: PromoModal, locale: "es" | "en" = "es") =>
      decidePublicPromo(only(value), locale, NOW);

    test("none is null: the booking page", () => {
      expect(answer(withUrls(""))).toMatchObject({ show: true, href: null });
    });

    test.each([
      "/es/reserva",
      "/wellness?x=1#top",
      "https://example.com/oferta?x=1",
    ])("%s goes out exactly as saved", (url) => {
      expect(answer(withUrls(url))).toMatchObject({ show: true, href: url });
    });

    test("each language has its own, and the other one's never leaves", () => {
      const both = withUrls("/es/reserva", "https://example.com/en");
      expect(answer(both, "es")).toMatchObject({ href: "/es/reserva" });
      expect(answer(both, "en")).toMatchObject({
        href: "https://example.com/en",
      });
      expect(JSON.stringify(answer(both, "es"))).not.toContain("example.com");
      expect(JSON.stringify(answer(both, "en"))).not.toContain("/es/reserva");
    });

    test("an address that is not one is NO window, never a link to it (the setting's schema keeps them out; this is the second lock, for what was damaged on the way)", () => {
      for (const url of [
        "http://example.com",
        "javascript:alert(1)",
        "//evil.example",
        "/\\evil.example",
        "example.com",
        "/a b",
        'https://example.com/"x',
        "https://user:pass@example.com",
      ]) {
        expect(answer(withUrls(url))).toEqual(off);
      }
    });

    test("a snapshot kept by an older build, whose texts have no address at all, is a window with none", () => {
      const base = setting();
      const old = structuredClone(base) as unknown as {
        content: { es: Record<string, unknown> };
      };
      delete old.content.es.url;
      expect(answer(old as unknown as PromoModal)).toMatchObject({
        show: true,
        href: null,
        version: promoVersionOf(ID, base, "es", { type: "percent", value: 10 }),
      });
    });

    test("the address is part of the version: changing it brings the window back to whoever closed it", () => {
      const a = answer(withUrls("")) as { version: string };
      const b = answer(withUrls("/es/reserva")) as { version: string };
      const c = answer(withUrls("https://example.com/")) as { version: string };
      expect(new Set([a.version, b.version, c.version]).size).toBe(3);
    });

    test("it asks nothing more of the setting: the reply carries the address and not the rest of the text object", () => {
      const reply = answer(withUrls("/es/reserva"));
      if (!reply.show) throw new Error("expected a window");
      expect(Object.keys(reply.text).sort()).toEqual([
        "body",
        "button",
        "eyebrow",
        "fineprint",
        "title",
        "topLine",
      ]);
    });
  });

  test("a window with no coupon shows its text alone: no code, no discount", () => {
    const plain = decidePublicPromo(
      only(setting({ couponCode: null }), { kind: "unread" }),
      "es",
      NOW,
    );
    expect(plain).toMatchObject({ show: true, code: null, discount: null });
  });

  test("a fixed coupon says its discount in cents", () => {
    const answer = decidePublicPromo(
      snapshot({
        coupon: {
          kind: "found",
          facts: facts({ discount_type: "fixed", discount_value: 700 }),
        },
      }),
      "es",
      NOW,
    );
    expect(answer).toMatchObject({
      show: true,
      discount: { type: "fixed", value: 700 },
    });
  });

  test("the version moves with the words and the coupon, not with the switch, the delay or the dates", () => {
    const version = (s: PromoSnapshot) => {
      const answer = decidePublicPromo(s, "es", NOW);
      if (!answer.show) throw new Error("expected a window");
      return answer.version;
    };
    const base = version(snapshot());
    expect(version(snapshot({ setting: { delaySeconds: 30 } }))).toBe(base);
    expect(
      version(
        snapshot({
          setting: { startsAt: "2026-12-01T00:00:00.000Z", endsAt: null },
        }),
      ),
    ).toBe(base);
    expect(
      version(
        snapshot({
          coupon: { kind: "found", facts: facts({ discount_value: 15 }) },
        }),
      ),
    ).not.toBe(base);
  });

  test("the cache is not part of the answer: the same snapshot gives the answer of the minute it is asked in", () => {
    const s = snapshot({ setting: { endsAt: "2026-12-10T12:00:00.000Z" } });
    expect(decidePublicPromo(s, "es", NOW)).toMatchObject({ show: true });
    expect(decidePublicPromo(s, "es", new Date(NOW.getTime() + 1))).toEqual(
      off,
    );
  });
});

describe("a window that has not started yet", () => {
  test("shows at its start, from the SAME snapshot it was kept in ten minutes before", () => {
    const START = new Date(NOW.getTime() + 10 * 60_000);
    // Taken now, kept: the coupon was read ahead of the window's start.
    const kept = snapshot({
      setting: { startsAt: START.toISOString() },
      coupon: { kind: "found", facts: facts() },
    });
    expect(decidePublicPromo(kept, "es", NOW)).toEqual(off);
    expect(
      decidePublicPromo(kept, "es", new Date(START.getTime() - 1)),
    ).toEqual(off);
    expect(decidePublicPromo(kept, "es", START)).toMatchObject({
      show: true,
      code: "BIENVENIDA10",
    });
    expect(
      decidePublicPromo(kept, "es", new Date(START.getTime() + 60_000)),
    ).toMatchObject({ show: true });
  });
});

describe("what leaves the route's response", () => {
  test("a Set-Cookie is taken off, whatever put it there, and nothing else is", () => {
    const response = new Response("{}", {
      headers: [
        ["Cache-Control", PROMO_CACHE_CONTROL],
        ["Set-Cookie", "session=abc; Path=/"],
        ["Set-Cookie", "other=1"],
      ],
    });
    expect(response.headers.has("set-cookie")).toBe(true);
    const clean = withoutCookies(response);
    expect(clean.headers.has("set-cookie")).toBe(false);
    expect(clean.headers.get("cache-control")).toBe(PROMO_CACHE_CONTROL);
  });
});

describe("when it does not", () => {
  test("switched off", () => {
    expect(
      decidePublicPromo(snapshot({ setting: { enabled: false } }), "es", NOW),
    ).toEqual(off);
  });

  test("before its start and after its end (both ends inclusive)", () => {
    const dated = (startsAt: string | null, endsAt: string | null) =>
      snapshot({ setting: { startsAt, endsAt } });
    expect(
      decidePublicPromo(dated("2026-12-10T12:00:00.001Z", null), "es", NOW),
    ).toEqual(off);
    expect(
      decidePublicPromo(dated(null, "2026-12-10T11:59:59.999Z"), "es", NOW),
    ).toEqual(off);
    expect(
      decidePublicPromo(dated("2026-12-10T12:00:00.000Z", null), "es", NOW),
    ).toMatchObject({ show: true });
  });

  test("a language that is not complete: that visitor gets nothing, the other still gets the window", () => {
    const base = setting();
    const halfEnglish = snapshot({
      setting: {
        content: { ...base.content, en: { ...base.content.en, button: "" } },
      },
    });
    expect(decidePublicPromo(halfEnglish, "en", NOW)).toEqual(off);
    expect(decidePublicPromo(halfEnglish, "es", NOW)).toMatchObject({
      show: true,
    });
    const noTitle = snapshot({
      setting: {
        content: { ...base.content, es: { ...base.content.es, title: " " } },
      },
    });
    expect(decidePublicPromo(noTitle, "es", NOW)).toEqual(off);
  });

  test.each([
    ["a coupon that does not exist", { kind: "missing" } as const],
    ["a coupon that was not read", { kind: "unread" } as const],
    [
      "a coupon of another code",
      { kind: "found", facts: facts({ code: "OTRO" }) } as const,
    ],
    [
      "a coupon switched off",
      { kind: "found", facts: facts({ active: false }) } as const,
    ],
    [
      "a coupon that has not started",
      {
        kind: "found",
        facts: facts({ starts_at: "2026-12-11T00:00:00Z" }),
      } as const,
    ],
    [
      "a coupon that is over",
      {
        kind: "found",
        facts: facts({ ends_at: "2026-12-09T23:59:59Z" }),
      } as const,
    ],
    [
      "a coupon whose date cannot be read",
      { kind: "found", facts: facts({ ends_at: "soon" }) } as const,
    ],
    [
      "a coupon with every use taken",
      {
        kind: "found",
        facts: facts({ max_redemptions: 5, liveUses: 5 }),
      } as const,
    ],
    [
      "a coupon over its limit (a booking came back to life)",
      {
        kind: "found",
        facts: facts({ max_redemptions: 5, liveUses: 6 }),
      } as const,
    ],
    [
      "a limit that is not a limit",
      { kind: "found", facts: facts({ max_redemptions: 0 }) } as const,
    ],
    [
      "a discount of nothing",
      { kind: "found", facts: facts({ discount_value: 0 }) } as const,
    ],
    [
      "a percent past 99",
      { kind: "found", facts: facts({ discount_value: 100 }) } as const,
    ],
    [
      "a fixed discount in fractions of a cent",
      {
        kind: "found",
        facts: facts({ discount_type: "fixed", discount_value: 7.5 }),
      } as const,
    ],
  ])(
    "%s means no window at all, however well the text is written",
    (_why, coupon) => {
      expect(decidePublicPromo(snapshot({ coupon }), "es", NOW)).toEqual(off);
      expect(decidePublicPromo(snapshot({ coupon }), "en", NOW)).toEqual(off);
    },
  );

  test("a coupon with uses left shows; the last use still shows, one more does not", () => {
    const withUses = (liveUses: number) =>
      snapshot({
        coupon: {
          kind: "found",
          facts: facts({ max_redemptions: 5, liveUses }),
        },
      });
    expect(decidePublicPromo(withUses(4), "es", NOW)).toMatchObject({
      show: true,
    });
    expect(decidePublicPromo(withUses(5), "es", NOW)).toEqual(off);
  });

  test("a window that names no coupon ignores whatever the coupon reading says", () => {
    const s = only(setting({ couponCode: null }), { kind: "missing" });
    expect(decidePublicPromo(s, "es", NOW)).toMatchObject({ show: true });
  });
});

describe("what leaves the server", () => {
  test("the exact keys, and the other language's text and the coupon's other facts nowhere", () => {
    const dirty = snapshot({
      coupon: {
        kind: "found",
        facts: {
          ...facts({ max_redemptions: 50, liveUses: 3 }),
          // What a careless read could hand over; none of it may come out.
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          name: "Internal: VIP women of the spring list",
          eligibility: { kind: "segment", segmentId: "x" },
          max_per_client: 1,
        } as PromoCouponFacts,
      },
    });
    const answer = decidePublicPromo(dirty, "es", NOW);
    if (!answer.show) throw new Error("expected a window");
    expect(Object.keys(answer).sort()).toEqual([
      "code",
      "delayMs",
      "discount",
      "href",
      "kind",
      "show",
      "text",
      "version",
    ]);
    expect(Object.keys(answer.text).sort()).toEqual([
      "body",
      "button",
      "eyebrow",
      "fineprint",
      "title",
      "topLine",
    ]);
    expect(Object.keys(answer.discount!).sort()).toEqual(["type", "value"]);

    const wire = JSON.stringify(answer);
    for (const secret of [
      "Internal: VIP",
      "cccccccc",
      "segment",
      "max_per_client",
      "liveUses",
      "max_redemptions",
      // The other language.
      "first session",
      "Welcome",
    ]) {
      expect(wire).not.toContain(secret);
    }
    // And what the browser's own reader makes of it is the same answer.
    expect(parsePromoReply(JSON.parse(wire))).toEqual(answer);
  });

  test("a field added to the setting later does not reach the browser", () => {
    const base = setting();
    const grown = {
      windows: [
        {
          id: ID,
          coupon: { kind: "found", facts: facts() },
          internalEntryNote: "do not show either",
          setting: {
            ...base,
            internalNote: "do not show",
            content: {
              ...base.content,
              es: { ...base.content.es, secret: "x" },
            },
          },
        },
      ],
    } as unknown as PromoSnapshot;
    const answer = decidePublicPromo(grown, "es", NOW);
    expect(answer).toMatchObject({ show: true });
    const wire = JSON.stringify(answer);
    expect(wire).not.toContain("internalNote");
    expect(wire).not.toContain("internalEntryNote");
    expect(wire).not.toContain("secret");
  });

  test("the window's name, the team's, is in no reply: of either language, of any window, shown or not", () => {
    const others = [
      entry({
        id: "22222222-2222-4222-8222-222222222222",
        setting: {
          name: "Otra ventana interna",
          startsAt: "2027-01-01T00:00:00.000Z",
        },
      }),
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        setting: {
          name: "Una ventana terminada",
          startsAt: "2026-11-01T00:00:00.000Z",
          endsAt: "2026-11-30T23:59:59.999Z",
          couponCode: null,
        },
        coupon: { kind: "unread" },
      }),
    ];
    const snapshots: PromoSnapshot[] = [
      snapshot(),
      snapshot({ setting: { couponCode: null }, coupon: { kind: "unread" } }),
      { windows: [entry(), ...others] },
      { windows: others },
    ];
    let shown = 0;
    for (const s of snapshots) {
      for (const locale of ["es", "en"] as const) {
        for (const at of [NOW, new Date("2027-01-02T00:00:00.000Z")]) {
          const reply = decidePublicPromo(s, locale, at);
          if (reply.show) shown++;
          const wire = JSON.stringify(reply);
          for (const name of [NAME, "Otra ventana", "terminada", "name"]) {
            expect(wire).not.toContain(name);
          }
        }
      }
    }
    // Not a scan of empty answers only.
    expect(shown).toBeGreaterThan(4);
    // And the decision of one window says no name either.
    expect(JSON.stringify(decidePromoWindow(entry(), "es", NOW))).not.toContain(
      NAME,
    );
  });
});

describe("which window, when there are several", () => {
  const DECEMBER = "11111111-1111-4111-8111-111111111111";
  const JANUARY = "22222222-2222-4222-8222-222222222222";
  const NOVEMBER = "33333333-3333-4333-8333-333333333333";
  const texts = (es: string, en: string): PromoModal["content"] => {
    const base = setting().content;
    return {
      es: { ...base.es, title: es },
      en: { ...base.en, title: en },
    };
  };
  const november = entry({
    id: NOVEMBER,
    setting: {
      startsAt: "2026-11-01T00:00:00.000Z",
      endsAt: "2026-11-30T23:59:59.999Z",
      content: texts("Noviembre", "November"),
    },
  });
  const december = entry({
    id: DECEMBER,
    setting: {
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
      content: texts("Diciembre", "December"),
    },
  });
  const january = entry({
    id: JANUARY,
    setting: {
      startsAt: "2027-01-01T00:00:00.000Z",
      endsAt: null,
      couponCode: null,
      content: texts("Enero", "January"),
    },
    coupon: { kind: "unread" },
  });
  const all: PromoSnapshot = { windows: [november, december, january] };

  test("only one is open now: that one is the answer, with its own text and version", () => {
    const reply = decidePublicPromo(all, "es", NOW);
    expect(reply).toEqual(decidePromoWindow(december, "es", NOW));
    expect(reply).toMatchObject({
      show: true,
      code: "BIENVENIDA10",
      text: { title: "Diciembre" },
      version: promoVersionOf(DECEMBER, december.setting, "es", {
        type: "percent",
        value: 10,
      }),
    });
    expect(decidePublicPromo(all, "en", NOW)).toMatchObject({
      text: { title: "December" },
    });
  });

  test("the order they come in does not matter", () => {
    const shuffled: PromoSnapshot = { windows: [january, december, november] };
    expect(decidePublicPromo(shuffled, "es", NOW)).toEqual(
      decidePublicPromo(all, "es", NOW),
    );
  });

  test("each window shows at its own dates, from the same snapshot, and the next starts at its first instant", () => {
    const at = (iso: string) => decidePublicPromo(all, "es", new Date(iso));
    expect(at("2026-11-15T10:00:00.000Z")).toMatchObject({
      text: { title: "Noviembre" },
    });
    expect(at("2026-11-30T23:59:59.999Z")).toMatchObject({
      text: { title: "Noviembre" },
    });
    expect(at("2026-12-01T00:00:00.000Z")).toMatchObject({
      text: { title: "Diciembre" },
    });
    expect(at("2026-12-31T23:59:59.999Z")).toMatchObject({
      text: { title: "Diciembre" },
    });
    expect(at("2027-01-01T00:00:00.000Z")).toMatchObject({
      text: { title: "Enero" },
      code: null,
      discount: null,
    });
  });

  test("none open now (one over, one not started yet), and no windows at all: nothing", () => {
    expect(
      decidePublicPromo({ windows: [november, january] }, "es", NOW),
    ).toEqual(off);
    expect(decidePublicPromo({ windows: [] }, "es", NOW)).toEqual(off);
    expect(
      decidePublicPromo(all, "es", new Date("2026-10-31T23:59:59.999Z")),
    ).toEqual(off);
  });

  test("the window open now whose coupon no longer works shows NOTHING: not its text, and not another window's", () => {
    for (const coupon of [
      { kind: "missing" },
      { kind: "found", facts: facts({ active: false }) },
      { kind: "found", facts: facts({ max_redemptions: 3, liveUses: 3 }) },
      { kind: "found", facts: facts({ ends_at: "2026-12-09T23:59:59Z" }) },
    ] as PromoCouponReading[]) {
      const dead = { ...december, coupon };
      expect(
        decidePublicPromo({ windows: [november, dead, january] }, "es", NOW),
      ).toEqual(off);
      expect(decidePromoWindow(dead, "es", NOW)).toEqual(off);
    }
  });

  test("the same words in another window are another version: whoever closed one is shown the next", () => {
    const same = { ...december, id: JANUARY };
    const a = decidePublicPromo({ windows: [december] }, "es", NOW);
    const b = decidePublicPromo({ windows: [same] }, "es", NOW);
    if (!a.show || !b.show) throw new Error("expected two windows");
    expect({ ...a, version: "" }).toEqual({ ...b, version: "" });
    expect(a.version).not.toBe(b.version);
  });

  describe("should two ever be open at once (the table refuses it while both are on)", () => {
    const early = entry({
      id: NOVEMBER,
      setting: {
        startsAt: null,
        endsAt: null,
        content: texts("Sin fechas", "No dates"),
      },
    });
    const late = entry({
      id: DECEMBER,
      setting: {
        startsAt: "2026-12-05T00:00:00.000Z",
        content: texts("Última", "Latest"),
      },
    });

    test("the one that started last is the answer, and no start is the earliest", () => {
      expect(
        decidePublicPromo({ windows: [early, late] }, "es", NOW),
      ).toMatchObject({ text: { title: "Última" } });
      expect(
        decidePublicPromo({ windows: [late, early] }, "es", NOW),
      ).toMatchObject({ text: { title: "Última" } });
    });

    test("the latest whose coupon is dead gives way to the next one that shows", () => {
      const deadLate = { ...late, coupon: { kind: "missing" } as const };
      expect(
        decidePublicPromo({ windows: [deadLate, early] }, "es", NOW),
      ).toMatchObject({ text: { title: "Sin fechas" } });
    });

    test("the latest not written in her language gives way too", () => {
      const spanishOnly = entry({
        id: DECEMBER,
        setting: {
          startsAt: "2026-12-05T00:00:00.000Z",
          content: {
            ...texts("Última", ""),
            en: { ...setting().content.en, title: "", button: "" },
          },
        },
      });
      const both = { windows: [spanishOnly, early] };
      expect(decidePublicPromo(both, "es", NOW)).toMatchObject({
        text: { title: "Última" },
      });
      expect(decidePublicPromo(both, "en", NOW)).toMatchObject({
        text: { title: "No dates" },
      });
    });

    test("the same start: the lower id, whatever the order", () => {
      const twin = {
        ...late,
        id: NOVEMBER,
        setting: { ...late.setting, content: texts("Gemela", "Twin") },
      };
      for (const windows of [
        [late, twin],
        [twin, late],
      ]) {
        expect(decidePublicPromo({ windows }, "es", NOW)).toMatchObject({
          text: { title: "Última" },
        });
      }
    });
  });
});

describe("what is a snapshot", () => {
  test("a list of windows is; the one window an older build kept is not, nor anything else", () => {
    expect(isPromoSnapshot({ windows: [] })).toBe(true);
    expect(isPromoSnapshot(snapshot())).toBe(true);
    for (const odd of [
      null,
      undefined,
      "x",
      [],
      {},
      { windows: {} },
      { setting: setting(), coupon: { kind: "unread" } },
    ]) {
      expect(isPromoSnapshot(odd)).toBe(false);
      // The decision says nothing for it, and does not throw.
      expect(decidePublicPromo(odd as PromoSnapshot, "es", NOW)).toEqual(off);
    }
  });

  test("a damaged entry in the list is skipped, and the window beside it still shows", () => {
    const damaged = {
      windows: [null, { id: "x" }, { id: "y", setting: "x" }, entry()],
    } as unknown as PromoSnapshot;
    expect(decidePublicPromo(damaged, "es", NOW)).toEqual(
      decidePromoWindow(entry(), "es", NOW),
    );
  });
});

describe("the locale asked for", () => {
  test("es is Spanish; anything else is English", () => {
    expect(parsePromoLocale("es")).toBe("es");
    expect(parsePromoLocale("en")).toBe("en");
    for (const odd of [
      null,
      undefined,
      "",
      "fr",
      "ES",
      "es-ES",
      "es ",
      "../x",
    ]) {
      expect(parsePromoLocale(odd)).toBe("en");
    }
  });
});

describe("the route's answer", () => {
  const load =
    (s: PromoSnapshot = snapshot()) =>
    async () =>
      s;

  test("a window, from a successful read, is kept by nobody in the browser and a minute at the CDN", async () => {
    const answer = await answerPromoRequest({
      locale: "es",
      load: load(),
      now: () => NOW,
    });
    expect(answer.body).toMatchObject({ show: true });
    expect(answer.cacheControl).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=0",
    );
    expect(answer.cacheControl).toBe(PROMO_CACHE_CONTROL);
    // The data cache and the CDN keep it for the same minute: a change is
    // seen within about two, not ten.
    expect(PROMO_REVALIDATE_SECONDS).toBe(60);
    expect(answer.cacheControl).toContain(
      `s-maxage=${PROMO_REVALIDATE_SECONDS}`,
    );
  });

  test("'off' from a successful read is cached too", async () => {
    const answer = await answerPromoRequest({
      locale: "es",
      load: load(snapshot({ setting: { enabled: false } })),
      now: () => NOW,
    });
    expect(answer).toEqual({ body: off, cacheControl: PROMO_CACHE_CONTROL });
  });

  test("an invalid locale is English", async () => {
    const answer = await answerPromoRequest({
      locale: "klingon",
      load: load(),
      now: () => NOW,
    });
    expect(answer.body).toMatchObject({ show: true, text: { button: "Book" } });
    const none = await answerPromoRequest({
      locale: null,
      load: load(),
      now: () => NOW,
    });
    expect(none.body).toMatchObject({ show: true, text: { button: "Book" } });
  });

  test("a read that FAILS is { show: false } with a quarter minute of CDN cache, never an error and never kept in the data cache", async () => {
    for (const failure of [
      async (): Promise<PromoSnapshot> => {
        throw new Error("coupons does not exist");
      },
      () => {
        throw new Error("threw before it returned a promise");
      },
    ]) {
      const answer = await answerPromoRequest({
        locale: "es",
        load: failure,
        now: () => NOW,
      });
      expect(answer).toEqual({
        body: off,
        cacheControl: PROMO_CACHE_CONTROL_FAILED,
      });
    }
    expect(PROMO_CACHE_CONTROL_FAILED).toBe("public, max-age=0, s-maxage=15");
  });

  test("a read that never answers is a failure after the deadline", async () => {
    const answer = await answerPromoRequest({
      locale: "es",
      load: () => new Promise<PromoSnapshot>(() => {}),
      deadlineMs: 20,
    });
    expect(answer).toEqual({
      body: off,
      cacheControl: PROMO_CACHE_CONTROL_FAILED,
    });
  });

  test("something that is not a snapshot is a failure, not a thrown error", async () => {
    const answer = await answerPromoRequest({
      locale: "es",
      load: async () => null as unknown as PromoSnapshot,
      now: () => NOW,
    });
    expect(answer).toEqual({
      body: off,
      cacheControl: PROMO_CACHE_CONTROL_FAILED,
    });
  });

  test("the one window an older build kept (no list) is a failure too, never a kept 'off' nor its window", async () => {
    const old = {
      setting: setting(),
      coupon: { kind: "found", facts: facts() },
    };
    const answer = await answerPromoRequest({
      locale: "es",
      load: async () => old as unknown as PromoSnapshot,
      now: () => NOW,
    });
    expect(answer).toEqual({
      body: off,
      cacheControl: PROMO_CACHE_CONTROL_FAILED,
    });
  });

  test("no window on at all is a stable 'off', kept like any other answer", async () => {
    const answer = await answerPromoRequest({
      locale: "es",
      load: async () => ({ windows: [] }),
      now: () => NOW,
    });
    expect(answer).toEqual({ body: off, cacheControl: PROMO_CACHE_CONTROL });
  });
});

describe("a capture window: it asks for an address and its code never travels", () => {
  const CODE = "BIENVENIDA10";
  const captureSetting = (over: Partial<PromoModal> = {}): PromoModal =>
    setting({
      content: {
        kind: "capture",
        es: {
          topLine: "Bienvenida a Essentia",
          eyebrow: "TU PRIMER MOMENTO DE BIENESTAR",
          title: "−10 % en tu primera experiencia",
          body: "Suscríbete a nuestras novedades.",
          button: "ACTIVA TU 10 %",
          fineprint: "Válido en sesiones individuales. No aplicable a bonos.",
          // A stale address a button window had: a capture window leads nowhere.
          url: "/es/bienestar",
        },
        en: {
          topLine: "Welcome to Essentia",
          eyebrow: "YOUR FIRST MOMENT OF WELLBEING",
          title: "−10% on your first experience",
          body: "Subscribe to our news.",
          button: "ACTIVATE YOUR 10%",
          fineprint: "Valid on single sessions. Not applicable to vouchers.",
          url: "",
        },
      },
      ...over,
    });

  test("the reply says capture, keeps the discount for the floating button, and has NO code and NO address", () => {
    const reply = decidePublicPromo(only(captureSetting()), "es", NOW);
    if (!reply.show) throw new Error("expected a window");
    expect(reply.kind).toBe("capture");
    expect(reply.code).toBeNull();
    expect(reply.discount).toEqual({ type: "percent", value: 10 });
    expect(reply.href).toBeNull();
    expect(reply.text.topLine).toBe("Bienvenida a Essentia");
    expect(reply.text.fineprint).toBe(
      "Válido en sesiones individuales. No aplicable a bonos.",
    );
  });

  test("the code is nowhere in what the route sends, in either language, whatever the window and the coupon hold", () => {
    for (const locale of ["es", "en"] as const) {
      const reply = decidePublicPromo(only(captureSetting()), locale, NOW);
      expect(reply.show).toBe(true);
      expect(JSON.stringify(reply)).not.toContain(CODE);
      expect(JSON.stringify(reply).toLowerCase()).not.toContain(
        CODE.toLowerCase(),
      );
    }
  });

  test("the version moves with what a capture window says, and the lines are part of it", () => {
    const base = decidePublicPromo(only(captureSetting()), "es", NOW);
    const edited = captureSetting();
    edited.content.es.fineprint = "Otra letra pequeña.";
    const other = decidePublicPromo(only(edited), "es", NOW);
    if (!base.show || !other.show) throw new Error("expected windows");
    expect(other.version).not.toBe(base.version);
    const top = captureSetting();
    top.content.es.topLine = "Otra primera línea";
    const third = decidePublicPromo(only(top), "es", NOW);
    expect(third.show && third.version).not.toBe(base.version);
  });

  test("the version does not carry the code: two capture windows that differ only by their coupon's code answer the same version, in both languages", () => {
    for (const locale of ["es", "en"] as const) {
      const a = decidePublicPromo(only(captureSetting()), locale, NOW);
      const b = decidePublicPromo(
        only(captureSetting({ couponCode: "OTROCODIGO" }), {
          kind: "found",
          facts: facts({ code: "OTROCODIGO" }),
        }),
        locale,
        NOW,
      );
      if (!a.show || !b.show) throw new Error("expected windows");
      expect(b.version).toBe(a.version);
    }
  });

  test("with no coupon it never shows: it would collect addresses with nothing to send", () => {
    expect(
      decidePublicPromo(only(captureSetting({ couponCode: null })), "es", NOW),
    ).toEqual(off);
  });

  test("a coupon that does not work is no window, exactly as for a button", () => {
    for (const bad of [
      { kind: "missing" } as const,
      { kind: "found", facts: facts({ active: false }) } as const,
      {
        kind: "found",
        facts: facts({ ends_at: "2026-12-01T00:00:00.000Z" }),
      } as const,
      {
        kind: "found",
        facts: facts({ max_redemptions: 5, liveUses: 5 }),
      } as const,
    ]) {
      expect(decidePublicPromo(only(captureSetting(), bad), "es", NOW)).toEqual(
        off,
      );
    }
  });

  test("a snapshot kept by an older build (no kind, no new lines) is a button window, as it always was", () => {
    const older = setting();
    const reply = decidePublicPromo(only(older), "es", NOW);
    if (!reply.show) throw new Error("expected a window");
    expect(reply.kind).toBe("button");
    expect(reply.code).toBe(CODE);
    expect(reply.text.topLine).toBe("");
    expect(reply.text.fineprint).toBe("");
  });

  test("a button window's version is the one it had before kinds existed (the visitors who closed it are not shown it again)", () => {
    const ids = [
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ];
    const text = (over: Record<string, string>) => ({
      eyebrow: "",
      title: "",
      body: "",
      button: "",
      url: "",
      ...over,
    });
    const A = setting({
      couponCode: "BIENVENIDA10",
      content: {
        es: text({
          eyebrow: "Bienvenida",
          title: "10 % en tu primera sesión",
          body: "Disfruta de tu primer momento de bienestar.",
          button: "Reservar",
        }),
        en: text({
          eyebrow: "Welcome",
          title: "10 % off your first session",
          body: "Enjoy your first moment of wellbeing.",
          button: "Book",
        }),
      },
    });
    const B = setting({
      couponCode: null,
      content: {
        es: text({
          title: "Aviso sin cupón",
          button: "Ver más",
          url: "/es/reserva",
        }),
        en: text({
          title: "Notice",
          button: "See more",
          url: "https://example.com/x",
        }),
      },
    });
    const C = setting({
      couponCode: "NEWSLETTER10",
      content: {
        es: text({
          eyebrow: "Navidad",
          title: "Regala bienestar",
          body: "Un cupón de 7 €",
          button: "Reservar ahora",
          url: "/es/reserva?x=1#y",
        }),
        en: text({ title: "Gift wellbeing", button: "Book now" }),
      },
    });
    const pct = { type: "percent", value: 10 } as const;
    const fixed = { type: "fixed", value: 700 } as const;
    // Computed with the code BEFORE the kinds existed; they must not move.
    expect(promoVersionOf(ids[0]!, A, "es", pct)).toBe("9c17ae11cda4b405");
    expect(promoVersionOf(ids[0]!, A, "en", pct)).toBe("7fdeb6fea6481b92");
    expect(promoVersionOf(ids[1]!, B, "es", null)).toBe("5c63b392e0b8278d");
    expect(promoVersionOf(ids[1]!, B, "en", null)).toBe("537313c84b5bfe05");
    expect(promoVersionOf(ids[2]!, C, "es", fixed)).toBe("82614d2850d42906");
    expect(promoVersionOf(ids[2]!, C, "en", fixed)).toBe("01ebde6f1a54adb2");
  });
});

describe("which window an address is for: the server's choice, never the browser's", () => {
  const WIDE = (over: Partial<PromoModal> = {}) =>
    setting({
      content: {
        kind: "capture",
        es: {
          eyebrow: "",
          title: "−10 %",
          body: "",
          button: "ACTIVA",
          url: "",
          topLine: "",
          fineprint: "",
        },
        en: {
          eyebrow: "",
          title: "−10%",
          body: "",
          button: "ACTIVATE",
          url: "",
          topLine: "",
          fineprint: "",
        },
      },
      ...over,
    });

  test("is the window the route shows, with its entry (its coupon's code is read from there)", () => {
    const picked = pickPublicWindow(only(WIDE()), "es", NOW);
    expect(picked?.entry.setting.couponCode).toBe("BIENVENIDA10");
    expect(picked?.reply.kind).toBe("capture");
    // The route's own answer is the same reply.
    expect(decidePublicPromo(only(WIDE()), "es", NOW)).toEqual(picked!.reply);
  });

  test("is nothing when nothing shows, and for anything that is not a snapshot", () => {
    expect(pickPublicWindow({ windows: [] }, "es", NOW)).toBeNull();
    expect(
      pickPublicWindow(only(WIDE({ enabled: false })), "es", NOW),
    ).toBeNull();
    expect(
      pickPublicWindow(null as unknown as PromoSnapshot, "es", NOW),
    ).toBeNull();
  });
});
