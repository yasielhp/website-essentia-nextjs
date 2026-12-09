import { describe, expect, test } from "bun:test";
import { createTranslator } from "next-intl";
import en from "../../../../../messages/en/dashboard.json";
import es from "../../../../../messages/es/dashboard.json";
import {
  PAY_LINK_NOTICES,
  canaryClock,
  dayLabel,
  draftWithPayLink,
  nameInSentence,
  payLinkValues,
  readPayLinkReply,
  type MadeLink,
  type PayLinkReply,
} from "./pay-link";
import type { PayableBooking } from "./payable-bookings";

const BOOKING: PayableBooking = {
  id: "b1",
  serviceId: "manual-therapies",
  serviceTitle: "Manual Therapies",
  date: "2026-12-12",
  time: "10:00",
  startsAt: Date.parse("2026-12-12T10:00:00Z"),
};

const LINK_ES: MadeLink = {
  url: "https://www.example.test/es/pagar/abc123",
  locale: "es",
  // Winter: the Canaries are on UTC.
  expiresAt: "2026-12-11T14:30:00.000Z",
};
const LINK_EN: MadeLink = {
  url: "https://www.example.test/pay/abc123",
  locale: "en",
  expiresAt: "2026-12-11T14:30:00.000Z",
};

describe("reading the action's answer", () => {
  const ok = (over: Record<string, unknown> = {}): PayLinkReply =>
    ({
      ok: true,
      bookingId: "b1",
      url: "https://www.example.test/es/pagar/abc123",
      locale: "es",
      expiresAt: "2026-12-11T14:30:00.000Z",
      ...over,
    }) as PayLinkReply;

  test("a link that was made gives its address, its language and its deadline", () => {
    expect(readPayLinkReply(ok())).toEqual({ ok: true, link: LINK_ES });
    expect(readPayLinkReply(ok({ locale: "en", url: LINK_EN.url }))).toEqual({
      ok: true,
      link: LINK_EN,
    });
  });

  test("the server's own address is accepted even without a dot in its host (a local or preview address)", () => {
    const read = readPayLinkReply(
      ok({ url: "http://localhost:3000/es/pagar/x" }),
    );
    expect(read.ok).toBe(true);
  });

  test("every refusal becomes its own notice", () => {
    for (const error of [
      "session",
      "invalid",
      "not_found",
      "forbidden",
      "failed",
      "not_open",
      "already_paid",
      "not_desk",
      "not_centre",
      "no_tier",
      "past",
    ] as const) {
      expect(readPayLinkReply({ ok: false, error })).toEqual({
        ok: false,
        notice: error,
      });
    }
  });

  test("a code the screen does not know is «could not be made»", () => {
    expect(
      readPayLinkReply({
        ok: false,
        error: "brand_new",
      } as unknown as PayLinkReply),
    ).toEqual({ ok: false, notice: "failed" });
  });

  test("an ok answer with no usable address or date inserts nothing", () => {
    for (const bad of [
      { url: "" },
      { url: "   " },
      { url: "javascript:alert(1)" },
      { url: "not an address" },
      { url: null },
      { expiresAt: "" },
      { expiresAt: "tomorrow" },
    ]) {
      expect(readPayLinkReply(ok(bad))).toEqual({
        ok: false,
        notice: "failed",
      });
    }
  });

  test("a language that is not Spanish is English", () => {
    const read = readPayLinkReply(ok({ locale: "fr" }));
    expect(read.ok && read.link.locale).toBe("en");
  });

  test("every notice is on the list the copy test reads, once", () => {
    expect(new Set(PAY_LINK_NOTICES).size).toBe(PAY_LINK_NOTICES.length);
    expect(PAY_LINK_NOTICES).toContain("unknown");
  });
});

describe("days and hours in the client's words", () => {
  test("a plain date, in each language", () => {
    const day = new Date(Date.UTC(2026, 11, 12));
    expect(dayLabel(day, "es", "UTC")).toBe("sábado 12 de diciembre");
    expect(dayLabel(day, "en", "UTC")).toBe("Saturday 12 December");
  });

  test("an instant is read on the Canary clock, winter and summer", () => {
    // Winter: UTC+0, 23:30 on Saturday is still Saturday.
    expect(
      dayLabel(new Date("2026-12-12T23:30:00Z"), "es", "Atlantic/Canary"),
    ).toBe("sábado 12 de diciembre");
    // Summer: UTC+1, 23:30 UTC on Saturday is 00:30 on Sunday there.
    expect(
      dayLabel(new Date("2026-07-11T23:30:00Z"), "es", "Atlantic/Canary"),
    ).toBe("domingo 12 de julio");
    expect(
      dayLabel(new Date("2026-07-11T23:30:00Z"), "en", "Atlantic/Canary"),
    ).toBe("Sunday 12 July");
  });

  test("the hour is the Canary wall clock, with the summer hour", () => {
    expect(canaryClock(new Date("2026-12-11T14:30:00Z"))).toBe("14:30");
    expect(canaryClock(new Date("2026-07-11T14:30:00Z"))).toBe("15:30");
    expect(canaryClock(new Date("2026-07-11T23:05:00Z"))).toBe("00:05");
    expect(canaryClock(new Date("2026-12-11T00:00:00Z"))).toBe("00:00");
  });

  test("a Spanish name is lower-cased inside the sentence, unless it begins with an acronym", () => {
    expect(nameInSentence("Terapias manuales", "es")).toBe("terapias manuales");
    expect(nameInSentence("Faciales terapéuticos", "es")).toBe(
      "faciales terapéuticos",
    );
    expect(nameInSentence("IV Therapy", "es")).toBe("IV Therapy");
    expect(nameInSentence("Terapia IV", "es")).toBe("terapia IV");
    expect(nameInSentence("Manual Therapies", "en")).toBe("Manual Therapies");
    expect(nameInSentence("", "es")).toBe("");
  });
});

describe("the values of the client's text", () => {
  test("in Spanish for a Spanish-speaking client, read in the Canaries", () => {
    expect(payLinkValues(BOOKING, LINK_ES)).toEqual({
      treatment: "terapias manuales",
      day: "sábado 12 de diciembre",
      time: "10:00",
      url: LINK_ES.url,
      until_day: "viernes 11 de diciembre",
      until_time: "14:30",
    });
  });

  test("in English for an English-speaking one, the treatment in English too", () => {
    expect(payLinkValues(BOOKING, LINK_EN)).toEqual({
      treatment: "Manual Therapies",
      day: "Saturday 12 December",
      time: "10:00",
      url: LINK_EN.url,
      until_day: "Friday 11 December",
      until_time: "14:30",
    });
  });

  test("a deadline in summer is on the summer clock, and may fall on the next day there", () => {
    const summer: PayableBooking = {
      ...BOOKING,
      date: "2026-07-12",
      time: "18:00",
    };
    const values = payLinkValues(summer, {
      ...LINK_ES,
      expiresAt: "2026-07-11T23:30:00.000Z",
    });
    expect(values.day).toBe("domingo 12 de julio");
    expect(values.until_day).toBe("domingo 12 de julio");
    expect(values.until_time).toBe("00:30");
  });

  test("a treatment nobody declared is printed as it was written", () => {
    const odd: PayableBooking = {
      ...BOOKING,
      serviceId: null,
      serviceTitle: "Masaje a medida",
    };
    expect(payLinkValues(odd, LINK_EN).treatment).toBe("Masaje a medida");
  });
});

describe("the text that goes into the draft, from the copy files", () => {
  const translator = (
    dashboard: "es" | "en",
    namespaceLocale: "es" | "en" = dashboard,
  ) =>
    createTranslator({
      locale: namespaceLocale,
      messages: { dashboard: dashboard === "es" ? es : en },
      namespace: "dashboard.whatsappInbox",
    });

  test("Spanish, whichever language the dashboard is in", () => {
    const expected =
      "Hola, aquí tienes el enlace para pagar tu reserva de terapias manuales del sábado 12 de diciembre a las 10:00: https://www.example.test/es/pagar/abc123\nEl enlace es válido hasta el viernes 11 de diciembre a las 14:30.";
    for (const dashboard of ["es", "en"] as const) {
      expect(
        translator(dashboard)(
          "reply.payLink.text.es",
          payLinkValues(BOOKING, LINK_ES),
        ),
      ).toBe(expected);
    }
  });

  test("English, whichever language the dashboard is in", () => {
    const expected =
      "Hi, here is the link to pay for your Manual Therapies booking on Saturday 12 December at 10:00: https://www.example.test/pay/abc123\nThe link is valid until Friday 11 December at 14:30.";
    for (const dashboard of ["es", "en"] as const) {
      expect(
        translator(dashboard)(
          "reply.payLink.text.en",
          payLinkValues(BOOKING, LINK_EN),
        ),
      ).toBe(expected);
    }
  });

  test("an address with characters a message format treats as its own comes out as it is", () => {
    const url = "https://www.example.test/es/pagar/a{b}c'd?x=1&y=2";
    const text = translator("es")(
      "reply.payLink.text.es",
      payLinkValues(BOOKING, { ...LINK_ES, url }),
    );
    expect(text).toContain(`: ${url}\n`);
  });
});

describe("putting the text in the draft", () => {
  const TEXT =
    "Hola, aquí tienes el enlace: https://a.test/x\nVálido hasta mañana.";

  test("an empty draft becomes the text", () => {
    expect(draftWithPayLink("", TEXT)).toBe(TEXT);
    expect(draftWithPayLink("  \n ", TEXT)).toBe(TEXT);
  });

  test("what was typed is kept and the text follows it on a paragraph of its own", () => {
    expect(draftWithPayLink("Hola Ana, ya está tu reserva.", TEXT)).toBe(
      `Hola Ana, ya está tu reserva.\n\n${TEXT}`,
    );
    expect(draftWithPayLink("Una línea\n", TEXT)).toBe(`Una línea\n\n${TEXT}`);
    expect(draftWithPayLink("Una línea\n\n", TEXT)).toBe(
      `Una línea\n\n${TEXT}`,
    );
  });

  test("a second link goes after the first, nothing is overwritten", () => {
    const once = draftWithPayLink("", TEXT);
    const twice = draftWithPayLink(once, "OTRO");
    expect(twice).toBe(`${TEXT}\n\nOTRO`);
    expect(twice.startsWith(TEXT)).toBe(true);
  });
});
