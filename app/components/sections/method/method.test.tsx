import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import esBonus from "../../../../messages/es/bonus.json";
import esCommon from "../../../../messages/es/common.json";
import esGifts from "../../../../messages/es/gifts.json";
import esMethod from "../../../../messages/es/method.json";
import esWellness from "../../../../messages/es/wellness.json";
import enBonus from "../../../../messages/en/bonus.json";
import enCommon from "../../../../messages/en/common.json";
import enGifts from "../../../../messages/en/gifts.json";
import enMethod from "../../../../messages/en/method.json";
import enWellness from "../../../../messages/en/wellness.json";
import {
  METHOD_TREATMENT_HREF,
  METHOD_TREATMENT_ID,
  METHOD_VIDEO_POSTER,
} from "@/constants/method";
import { ALL_SERVICES_ON, type ServiceStates } from "@/lib/services/state";
import type { PublicBonusPlan } from "@/types/bonus";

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

const { ServiceStatesProvider } = await import("@/components/service-states");
const { default: MethodBlock } = await import("../home/method-block");
const { MethodVideoView } = await import("./method-video");
const { MethodTreatmentContent, MethodTreatmentView } =
  await import("./method-treatment-view");

/**
 * What the method's two surfaces DRAW, in both languages: the home block and
 * the treatment's own page. They are rendered on the server, as the pages
 * render them. A translation key that is missing throws, so every word drawn
 * here exists in both languages. What the PAGE does (the dispatch, the 404s) is
 * read from its source in `method-copy.test.ts`.
 */

type Locale = "es" | "en";

const MESSAGES = {
  es: {
    bonus: esBonus,
    common: esCommon,
    gifts: esGifts,
    method: esMethod,
    wellness: esWellness,
  },
  en: {
    bonus: enBonus,
    common: enCommon,
    gifts: enGifts,
    method: enMethod,
    wellness: enWellness,
  },
};
const METHOD = { es: esMethod, en: enMethod };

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

const LOCALES: Locale[] = ["es", "en"];
/** Every `href` of the markup, as written. */
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);
const count = (html: string, piece: string) => html.split(piece).length - 1;
/** The markup's text, with entities undone, for matching sentences. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const PLANS: PublicBonusPlan[] = [
  {
    id: "plan-1",
    sessions: 5,
    priceEur: 450,
    validityDays: 90,
    tierLabel: "Drenaje Linfático Integrativo — Método Essentia",
  },
  {
    id: "plan-2",
    sessions: 10,
    priceEur: 800,
    validityDays: 150,
    tierLabel: "Drenaje Linfático Integrativo — Método Essentia",
  },
];
const SERVICE = {
  id: METHOD_TREATMENT_ID,
  title: "Drenaje Linfático Integrativo — Método Essentia",
};
const BOOKING = "/booking?service=manual-therapies&treatment=drenaje-linfatico";

describe("the home block", () => {
  for (const locale of LOCALES) {
    const m = METHOD[locale].block;

    test(`${locale}: the owner's words, in order, with the button to the treatment`, () => {
      const html = render(<MethodBlock />, locale);
      const plain = text(html);
      let at = -1;
      for (const piece of [m.title, m.subtitle, m.body, m.cta]) {
        const found = plain.indexOf(piece);
        expect(`${piece}: ${found > at}`).toBe(`${piece}: true`);
        at = found;
      }
      // «Método Essentia» is in bold, on a petroleum green background.
      expect(html).toMatch(new RegExp(`<strong[^>]*>${m.title}</strong>`));
      expect(html).toContain("bg-petroleum-700");
      // The button leads to the treatment's page, and to nothing else.
      expect(hrefs(html)).toEqual([METHOD_TREATMENT_HREF]);
      expect(METHOD_TREATMENT_HREF).toBe(
        "/wellness/manual-therapies/drenaje-linfatico",
      );
    });

    test(`${locale}: with no video it is the photo, and nothing of Vimeo is in the page`, () => {
      const html = render(<MethodBlock />, locale);
      expect(html).toContain(encodeURIComponent(METHOD_VIDEO_POSTER));
      expect(html.toLowerCase()).not.toContain("vimeo");
      expect(html).not.toContain("<iframe");
      expect(html).not.toContain("<button");
      expect(html).not.toContain("<script");
    });
  }

  test("it is offered while the service is on the site, bookable or not", () => {
    const notBookable = {
      ...ALL_SERVICES_ON,
      "manual-therapies": { active: false, visible: true },
    };
    expect(render(<MethodBlock />, "es", notBookable)).toContain(
      esMethod.block.cta,
    );
  });

  test("it draws nothing when its button would lead to a 404", () => {
    const offSite = {
      ...ALL_SERVICES_ON,
      "manual-therapies": { active: true, visible: false },
    };
    expect(render(<MethodBlock />, "es", offSite)).toBe("");
    // The treatment's own switch is read on the server: the page passes it.
    expect(render(<MethodBlock hidden />, "es")).toBe("");
    expect(render(<MethodBlock hidden={false} />, "es")).toContain(
      esMethod.block.cta,
    );
  });
});

describe("the video slot", () => {
  const SRC =
    "https://player.vimeo.com/video/1079094689?autoplay=1&badge=0&autopause=0&title=0&byline=0&portrait=0";

  for (const locale of LOCALES) {
    const m = METHOD[locale].block;

    test(`${locale}: with a video, the poster has a play button and Vimeo is not loaded`, () => {
      const html = render(
        <MethodVideoView src={SRC} started={false} onStart={() => {}} />,
        locale,
      );
      expect(html).toContain(`aria-label="${m.playVideo}"`);
      expect(html).toContain("<button");
      expect(html).toContain(encodeURIComponent(METHOD_VIDEO_POSTER));
      expect(html).not.toContain("<iframe");
      expect(html.toLowerCase()).not.toContain("vimeo");
    });

    test(`${locale}: once pressed, the player is added, with a title`, () => {
      const html = render(
        <MethodVideoView src={SRC} started onStart={() => {}} />,
        locale,
      );
      expect(html).toContain("<iframe");
      expect(html).toContain(`src="${SRC.replace(/&/g, "&amp;")}"`);
      expect(html).toContain(`title="${m.videoTitle}"`);
      expect(html).not.toContain("<button");
    });

    test(`${locale}: with no video there is no button, pressed or not`, () => {
      for (const started of [false, true]) {
        const html = render(
          <MethodVideoView src={null} started={started} onStart={() => {}} />,
          locale,
        );
        expect(html).not.toContain("<button");
        expect(html).not.toContain("<iframe");
      }
    });
  }
});

describe("the treatment's page", () => {
  for (const locale of LOCALES) {
    const m = METHOD[locale].treatment;
    const detail = MESSAGES[locale].wellness.treatments.serviceDetail;
    const title = detail["drenaje-linfatico"].title;
    const bookLabel = detail.bookSession;
    const voucherLabel = MESSAGES[locale].bonus.offer.heading;

    const page = (
      over: Partial<Parameters<typeof MethodTreatmentContent>[0]>,
    ) =>
      render(
        <MethodTreatmentContent
          service={SERVICE}
          bookingHref={BOOKING}
          bonusFamily="manual-therapies"
          metaLine="50 min · 100 €"
          plans={PLANS}
          {...over}
        />,
        locale,
      );

    test(`${locale}: header, methodology, quote, attributes, body, note and vouchers, in the owner's order`, () => {
      const plain = text(page({}));
      const order = [
        m.eyebrow,
        title,
        "50 min · 100 €",
        m.description,
        m.methodology.heading,
        m.methodology.body,
        m.quote.origin,
        m.quote.evolution,
        m.attributes[0].title,
        m.attributes[1].title,
        m.attributes[2].title,
        m.wholeBody.heading,
        m.wholeBody.body,
        m.knowledge.heading,
        m.knowledge.body,
        m.note,
        m.bonusIntro,
      ];
      let at = -1;
      for (const piece of order) {
        const found = plain.indexOf(text(piece));
        expect(`${piece.slice(0, 40)}: ${found > at}`).toBe(
          `${piece.slice(0, 40)}: true`,
        );
        at = found;
      }
    });

    test(`${locale}: the header is petroleum green and carries the booking and voucher buttons`, () => {
      const html = page({});
      expect(html.indexOf("bg-petroleum-700")).toBeLessThan(
        html.indexOf(m.methodology.heading),
      );
      expect(html).toContain(`<h1`);
      expect(count(html, "<h1")).toBe(1);
      expect(hrefs(html)).toContain(BOOKING.replace(/&/g, "&amp;"));
      expect(text(html)).toContain(bookLabel);
      expect(text(html)).toContain(voucherLabel);
    });

    test(`${locale}: the introduction of the vouchers is the new one, said once (phase 1.5 gave every other page the same sentence)`, () => {
      const html = page({});
      expect(html).toContain('id="bonuses"');
      expect(text(html)).toContain(text(m.bonusIntro));
      expect(count(text(html), text(m.bonusIntro))).toBe(1);
      // The page still passes its own, so it does not depend on the common one.
      expect(MESSAGES[locale].bonus.offer.intro).toBe(m.bonusIntro);
      // One payment page per plan, under the treatment.
      expect(
        hrefs(html).filter((href) => href.includes("/bonus/checkout/")),
      ).toHaveLength(PLANS.length);
    });

    test(`${locale}: no length or price is written in the page: the line is what it is handed`, () => {
      expect(text(page({ metaLine: "60 min · 120 €" }))).toContain(
        "60 min · 120 €",
      );
      const plain = text(page({ metaLine: undefined }));
      expect(plain).not.toContain("50 min");
      expect(plain).not.toContain("100 €");
    });

    test(`${locale}: not bookable online: no booking button, a line that says so, and no voucher offer`, () => {
      const html = page({ bookingHref: null });
      expect(text(html)).toContain(MESSAGES[locale].common.noOnlineBooking);
      expect(html).toContain('role="note"');
      expect(hrefs(html).filter((href) => href.includes("booking"))).toEqual(
        [],
      );
      expect(text(html)).not.toContain(bookLabel);
      expect(text(html)).not.toContain(voucherLabel);
      expect(html).not.toContain('id="bonuses"');
      expect(text(html)).not.toContain(text(m.bonusIntro));
      // The method itself is still on the page.
      expect(text(html)).toContain(text(m.methodology.body));
    });

    test(`${locale}: a treatment with no vouchers has no voucher button or offer`, () => {
      const html = page({ plans: [] });
      expect(html).not.toContain('id="bonuses"');
      expect(text(html)).not.toContain(voucherLabel);
      expect(text(html)).toContain(bookLabel);
    });

    test(`${locale}: the note says it does not replace diagnosis or medical treatment`, () => {
      const html = page({});
      expect(html).toContain('role="note"');
      expect(text(html)).toContain(text(m.note));
    });
  }

  test("read on the server, the vouchers are not there yet: no button to them, no offer", () => {
    const html = render(
      <MethodTreatmentView
        service={SERVICE}
        bookingHref={BOOKING}
        bonusFamily="manual-therapies"
        metaLine="50 min"
      />,
      "es",
    );
    expect(html).not.toContain('id="bonuses"');
    expect(text(html)).not.toContain(esBonus.offer.heading);
    expect(text(html)).toContain(esMethod.treatment.methodology.heading);
  });

  test("the gift button sits in the hero's row after «Bonos»: nothing is drawn without it, or while the gifts are not shown", () => {
    const source = readFileSync(
      join(import.meta.dir, "method-treatment-view.tsx"),
      "utf8",
    );
    // The slot of the first build is gone: the button is drawn from `gift`.
    expect(count(source, "GIFT BUTTON SLOT")).toBe(0);
    expect(source).toContain("<GiftButton");
    // The switch is read on the server by the page and handed in; the view
    // never asks it (it reads an environment variable the browser lacks).
    expect(source).not.toContain("giftsShown()");
    expect(source).not.toMatch(/lib\/gifts\/switch/);

    for (const locale of LOCALES) {
      const words = MESSAGES[locale].gifts.button;
      const draw = (gift?: { giftsShown: boolean; tierId?: string }) =>
        text(
          render(
            <MethodTreatmentContent
              service={SERVICE}
              bookingHref={BOOKING}
              plans={[]}
              gift={gift}
            />,
            locale,
          ),
        );
      // No prop, or gifts not shown: not a word of it, and no link to it.
      for (const plain of [draw(), draw({ giftsShown: false })]) {
        expect(plain).not.toContain(words.treatment);
      }
      const shown = render(
        <MethodTreatmentContent
          service={SERVICE}
          bookingHref={BOOKING}
          plans={[]}
          gift={{
            giftsShown: true,
            choice: {
              serviceId: "manual-therapies",
              slug: "drenaje-linfatico",
            },
          }}
        />,
        locale,
      );
      expect(text(shown)).toContain(words.treatment);
      // It opens the gifts page with that treatment chosen.
      expect(
        hrefs(shown).some((href) =>
          /\/(gifts|regalos)\?service=manual-therapies&(amp;)?treatment=drenaje-linfatico$/.test(
            href,
          ),
        ),
      ).toBe(true);
      // After the voucher button, in the same row: the heading of the vouchers
      // is first drawn on that button, before the methodology's own text.
      const withVouchers = text(
        render(
          <MethodTreatmentContent
            service={SERVICE}
            bookingHref={BOOKING}
            bonusFamily="manual-therapies"
            plans={PLANS}
            gift={{ giftsShown: true }}
          />,
          locale,
        ),
      );
      const bonos = withVouchers.indexOf(MESSAGES[locale].bonus.offer.heading);
      const gift = withVouchers.indexOf(words.treatment);
      expect(bonos).toBeGreaterThan(-1);
      expect(gift).toBeGreaterThan(bonos);
      expect(gift).toBeLessThan(
        withVouchers.indexOf(
          MESSAGES[locale].method.treatment.methodology.heading,
        ),
      );
    }
  });
});
