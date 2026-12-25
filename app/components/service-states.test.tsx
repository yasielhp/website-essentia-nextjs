import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import esBonus from "../../messages/es/bonus.json";
import esBooking from "../../messages/es/booking.json";
import esCommon from "../../messages/es/common.json";
import esFooter from "../../messages/es/footer.json";
import esGifts from "../../messages/es/gifts.json";
import esHeader from "../../messages/es/header.json";
import esMedicine from "../../messages/es/medicine.json";
import esNav from "../../messages/es/nav.json";
import esWellness from "../../messages/es/wellness.json";
import enBonus from "../../messages/en/bonus.json";
import enBooking from "../../messages/en/booking.json";
import enCommon from "../../messages/en/common.json";
import enFooter from "../../messages/en/footer.json";
import enGifts from "../../messages/en/gifts.json";
import enHeader from "../../messages/en/header.json";
import enMedicine from "../../messages/en/medicine.json";
import enNav from "../../messages/en/nav.json";
import enWellness from "../../messages/en/wellness.json";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import {
  ALL_SERVICES_ON,
  type ServiceId,
  type ServiceStates,
} from "@/lib/services/state";

// The components are drawn without a mounted app: the router's hooks are
// replaced and the real module put back afterwards (`mock.module` is
// process-wide).
const realNavigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
});

const { ServiceStatesProvider } = await import("./service-states");
const { Footer } = await import("./footer");
const { Header } = await import("./header");
const { default: TreatmentSection } =
  await import("./sections/wellness/treatment/treatment-section");
const { treatments } = await import("./sections/wellness/treatment/data");
const { ServiceDetailView } =
  await import("./sections/wellness/treatment/service-detail-view");
const { default: MedicineCta } =
  await import("./sections/medicine/cta-section");
const { default: MedicineTreatments } =
  await import("./sections/medicine/treatments-section");
const { default: WellnessProtocols } =
  await import("./sections/wellness/protocols-section");
const { ServiceStep } = await import("./sections/booking/steps/service-step");

/**
 * What the public site DRAWS for each state of a service's two switches
 * (`app/lib/services/state.ts`), in both languages: the components are
 * rendered on the server, as the pages render them, with the states handed in
 * the way the site's layout hands them (`ServiceStatesProvider`) or as the
 * prop their page passes. A translation key that is missing throws, so every
 * word drawn here exists in both languages.
 *
 * What the PAGES do (404, what they pass down) is read from their source in
 * `app/lib/services/site-surfaces.test.ts`.
 */

type Locale = "es" | "en";

const MESSAGES = {
  es: {
    bonus: esBonus,
    booking: esBooking,
    common: esCommon,
    footer: esFooter,
    gifts: esGifts,
    header: esHeader,
    medicine: esMedicine,
    nav: esNav,
    wellness: esWellness,
  },
  en: {
    bonus: enBonus,
    booking: enBooking,
    common: enCommon,
    footer: enFooter,
    gifts: enGifts,
    header: enHeader,
    medicine: enMedicine,
    nav: enNav,
    wellness: enWellness,
  },
};

const NOTE = {
  es: "Ahora mismo no se puede reservar online.",
  en: "Online booking is not available right now.",
};

const ON = { active: true, visible: true };
const NOT_BOOKABLE = { active: false, visible: true };
const HIDDEN = { active: true, visible: false };

const states = (over: Partial<ServiceStates> = {}): ServiceStates => ({
  ...ALL_SERVICES_ON,
  ...over,
});

const render = (
  node: ReactNode,
  locale: Locale = "es",
  given: ServiceStates = ALL_SERVICES_ON,
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={MESSAGES[locale]}
      // A key missing in either language fails the test that draws it.
      onError={(error) => {
        throw error;
      }}
    >
      <ServiceStatesProvider states={given}>{node}</ServiceStatesProvider>
    </NextIntlClientProvider>,
  );

const count = (html: string, piece: string) => html.split(piece).length - 1;
/** Every `href` of the markup, as written. */
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);

const LOCALES: Locale[] = ["es", "en"];

describe("the note is the owner's sentence, in both languages", () => {
  test("«Ahora mismo no se puede reservar online.» / “Online booking is not available right now.”", () => {
    expect(esCommon.noOnlineBooking).toBe(NOTE.es);
    expect(enCommon.noOnlineBooking).toBe(NOTE.en);
  });
});

describe("a service's list of treatments", () => {
  const FAMILIES: [ServiceId, readonly { id: string }[], string][] = [
    ["manual-therapies", manualTherapyTreatments, "/wellness/manual-therapies"],
    ["facial-therapies", facialTreatments, "/wellness/facial-therapies"],
    ["intravenous-therapy", ivProtocols, "/medicine/intravenous-therapy"],
  ];

  for (const [slug, list, route] of FAMILIES) {
    for (const locale of LOCALES) {
      test(`${slug} (${locale}): bookable, every card books its own treatment and nothing says otherwise`, () => {
        const html = render(
          <TreatmentSection data={treatments[slug]!} />,
          locale,
        );
        const booking = hrefs(html).filter((href) =>
          href.startsWith("/booking"),
        );
        expect(booking).toEqual(
          list.map((t) => `/booking?service=${slug}&amp;treatment=${t.id}`),
        );
        expect(html).not.toContain(NOTE[locale]);
      });

      test(`${slug} (${locale}): on the site but not bookable online, no card links to the booking form, each keeps its page, and one line says why`, () => {
        const html = render(
          <TreatmentSection data={treatments[slug]!} bookable={false} />,
          locale,
        );
        expect(hrefs(html).filter((href) => href.includes("booking"))).toEqual(
          [],
        );
        expect(hrefs(html).filter((href) => href.includes("reserva"))).toEqual(
          [],
        );
        // Every card is still there, with the link to its own page.
        expect(
          hrefs(html).filter((href) => href.startsWith(`${route}/`)),
        ).toEqual(list.map((t) => `${route}/${t.id}`));
        // Once, over the cards: not on every one of them.
        expect(count(html, NOTE[locale])).toBe(1);
        expect(html).toContain('role="note"');
      });
    }
  }

  test("a treatment hidden for its own session type stays hidden either way", () => {
    const html = render(
      <TreatmentSection
        data={treatments["manual-therapies"]!}
        hiddenIds={["espira"]}
        bookable={false}
      />,
    );
    expect(html).not.toContain("/wellness/manual-therapies/espira");
    expect(count(html, NOTE.es)).toBe(1);
  });
});

describe("the page of one treatment", () => {
  const manual = manualTherapyTreatments[0]!;
  const BOOK = `/booking?service=manual-therapies&treatment=${manual.id}`;
  const view = (bookingHref: string | null, locale: Locale) =>
    render(
      <ServiceDetailView
        service={manual}
        bookingHref={bookingHref}
        backHref="/wellness/manual-therapies#treatments"
        bonusFamily="manual-therapies"
        metaLine="60 min"
      />,
      locale,
    );

  for (const locale of LOCALES) {
    test(`(${locale}) bookable: the hero and the closing call both book it`, () => {
      const html = view(BOOK, locale);
      expect(
        hrefs(html).filter((href) => href.startsWith("/booking")),
      ).toHaveLength(2);
      expect(html).not.toContain(NOTE[locale]);
    });

    test(`(${locale}) not bookable online: no booking link anywhere, the line where each call to book was, and the way back to the list stays`, () => {
      const html = view(null, locale);
      expect(hrefs(html).filter((href) => href.includes("booking"))).toEqual(
        [],
      );
      // In the hero, where the main button was, and in the closing call,
      // where the line invited to book online.
      expect(count(html, NOTE[locale])).toBe(2);
      expect(html).not.toContain(
        MESSAGES[locale].wellness.treatments.serviceDetail.bookSession,
      );
      expect(hrefs(html)).toContain("/wellness/manual-therapies#treatments");
    });
  }

  // The hero's calls (owner's decision, 2026-12-25): booking and giving. «Más
  // información» only scrolled down the same page, and is gone.
  const hero = (locale: Locale, gift?: { giftsShown: boolean }) => {
    const html = render(
      <ServiceDetailView
        service={manual}
        bookingHref={BOOK}
        backHref="/wellness/manual-therapies#treatments"
        gift={
          gift && {
            ...gift,
            choice: { serviceId: "manual-therapies", slug: manual.id },
          }
        }
      />,
      locale,
    );
    // The markup writes the `&` of an address as `&amp;`.
    return html.slice(0, html.indexOf('id="details"')).replaceAll("&amp;", "&");
  };
  const MORE: Record<Locale, string> = {
    es: "Más información",
    en: "Learn more",
  };

  for (const locale of LOCALES) {
    const words = (locale === "es" ? esGifts : enGifts).button.treatment;

    test(`(${locale}) the hero books and gives the treatment, in that order, and has no «${MORE[locale]}»`, () => {
      const html = hero(locale, { giftsShown: true });
      expect(hrefs(html)).toEqual([
        BOOK,
        `${locale === "es" ? "/es/regalos" : "/gifts"}?service=manual-therapies&treatment=${manual.id}`,
      ]);
      expect(html).toContain(words);
      expect(html).not.toContain(MORE[locale]);
      expect(html).not.toContain("<button");
    });

    test(`(${locale}) one that is not given (the drips, or the gifts off) only books`, () => {
      for (const gift of [undefined, { giftsShown: false }]) {
        const html = hero(locale, gift);
        expect(hrefs(html)).toEqual([BOOK]);
        expect(html).not.toContain(words);
        expect(html).not.toContain(MORE[locale]);
      }
    });
  }

  // Essentia Signature presents itself as an experience in three stages: its
  // own headings and its closing line. The common page keeps the common ones.
  for (const locale of LOCALES) {
    test(`(${locale}) Essentia Signature has its own headings, its three stages in order and its seal; another treatment has none of them`, () => {
      const messages = MESSAGES[locale].wellness.treatments.serviceDetail;
      const words = messages["essentia-signature"];
      const page = (id: string) =>
        render(
          <ServiceDetailView
            service={manualTherapyTreatments.find((s) => s.id === id)!}
            bookingHref={BOOK}
            backHref="/wellness/manual-therapies#treatments"
          />,
          locale,
        );
      const html = page("essentia-signature");
      const order = [
        `${words.aboutHeading}</h2>`,
        `${words.closing}</strong>`,
        `${words.highlightsHeading}</h2>`,
        ...Object.values(words.highlights).map(({ title }) => `${title}</h3>`),
        `${words.seal.label}:</strong> ${words.seal.text}`,
      ].map((text) => html.replaceAll("<!-- -->", "").indexOf(text));
      expect(order.every((at) => at > -1)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(html).not.toContain(`${messages.aboutHeading}</h2>`);

      const other = page("espira");
      expect(other).toContain(`${messages.aboutHeading}</h2>`);
      expect(other).not.toContain(words.highlightsHeading);
      expect(other).not.toContain(words.seal.label);
    });
  }

  test("and no voucher is offered: the plans are not even read while it cannot be booked", () => {
    const source = readFileSync(
      join(
        import.meta.dir,
        "sections/wellness/treatment/service-detail-view.tsx",
      ),
      "utf8",
    );
    expect(source).toContain(
      "const family = bookingHref ? bonusFamily : undefined;",
    );
    expect(source).toContain("useBonusPlans(service.title, Boolean(family))");
    expect(source).toMatch(
      /\{family && <BonusOffer plans=\{plans\} family=\{family\}/,
    );
    // The offer is drawn from nothing but that.
    expect(count(source, "<BonusOffer")).toBe(1);
  });
});

describe("the closing call of Medicine books IV therapy", () => {
  const IV_LINK = "/booking?service=intravenous-therapy";

  for (const locale of LOCALES) {
    test(`(${locale}) on offer: it links to the form, with IV therapy chosen`, () => {
      const html = render(<MedicineCta />, locale);
      expect(hrefs(html)).toContain(IV_LINK);
      expect(html).not.toContain(NOTE[locale]);
      expect(html).toContain(MESSAGES[locale].medicine.cta.body);
    });

    for (const [name, state] of [
      ["not bookable", NOT_BOOKABLE],
      ["off the site", HIDDEN],
    ] as const) {
      test(`(${locale}) ${name}: the booking link is gone, the line says so, and talking to the centre is what is left`, () => {
        const html = render(
          <MedicineCta />,
          locale,
          states({ "intravenous-therapy": state }),
        );
        expect(hrefs(html).filter((href) => href.includes("booking"))).toEqual(
          [],
        );
        expect(count(html, NOTE[locale])).toBe(1);
        // The line that invited to book online is not said beside it.
        expect(html).not.toContain(MESSAGES[locale].medicine.cta.body);
        expect(html).toContain(MESSAGES[locale].medicine.cta.ctaContact);
      });
    }
  }

  test("another service being off does not touch it", () => {
    const html = render(
      <MedicineCta />,
      "es",
      states({ "manual-therapies": HIDDEN, "facial-therapies": NOT_BOOKABLE }),
    );
    expect(hrefs(html)).toContain(IV_LINK);
  });
});

describe("the cards of the Wellness and Medicine pages", () => {
  test("Wellness: a service off the site has no card; the other, and what is still coming, stay", () => {
    const all = render(<WellnessProtocols />);
    expect(hrefs(all)).toEqual([
      "/wellness/manual-therapies",
      "/wellness/facial-therapies",
    ]);
    const html = render(
      <WellnessProtocols />,
      "es",
      states({ "manual-therapies": HIDDEN }),
    );
    expect(hrefs(html)).toEqual(["/wellness/facial-therapies"]);
    // The "coming soon" cards are not services with a switch.
    expect(count(html, esCommon.comingSoon)).toBe(
      count(all, esCommon.comingSoon),
    );
    expect(count(all, esCommon.comingSoon)).toBeGreaterThan(0);
  });

  test("Wellness: both off the site leaves the row of what is coming, and no empty grid", () => {
    const html = render(
      <WellnessProtocols />,
      "en",
      states({ "manual-therapies": HIDDEN, "facial-therapies": HIDDEN }),
    );
    expect(hrefs(html)).toEqual([]);
    expect(html).toContain(enCommon.comingSoon);
  });

  test("a service that only cannot be booked keeps its card: its page exists", () => {
    const html = render(
      <WellnessProtocols />,
      "es",
      states({ "manual-therapies": NOT_BOOKABLE }),
    );
    expect(hrefs(html)).toContain("/wellness/manual-therapies");
    expect(
      hrefs(
        render(
          <MedicineTreatments />,
          "es",
          states({ "intravenous-therapy": NOT_BOOKABLE }),
        ),
      ),
    ).toEqual(["/medicine/intravenous-therapy"]);
  });

  test("Medicine: its one service off the site leaves no card and no heading over nothing", () => {
    expect(hrefs(render(<MedicineTreatments />))).toEqual([
      "/medicine/intravenous-therapy",
    ]);
    expect(
      render(
        <MedicineTreatments />,
        "es",
        states({ "intravenous-therapy": HIDDEN }),
      ),
    ).toBe("");
  });
});

describe("the menus", () => {
  const ROUTE: Record<Locale, Record<ServiceId, string>> = {
    en: {
      "manual-therapies": "/wellness/manual-therapies",
      "facial-therapies": "/wellness/facial-therapies",
      "intravenous-therapy": "/medicine/intravenous-therapy",
    },
    es: {
      "manual-therapies": "/es/bienestar/terapias-manuales",
      "facial-therapies": "/es/bienestar/terapias-faciales",
      "intravenous-therapy": "/es/medicina/terapia-intravenosa",
    },
  };
  const MENUS: [string, () => ReactNode][] = [
    ["the footer", () => <Footer />],
    ["the header", () => <Header />],
  ];

  for (const [name, menu] of MENUS) {
    for (const locale of LOCALES) {
      test(`${name} (${locale}): with everything on, each service is linked`, () => {
        const links = hrefs(render(menu(), locale));
        for (const route of Object.values(ROUTE[locale])) {
          expect(links).toContain(route);
        }
      });

      test(`${name} (${locale}): a service off the site is not linked; the others are`, () => {
        const links = hrefs(
          render(menu(), locale, states({ "manual-therapies": HIDDEN })),
        );
        expect(links).not.toContain(ROUTE[locale]["manual-therapies"]);
        expect(links).toContain(ROUTE[locale]["facial-therapies"]);
        expect(links).toContain(ROUTE[locale]["intravenous-therapy"]);
      });

      test(`${name} (${locale}): one that only cannot be booked stays in the menu`, () => {
        const links = hrefs(
          render(menu(), locale, states({ "manual-therapies": NOT_BOOKABLE })),
        );
        expect(links).toContain(ROUTE[locale]["manual-therapies"]);
      });
    }
  }

  test("the footer drops a section left with no page: a heading over nothing links nowhere", () => {
    const heading = `>${esNav.medicine}<`;
    expect(render(<Footer />)).toContain(heading);
    const html = render(
      <Footer />,
      "es",
      states({ "intravenous-therapy": HIDDEN }),
    );
    expect(html).not.toContain(heading);
    expect(hrefs(html)).not.toContain("/es/medicina/terapia-intravenosa");
    // The other sections are untouched.
    expect(html).toContain(`>${esNav.wellness}<`);
  });

  test("neither menu walks the full menu on its own any more: both ask for the one without the hidden services", () => {
    for (const file of ["header.tsx", "footer.tsx"]) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect(source).toContain("useSiteMenu()");
      expect(source).not.toMatch(/maiMenu\s*\.(map|slice|filter)\(/);
    }
  });
});

describe("the first step of the booking form", () => {
  const step = (locale: Locale, given: ServiceStates) =>
    render(<ServiceStep selected={null} onSelect={() => {}} />, locale, given);

  for (const locale of LOCALES) {
    test(`(${locale}) with a service on offer it asks which one`, () => {
      const html = step(locale, states({ "manual-therapies": HIDDEN }));
      expect(html).toContain(MESSAGES[locale].booking.serviceStep.label);
      expect(html).not.toContain(NOTE[locale]);
    });

    test(`(${locale}) with none on offer there is nothing to pick, and it says that online booking is not available`, () => {
      const html = step(
        locale,
        states({
          "manual-therapies": NOT_BOOKABLE,
          "facial-therapies": HIDDEN,
          "intravenous-therapy": { active: false, visible: false },
        }),
      );
      expect(html).toContain(NOTE[locale]);
      expect(html).not.toContain(MESSAGES[locale].booking.serviceStep.label);
      expect(html).toContain('role="status"');
    });
  }

  test("what it lists is the services on offer, from the states the layout read, and nothing it reads itself", () => {
    const source = readFileSync(
      join(import.meta.dir, "sections/booking/steps/service-step.tsx"),
      "utf8",
    );
    expect(source).toContain(
      "offeredServices(offeredServiceIds(useServiceStates()))",
    );
    expect(source).toContain("services.map((s) => ({");
    expect(source).not.toMatch(/bookableServices\.map\(/);
    expect(source).not.toMatch(/\.from\(|@\/lib\/insforge["']|@\/actions\//);
  });
});

describe("with no states handed in (a component on its own, or a read that failed)", () => {
  test("everything is drawn as it always was: every service on", () => {
    const bare = renderToStaticMarkup(
      <NextIntlClientProvider
        locale="en"
        timeZone="Atlantic/Canary"
        messages={MESSAGES.en}
      >
        <MedicineCta />
        <WellnessProtocols />
        <MedicineTreatments />
      </NextIntlClientProvider>,
    );
    expect(hrefs(bare)).toEqual([
      "/booking?service=intravenous-therapy",
      "/contact",
      "/wellness/manual-therapies",
      "/wellness/facial-therapies",
      "/medicine/intravenous-therapy",
    ]);
    expect(bare).not.toContain(NOTE.en);
    expect(ON).toEqual(ALL_SERVICES_ON["manual-therapies"]);
  });
});
