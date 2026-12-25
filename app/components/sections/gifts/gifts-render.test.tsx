import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import enBooking from "../../../../messages/en/booking.json";
import enCommon from "../../../../messages/en/common.json";
import enGifts from "../../../../messages/en/gifts.json";
import esBooking from "../../../../messages/es/booking.json";
import esCommon from "../../../../messages/es/common.json";
import esGifts from "../../../../messages/es/gifts.json";
import { GIFT_DELIVERY_MAX_MONTHS } from "@/lib/gifts/schema";
import type { GiftCatalogItem } from "./catalog-model";
import type { GiftFormErrors, GiftFormValues } from "./form-model";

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

const { GiftButton } = await import("@/components/gifts/gift-button");
const { GiftCardFace } = await import("./gift-card-face");
const { GiftCatalog } = await import("./gift-catalog");
const { GiftCardFields, GiftDeliveryFields } = await import("./gift-form");
const { GiftConfirm } = await import("./gift-confirm");
const { GiftHomeSectionView } = await import("./gift-home-section");
const { GiftNotice } = await import("./gift-notice");
const { GiftStudio } = await import("./gift-studio");
const { GiftsHeader } = await import("./gifts-header");
const { EMPTY_GIFT_FORM } = await import("./form-model");

/**
 * What the gifts page DRAWS, in both languages: the components are rendered on
 * the server, as the page renders them, with the page's own messages. A key
 * missing in either language throws (`onError`), so every word drawn here
 * exists in both; what the page decides is read from its source in
 * `gifts-surfaces.test.ts`.
 */

type Locale = "es" | "en";

const MESSAGES = {
  es: { booking: esBooking, common: esCommon, gifts: esGifts },
  en: { booking: enBooking, common: enCommon, gifts: enGifts },
};

// The markup writes an apostrophe as `&#x27;`; the messages have it as typed.
const render = (node: ReactNode, locale: Locale = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={MESSAGES[locale]}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  ).replaceAll("&#x27;", "'");

const LOCALES: Locale[] = ["es", "en"];
const count = (html: string, piece: string) => html.split(piece).length - 1;
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);

const FACIAL_ID = "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c";
const BODY_ID = "9d1c7f2e-1a4b-4e8a-9a55-6b2d3c4e5f60";
const SIGNATURE_ID = "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c";

const facial: GiftCatalogItem = {
  tierId: FACIAL_ID,
  name: "Anesis",
  group: "facial",
  minutes: 60,
  priceCents: 7000,
  priceText: "PRICE-FACIAL",
  copyKey: "anesis",
};
const body: GiftCatalogItem = {
  tierId: BODY_ID,
  name: "Espira",
  group: "body",
  minutes: 90,
  priceCents: 9000,
  priceText: "PRICE-BODY",
  copyKey: null,
};
const signature: GiftCatalogItem = {
  tierId: SIGNATURE_ID,
  name: "Essentia Signature",
  group: "experience",
  minutes: 120,
  priceCents: 35000,
  priceText: "PRICE-SIGNATURE",
  copyKey: "essentia-signature",
};
const ALL = [facial, body, signature];

const PHRASE = {
  es: "Un tiempo exclusivamente para ti.",
  en: "Time exclusively for you.",
};

const BOUNDS = { min: "2026-12-07", max: "2027-03-07" };

const studio = (
  items: GiftCatalogItem[],
  initialTierId: string | null,
  locale: Locale,
) =>
  render(
    <GiftStudio
      items={items}
      initialTierId={initialTierId}
      expiry={{ months: 12, date: "7 DATE" }}
      bounds={BOUNDS}
      deliveryTime="08:00"
    />,
    locale,
  );

describe("the head of the page", () => {
  const WORDS = {
    es: {
      title: "Regala una experiencia Essentia",
      tagline: "Regala tiempo. Regala cuidado.",
      body: "Hay regalos que van más allá de lo material. Regala un momento de bienestar, atención y cuidado personal a alguien especial.",
    },
    en: {
      title: "Give an Essentia experience",
      tagline: "Give time. Give care.",
      body: "Some gifts go beyond the material.",
    },
  };

  for (const locale of LOCALES) {
    test(`${locale}: the source's words and the line in bold, over the steps`, () => {
      const html = render(<GiftsHeader />, locale);
      expect(count(html, "<h1")).toBe(1);
      expect(html).toContain(WORDS[locale].title);
      expect(html).toContain(
        `<strong class="font-medium">${WORDS[locale].tagline}</strong>`,
      );
      expect(html).toContain(WORDS[locale].body);
      expect(hrefs(html)).toEqual([]);
    });
  }
});

describe("the notices on the way back from the bank", () => {
  for (const locale of LOCALES) {
    test(`${locale}: thanks does not promise a delivery, cancelled only says it was not completed`, () => {
      const thanks = render(<GiftNotice kind="thanks" />, locale);
      const cancelled = render(<GiftNotice kind="cancelled" />, locale);
      expect(thanks).toContain(MESSAGES[locale].gifts.notices.thanks.title);
      expect(cancelled).toContain(
        MESSAGES[locale].gifts.notices.cancelled.title,
      );
      expect(thanks).toContain('role="status"');
      expect(cancelled).toContain('role="status"');
      // The return address proves nothing about the payment.
      expect(thanks).not.toMatch(/(entreg|deliver|enviad|sent)/i);
    });
  }
});

describe("the catalogue", () => {
  for (const locale of LOCALES) {
    test(`${locale}: every treatment is a card with its name, its length and its price`, () => {
      const html = render(
        <GiftCatalog items={ALL} chosenId={null} onChoose={() => {}} />,
        locale,
      );
      expect(count(html, "<article")).toBe(3);
      for (const item of ALL) {
        expect(html).toContain(item.name);
        expect(html).toContain(`${item.minutes} min · ${item.priceText}`);
      }
      expect(count(html, MESSAGES[locale].gifts.card.label)).toBe(3);
      expect(
        count(html, MESSAGES[locale].gifts.catalog.choose),
      ).toBeGreaterThan(0);
    });

    test(`${locale}: a treatment with words of its own shows its phrase, another one shows none`, () => {
      const html = render(
        <GiftCatalog items={ALL} chosenId={null} onChoose={() => {}} />,
        locale,
      );
      expect(count(html, PHRASE[locale])).toBe(1);
    });

    test(`${locale}: the filters are the source's three, plus "all", and only the groups that exist`, () => {
      const f = MESSAGES[locale].gifts.catalog.filters;
      const all = render(
        <GiftCatalog items={ALL} chosenId={null} onChoose={() => {}} />,
        locale,
      );
      for (const label of [f.all, f.facial, f.body, f.experience]) {
        expect(all).toContain(`>${label}</button>`);
      }
      expect(all).toContain(`aria-label="${f.label}"`);

      // The experiences are off while their session type is: no empty chip.
      const noExperience = render(
        <GiftCatalog
          items={[facial, body]}
          chosenId={null}
          onChoose={() => {}}
        />,
        locale,
      );
      expect(noExperience).toContain(`>${f.facial}</button>`);
      expect(noExperience).not.toContain(`>${f.experience}</button>`);

      // One group: nothing to tell apart, so no bar at all.
      const one = render(
        <GiftCatalog items={[facial]} chosenId={null} onChoose={() => {}} />,
        locale,
      );
      expect(one).not.toContain(`aria-label="${f.label}"`);
    });

    test(`${locale}: the chosen card says so, and is the only one pressed`, () => {
      const html = render(
        <GiftCatalog items={ALL} chosenId={BODY_ID} onChoose={() => {}} />,
        locale,
      );
      // Cards only: the "all" chip of the filters is pressed too.
      const cards = html.split("<article").slice(1);
      expect(cards).toHaveLength(3);
      expect(
        cards.filter((card) => card.includes('aria-pressed="true"')),
      ).toEqual([cards[1]!]);
      expect(cards[1]).toContain(MESSAGES[locale].gifts.catalog.chosen);
      expect(cards[1]).toContain("Espira");
    });
  }
});

describe("the card the recipient gets", () => {
  for (const locale of LOCALES) {
    const c = MESSAGES[locale].gifts.card;

    test(`${locale}: it carries no price, whatever it is for`, () => {
      const html = render(
        <GiftCardFace
          item={signature}
          senderName="Ana"
          recipientName="Luis"
          message="Feliz cumpleaños"
        />,
        locale,
      );
      expect(html).not.toContain("PRICE-");
      expect(html).not.toMatch(/€|EUR/);
    });

    test(`${locale}: before anything is typed it shows the source's placeholders`, () => {
      const html = render(
        <GiftCardFace
          item={signature}
          senderName=""
          recipientName="  "
          message=""
        />,
        locale,
      );
      expect(html).toContain(c.toEmpty);
      expect(html).toContain(c.fromEmpty);
      expect(html).toContain(c.messageEmpty);
      expect(html).toContain("ESS-XXXXXXXX");
      expect(html).toContain("essentiawellnessclub.com");
      expect(html).toContain(c.label);
      expect(html).toContain(">essentia<");
    });

    test(`${locale}: what is typed is on the card as it is typed`, () => {
      const html = render(
        <GiftCardFace
          item={signature}
          senderName="Ana"
          recipientName="Luis"
          message={"Feliz cumpleaños\ncon cariño"}
        />,
        locale,
      );
      expect(html).toContain(c.to.replace("{name}", "Luis"));
      expect(html).toContain(c.from.replace("{name}", "Ana"));
      expect(html).toContain("Feliz cumpleaños\ncon cariño");
      expect(html).not.toContain(c.toEmpty);
    });

    test(`${locale}: the Signature has its phrase and its description with the length read from the catalogue`, () => {
      const html = render(
        <GiftCardFace
          item={{ ...signature, minutes: 150 }}
          senderName=""
          recipientName=""
          message=""
        />,
        locale,
      );
      expect(html).toContain(PHRASE[locale]);
      const description = c.copy["essentia-signature"].description.replace(
        "{minutes}",
        "150",
      );
      expect(html).toContain(description);
      expect(html).not.toContain("120");
    });

    test(`${locale}: another treatment has neither, instead of words made up for it`, () => {
      const html = render(
        <GiftCardFace item={body} senderName="" recipientName="" message="" />,
        locale,
      );
      expect(html).not.toContain(PHRASE[locale]);
      expect(html).not.toContain("90");
      expect(html).toContain("Espira");
    });

    test(`${locale}: a dedication is text, never markup`, () => {
      const html = render(
        <GiftCardFace
          item={body}
          senderName="<b>Ana</b>"
          recipientName=""
          message={'<script>alert("x")</script>'}
        />,
        locale,
      );
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<b>");
      expect(html).toContain("&lt;script&gt;");
    });
  }
});

/** The steps where something is typed, drawn from the same values. */
const cardFields = (
  values: GiftFormValues,
  errors: GiftFormErrors,
  locale: Locale,
) =>
  render(
    <GiftCardFields values={values} errors={errors} onChange={() => {}} />,
    locale,
  );
const deliveryFields = (
  values: GiftFormValues,
  errors: GiftFormErrors,
  locale: Locale,
) =>
  render(
    <GiftDeliveryFields
      values={values}
      errors={errors}
      bounds={BOUNDS}
      deliveryTime="08:00"
      onChange={() => {}}
    />,
    locale,
  );

const inOrder = (html: string, labels: string[]) => {
  const order = labels.map((label) => html.indexOf(`>${label}<`));
  expect(order.every((at) => at > -1)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
};

describe("the fields", () => {
  for (const locale of LOCALES) {
    const f = MESSAGES[locale].gifts.form;

    test(`${locale}: the card's step asks for what the card says, and nothing else`, () => {
      const html = cardFields(EMPTY_GIFT_FORM, {}, locale);
      inOrder(html, [
        f.fields.senderName,
        f.fields.recipientName,
        f.fields.message,
      ]);
      expect(html).not.toContain('type="email"');
      expect(html).not.toContain('type="radio"');
    });

    test(`${locale}: the delivery's step asks where, when, and where the receipt goes, and explains both addresses`, () => {
      const html = deliveryFields(EMPTY_GIFT_FORM, {}, locale);
      inOrder(html, [
        f.fields.recipientEmail,
        f.dataNote,
        f.fields.delivery,
        f.fields.deliveryNow,
        f.fields.deliveryDate,
        f.fields.senderEmail,
        f.receiptNote,
      ]);
      // No date picker until a date is chosen.
      expect(html).not.toContain('type="date"');
      expect(html).not.toContain(f.fields.deliverOn);
    });

    test(`${locale}: a scheduled delivery asks for a day inside the bounds and says from what hour`, () => {
      const html = deliveryFields(
        { ...EMPTY_GIFT_FORM, delivery: "date" },
        {},
        locale,
      );
      expect(html).toContain('type="date"');
      expect(html).toContain('min="2026-12-07"');
      expect(html).toContain('max="2027-03-07"');
      // The hour, and how far ahead a card can be set: the schema's figure.
      expect(GIFT_DELIVERY_MAX_MONTHS).toBe(3);
      expect(html).toContain(
        {
          es: "El correo se envía ese día a partir de las 08:00 (hora de Canarias). Puedes programarlo hasta 3 meses después de la compra.",
          en: "The email is sent that day from 08:00 (Canary Islands time). You can schedule it up to 3 months after the purchase.",
        }[locale],
      );
    });

    test(`${locale}: a day out of the window says the window, in months`, () => {
      const html = deliveryFields(
        { ...EMPTY_GIFT_FORM, delivery: "date", deliverOn: "2099-01-01" },
        { deliverOn: "dateInvalid" },
        locale,
      );
      expect(html).toContain(
        {
          es: "Elige un día entre hoy y dentro de 3 meses.",
          en: "Choose a day between today and 3 months from now.",
        }[locale],
      );
    });

    test(`${locale}: each error is the page's own sentence, in the field it belongs to`, () => {
      const errors: GiftFormErrors = {
        senderName: "required",
        recipientEmail: "emailInvalid",
        message: "invalidText",
      };
      const card = cardFields(EMPTY_GIFT_FORM, errors, locale);
      expect(card).toContain(f.errors.required);
      expect(card).toContain(f.errors.invalidText);
      expect(count(card, 'aria-invalid="true"')).toBe(2);
      const delivery = deliveryFields(EMPTY_GIFT_FORM, errors, locale);
      expect(delivery).toContain(f.errors.emailInvalid);
      expect(count(delivery, 'aria-invalid="true"')).toBe(1);
    });

    test(`${locale}: the dedication counts its characters against the contract's limit`, () => {
      const html = cardFields(
        { ...EMPTY_GIFT_FORM, message: "hola" },
        {},
        locale,
      );
      expect(html).toContain("4 / 500");
      // React writes the attribute as the DOM property is named.
      expect(html).toContain('maxLength="500"');
    });
  }
});

describe("the last step", () => {
  const FILLED: GiftFormValues = {
    senderName: "Ana",
    senderEmail: "ana@example.com",
    recipientName: "Luis",
    recipientEmail: "luis@example.com",
    message: "Feliz cumpleaños",
    delivery: "now",
    deliverOn: "",
  };
  const confirm = (
    locale: Locale,
    over: Partial<GiftFormValues> = {},
    more: { expiry?: null; consentError?: boolean } = {},
  ) =>
    render(
      <GiftConfirm
        item={body}
        values={{ ...FILLED, ...over }}
        expiry={more.expiry === null ? null : { months: 12, date: "7 DATE" }}
        deliveryTime="08:00"
        consent={false}
        consentError={more.consentError ?? false}
        onConsent={() => {}}
      />,
      locale,
    );

  for (const locale of LOCALES) {
    const f = MESSAGES[locale].gifts.form;

    test(`${locale}: reads back the treatment, its price and everything she typed`, () => {
      const html = confirm(locale);
      for (const said of [
        "Espira",
        "90 min",
        "PRICE-BODY",
        "Ana",
        "ana@example.com",
        "Luis",
        "luis@example.com",
        "Feliz cumpleaños",
        f.fields.deliveryNow,
      ]) {
        expect(html).toContain(`>${said}<`);
      }
      // No row for a dedication she did not write.
      expect(confirm(locale, { message: "  " })).not.toContain(
        `>${f.fields.message}<`,
      );
    });

    test(`${locale}: a scheduled card says its day and its hour, whatever a day typed before said`, () => {
      const day = { es: "14 de febrero de 2027", en: "14 February 2027" };
      expect(
        confirm(locale, { delivery: "date", deliverOn: "2027-02-14" }),
      ).toContain(
        f.scheduledFor
          .replace("{date}", day[locale])
          .replace("{time}", "08:00"),
      );
      const now = confirm(locale, { delivery: "now", deliverOn: "2027-02-14" });
      expect(now).toContain(`>${f.fields.deliveryNow}<`);
      expect(now).not.toContain("2027");
    });

    test(`${locale}: the expiry is worked out, in an ICU plural, and left out rather than half said`, () => {
      const months = locale === "es" ? "durante 12 meses" : "for 12 months";
      const html = confirm(locale);
      expect(html).toContain(months);
      expect(html).toContain("7 DATE");
      expect(confirm(locale, {}, { expiry: null })).not.toContain(months);
    });

    test(`${locale}: the terms box links the terms and the privacy policy, and says when it is owed`, () => {
      const html = confirm(locale);
      // In her language: `/es/terms` on the Spanish page, never the English one.
      const prefix = locale === "es" ? "/es" : "";
      expect(hrefs(html)).toEqual([`${prefix}/terms`, `${prefix}/privacy`]);
      expect(html).toContain('type="checkbox"');
      expect(html).not.toContain(f.errors.consent);
      expect(confirm(locale, {}, { consentError: true })).toContain(
        f.errors.consent,
      );
    });
  }
});

describe("the steps", () => {
  for (const locale of LOCALES) {
    const g = MESSAGES[locale].gifts;
    const nav = MESSAGES[locale].booking.nav;
    const next = (label: string) => nav.nextWithLabel.replace("{label}", label);

    test(`${locale}: nothing chosen, it opens on the treatments, with the whole way ahead in view`, () => {
      const html = studio(ALL, null, locale);
      for (const label of Object.values(g.steps)) {
        expect(html).toContain(`>${label}</span>`);
      }
      expect(html).toContain(`>${g.headings.treatment}</h2>`);
      expect(count(html, "<article")).toBe(3);
      expect(html).not.toContain(g.form.fields.senderName);
      // There is no going on without a treatment, and nothing to go back to.
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>/);
      expect(html).not.toContain(nav.back);
    });

    test(`${locale}: a treatment chosen from the address opens on its card, with the way back to the treatments`, () => {
      const html = studio(ALL, BODY_ID, locale);
      expect(html).toContain(`>${g.headings.card}</h2>`);
      expect(html).toContain(g.form.fields.senderName);
      expect(html).toContain(nav.back);
      expect(html).toContain(next(g.steps.delivery));
      expect(html).not.toContain('disabled=""');
      expect(count(html, "<article")).toBe(0);
      // The preview is that treatment's card, with no price on it.
      const preview = html.slice(html.indexOf(g.form.previewLabel));
      expect(preview).toContain("Espira");
      expect(preview).toContain("ESS-XXXXXXXX");
      expect(html).not.toContain("PRICE-");
    });

    test(`${locale}: nothing to give says so, and draws no step`, () => {
      const html = studio([], null, locale);
      expect(html).toContain(g.catalog.empty);
      expect(html).not.toContain("<h2");
      expect(html).not.toContain("<button");
    });

    test(`${locale}: a treatment in the address that is not on offer opens on the treatments`, () => {
      const html = studio([facial], BODY_ID, locale);
      expect(html).toContain(`>${g.headings.treatment}</h2>`);
      expect(html).not.toContain(g.form.fields.senderName);
    });
  }
});

describe("the home section", () => {
  for (const locale of LOCALES) {
    const page = locale === "es" ? "/es/regalos" : "/gifts";
    const h = MESSAGES[locale].gifts.home;

    test(`${locale}: with nothing to show, the words of the page's head and a link to the page of its language`, () => {
      const html = render(<GiftHomeSectionView />, locale);
      expect(html).toContain(h.title);
      expect(html).toContain(h.body);
      expect(html).toContain(h.cta);
      expect(html).not.toContain(h.all);
      expect(hrefs(html)).toEqual([page]);
    });

    test(`${locale}: each treatment is a card that opens the page with it chosen, and the button goes to them all`, () => {
      const html = render(<GiftHomeSectionView items={ALL} />, locale);
      const g = MESSAGES[locale].gifts;
      expect(html).toContain(h.title);
      for (const item of ALL) {
        expect(html).toContain(item.name);
        expect(html).toContain(item.priceText);
        expect(html).toContain(g.catalog.filters[item.group]);
      }
      // The site's own words where it has them, none invented where not.
      expect(count(html, PHRASE[locale])).toBe(1);
      expect(count(html, h.give)).toBe(ALL.length);
      expect(html).toContain(h.all);
      expect(html).not.toContain(h.cta);
      expect(hrefs(html)).toEqual([
        `${page}?tier=${FACIAL_ID}`,
        `${page}?tier=${BODY_ID}`,
        `${page}?tier=${SIGNATURE_ID}`,
        page,
      ]);
    });
  }
});

describe("the gift button", () => {
  for (const locale of LOCALES) {
    const b = MESSAGES[locale].gifts.button;

    test(`${locale}: draws nothing while the gifts are not shown`, () => {
      expect(
        render(<GiftButton giftsShown={false} tierId={BODY_ID} />, locale),
      ).toBe("");
    });

    test(`${locale}: opens the gifts page on the treatment`, () => {
      const html = render(<GiftButton giftsShown tierId={BODY_ID} />, locale);
      const page = locale === "es" ? "/es/regalos" : "/gifts";
      expect(hrefs(html)).toEqual([`${page}?tier=${BODY_ID}`]);
      expect(html).toContain(b.treatment);
    });

    test(`${locale}: an experience says so, and a label of its own wins`, () => {
      expect(render(<GiftButton giftsShown experience />, locale)).toContain(
        b.experience,
      );
      const labelled = render(
        <GiftButton giftsShown label="Otra cosa" />,
        locale,
      );
      expect(labelled).toContain("Otra cosa");
      expect(labelled).not.toContain(b.treatment);
    });

    test(`${locale}: with no treatment, or one that is not an id, it opens the page unchosen`, () => {
      const page = locale === "es" ? "/es/regalos" : "/gifts";
      expect(hrefs(render(<GiftButton giftsShown />, locale))).toEqual([page]);
      expect(
        hrefs(render(<GiftButton giftsShown tierId="x&y=1" />, locale)),
      ).toEqual([page]);
    });
  }

  test("a page that does not show it never needs the messages", () => {
    // No `gifts` namespace at all: the outer component returns before asking.
    const html = renderToStaticMarkup(
      <NextIntlClientProvider
        locale="es"
        messages={{}}
        onError={(error) => {
          throw error;
        }}
      >
        <GiftButton giftsShown={false} />
      </NextIntlClientProvider>,
    );
    expect(html).toBe("");
  });
});
