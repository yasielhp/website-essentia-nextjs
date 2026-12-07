import { describe, expect, test } from "bun:test";
import { defaultPromoModal, type PromoModal } from "./schema";
import {
  overlappingWindow,
  parsePromoWindowId,
  rangesOverlap,
  windowFromRow,
  windowToRow,
  type PromoWindowRow,
} from "./windows";

/**
 * The welcome windows as rows: what a row of `promo_windows` reads as (always
 * through the schema, never trusted), what a save writes of a window, and the
 * one rule between windows that are on, that they never share a moment. That
 * rule is held to the database's own constraint in
 * `promo-windows-migration.test.ts`; here it is its edges in plain values.
 */

const text = (over: Record<string, string> = {}) => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online.",
  button: "Reservar",
  url: "",
  ...over,
});

/** A row as PostgREST answers it: the instants with their zone, not `toISOString`. */
const row = (over: Partial<PromoWindowRow> = {}): PromoWindowRow => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Diciembre",
  enabled: true,
  coupon_code: "BIENVENIDA10",
  delay_seconds: 5,
  starts_at: "2026-12-01T00:00:00+00:00",
  ends_at: "2026-12-31T23:59:59.999+00:00",
  content: { es: text(), en: text({ title: "10 % off", button: "Book" }) },
  created_by: null,
  created_at: "2026-11-29T10:00:00+00:00",
  updated_by: null,
  updated_at: "2026-11-29T10:00:00+00:00",
  ...over,
});

const window = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Diciembre",
  enabled: true,
  couponCode: "BIENVENIDA10",
  startsAt: "2026-12-01T00:00:00.000Z",
  endsAt: "2026-12-31T23:59:59.999Z",
  content: { es: text(), en: text({ title: "10 % off", button: "Book" }) },
  ...over,
});

describe("what a row reads as", () => {
  test("its columns, through the schema: the instants in UTC with milliseconds", () => {
    expect(windowFromRow(row())).toEqual(window());
  });

  test("the schema's own reading: the name trimmed, the code in capitals, an address never written is none", () => {
    const read = windowFromRow(
      row({
        name: "  Diciembre  ",
        coupon_code: "BIENVENIDA10",
        content: {
          es: { eyebrow: "", title: "Hola", body: "", button: "Reservar" },
          en: { eyebrow: "", title: "Hi", body: "", button: "Book" },
        },
      }),
    );
    expect(read?.name).toBe("Diciembre");
    expect(read?.content.es.url).toBe("");
    expect(read?.content.en.url).toBe("");
  });

  test("only the window's columns are read: the id and the bookkeeping play no part", () => {
    const { id, created_by, created_at, updated_by, updated_at, ...fields } =
      row();
    void [id, created_by, created_at, updated_by, updated_at];
    expect(windowFromRow(fields)).toEqual(window());
  });

  test.each([
    [
      "markup in a text",
      { content: { es: text({ title: "<b>" }), en: text() } },
    ],
    [
      "a key the schema does not know",
      { content: { es: { ...text(), x: 1 }, en: text() } },
    ],
    ["a language missing", { content: { es: text() } }],
    ["content that is not an object", { content: "x" }],
    [
      "a switch that is not a boolean",
      { enabled: "true" as unknown as boolean },
    ],
    ["a delay out of range", { delay_seconds: 61 }],
    ["a blank name", { name: "   " }],
    ["an end before the start", { ends_at: "2026-11-01T00:00:00+00:00" }],
    ["a code that is not one", { coupon_code: "no vale" }],
  ])("a row with %s is not a window: null", (_, over) => {
    expect(windowFromRow(row(over as Partial<PromoWindowRow>))).toBeNull();
  });

  test("nothing at all is not a window, and nothing throws", () => {
    expect(windowFromRow(null)).toBeNull();
    expect(windowFromRow(undefined)).toBeNull();
    expect(windowFromRow({})).toBeNull();
    expect(windowFromRow("x" as never)).toBeNull();
  });
});

describe("what a save writes", () => {
  test("the window's columns, and not the id or who and when", () => {
    expect(windowToRow(window())).toEqual({
      name: "Diciembre",
      enabled: true,
      coupon_code: "BIENVENIDA10",
      delay_seconds: 5,
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T23:59:59.999Z",
      // A button window is written exactly as it always was.
      content: {
        es: {
          eyebrow: window().content.es.eyebrow,
          title: window().content.es.title,
          body: window().content.es.body,
          button: window().content.es.button,
          url: window().content.es.url,
        },
        en: {
          eyebrow: window().content.en.eyebrow,
          title: window().content.en.title,
          body: window().content.en.body,
          button: window().content.en.button,
          url: window().content.en.url,
        },
      },
    });
  });

  test("a button window is written without a kind, a top line or a small print, even if the window in hand still holds them (it was a capture window a minute ago): the row keeps the shape the live site reads", () => {
    const stale = window({
      content: {
        es: text({ topLine: "Antes", fineprint: "Antes" }),
        en: text({ topLine: "Before", fineprint: "Before" }),
      },
    });
    const written = windowToRow(stale).content;
    expect(Object.keys(written).sort()).toEqual(["en", "es"]);
    for (const locale of ["es", "en"] as const) {
      expect(Object.keys(written[locale]).sort()).toEqual([
        "body",
        "button",
        "eyebrow",
        "title",
        "url",
      ]);
    }
    // Explicitly a button, the same.
    expect(
      Object.keys(
        windowToRow(
          window({ content: { kind: "button", es: text(), en: text() } }),
        ).content,
      ).sort(),
    ).toEqual(["en", "es"]);
  });

  test("a capture window is written with its kind and its two lines, and reads back as the window it was (saving it never turns it into a button)", () => {
    const capture = window({
      content: {
        kind: "capture",
        es: text({
          topLine: "Bienvenida a Essentia",
          fineprint: "Válido en sesiones individuales.",
        }),
        en: text({ topLine: "Welcome", fineprint: "Valid." }),
      },
    });
    const written = windowToRow(capture).content;
    expect(written.kind).toBe("capture");
    expect(written.es.topLine).toBe("Bienvenida a Essentia");
    expect(written.en.fineprint).toBe("Valid.");
    expect(windowFromRow(windowToRow(capture))).toEqual(capture);
  });

  test("a row of a capture window read as it comes from the database", () => {
    const read = windowFromRow(
      row({
        content: {
          kind: "capture",
          es: text({ topLine: "Hola", fineprint: "Pequeña" }),
          en: text(),
        },
      }),
    );
    expect(read?.content.kind).toBe("capture");
    expect(read?.content.es.topLine).toBe("Hola");
    // An older language has none: absent, read as empty by whoever draws it.
    expect(read?.content.en.topLine).toBeUndefined();
  });

  test("reads back as the window it was", () => {
    const w = window({ couponCode: null, startsAt: null, endsAt: null });
    expect(windowFromRow(windowToRow(w))).toEqual(w);
  });

  test("its texts are copies: a change to the row is not a change to the window", () => {
    const w = window();
    const written = windowToRow(w);
    written.content.es.title = "changed";
    expect(w.content.es.title).toBe("10 % en tu primera sesión");
  });
});

describe("two windows share a moment", () => {
  const span = (startsAt: string | null, endsAt: string | null) => ({
    startsAt,
    endsAt,
  });

  test("both ends are inclusive: ending at an instant and starting at it is sharing it", () => {
    expect(
      rangesOverlap(
        span("2026-12-01T00:00:00.000Z", "2026-12-10T12:00:00.000Z"),
        span("2026-12-10T12:00:00.000Z", "2026-12-20T00:00:00.000Z"),
      ),
    ).toBe(true);
  });

  test("one millisecond apart is not, which is how the form's days meet", () => {
    expect(
      rangesOverlap(
        span("2026-12-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z"),
        span("2027-01-01T00:00:00.000Z", "2027-01-31T23:59:59.999Z"),
      ),
    ).toBe(false);
  });

  test("an open bound is unbounded: no dates at all share every moment", () => {
    const always = span(null, null);
    expect(rangesOverlap(always, always)).toBe(true);
    expect(
      rangesOverlap(
        always,
        span("2099-01-01T00:00:00Z", "2099-01-02T00:00:00Z"),
      ),
    ).toBe(true);
    expect(
      rangesOverlap(
        span(null, "2026-01-01T00:00:00Z"),
        span("2025-06-01T00:00:00Z", null),
      ),
    ).toBe(true);
    expect(
      rangesOverlap(
        span(null, "2026-01-01T00:00:00Z"),
        span("2026-01-01T00:00:00.001Z", null),
      ),
    ).toBe(false);
  });

  test("the zone is read: the same instant written two ways is one instant", () => {
    expect(
      rangesOverlap(
        span("2026-12-01T00:00:00Z", "2026-12-10T12:00:00Z"),
        span("2026-12-10T13:00:00+01:00", null),
      ),
    ).toBe(true);
    expect(
      rangesOverlap(
        span("2026-12-01T00:00:00Z", "2026-12-10T12:00:00Z"),
        span("2026-12-10T13:00:00.001+01:00", null),
      ),
    ).toBe(false);
  });

  test("it is symmetric", () => {
    const a = span("2026-12-01T00:00:00Z", "2026-12-15T00:00:00Z");
    const b = span("2026-12-10T00:00:00Z", "2026-12-20T00:00:00Z");
    const c = span("2027-01-01T00:00:00Z", null);
    for (const [x, y] of [
      [a, b],
      [a, c],
      [b, c],
    ] as const) {
      expect(rangesOverlap(x, y)).toBe(rangesOverlap(y, x));
    }
  });

  test("a bound that is not an instant reads as OPEN: unknown counts as 'it may reach yours'", () => {
    const later = span("2030-01-01T00:00:00Z", "2030-01-02T00:00:00Z");
    expect(rangesOverlap(span("2020-01-01T00:00:00Z", "garbage"), later)).toBe(
      true,
    );
    const earlier = span("2010-01-01T00:00:00Z", "2010-01-02T00:00:00Z");
    expect(
      rangesOverlap(earlier, span("nonsense", "2020-01-01T00:00:00Z")),
    ).toBe(true);
  });
});

describe("the first window it clashes with", () => {
  const others = [
    { id: "a", startsAt: null, endsAt: "2026-11-30T23:59:59.999Z" },
    {
      id: "b",
      startsAt: "2026-12-05T00:00:00.000Z",
      endsAt: "2026-12-06T00:00:00.000Z",
    },
    { id: "c", startsAt: "2026-12-20T00:00:00.000Z", endsAt: null },
  ];

  test("is the first in the order given that shares a moment", () => {
    expect(
      overlappingWindow(
        {
          startsAt: "2026-12-01T00:00:00.000Z",
          endsAt: "2026-12-31T23:59:59.999Z",
        },
        others,
      )?.id,
    ).toBe("b");
    expect(
      overlappingWindow({ startsAt: null, endsAt: null }, others)?.id,
    ).toBe("a");
  });

  test("is null when none does, and when there are none", () => {
    expect(
      overlappingWindow(
        {
          startsAt: "2026-12-07T00:00:00.000Z",
          endsAt: "2026-12-19T23:59:59.999Z",
        },
        others,
      ),
    ).toBeNull();
    expect(overlappingWindow({ startsAt: null, endsAt: null }, [])).toBeNull();
  });
});

describe("a window's id", () => {
  test("is a uuid, in lower case", () => {
    expect(parsePromoWindowId("11111111-1111-4111-8111-11111111ABCD")).toBe(
      "11111111-1111-4111-8111-11111111abcd",
    );
  });

  test.each([
    [""],
    ["1"],
    ["11111111-1111-4111-8111-111111111111 or 1=1"],
    ["00000000-0000-0000-0000-000000000000"],
    [null],
    [undefined],
    [42],
    [{}],
  ])("%p names no row", (raw) => {
    expect(parsePromoWindowId(raw)).toBeNull();
  });
});
