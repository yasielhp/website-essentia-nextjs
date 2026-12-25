import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { EMPTY_AUDIENCE } from "@/types/campaign";
import { formStateForStart, type FormState } from "./form-state";

process.env.NEXT_PUBLIC_INSFORGE_URL ??= "http://localhost:0";
process.env.NEXT_PUBLIC_INSFORGE_ANON_KEY ??= "test";
const { AudienceStep } = await import("./audience-step");
const { ReviewStep, describeAudience } = await import("./review-step");

const render = (node: React.ReactNode, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const COUNTED = {
  counting: false,
  failed: false,
  notReady: false,
  retry: () => {},
};

const start = (channel: "email" | "whatsapp"): FormState =>
  formStateForStart({ channel, kind: "standard" });

const counted = (channel: "email" | "whatsapp"): FormState => ({
  ...start(channel),
  chosen: { channel: true, kind: true, audience: true, trigger: true },
  name: "Reapertura",
  reach: { count: 10, en: 3, es: 7 },
});

const audience = (state: FormState, locale: "es" | "en" = "es") =>
  render(
    <AudienceStep
      state={state}
      dispatch={() => {}}
      count={COUNTED}
      onDone={() => {}}
    />,
    locale,
  );

describe("who an email campaign reaches, under the segment select", () => {
  test("the subscribers, counted, and the rule: a hand-picked contact does not get round it", () => {
    const html = audience(counted("email"));
    expect(html).toContain("10 suscritos a la newsletter");
    expect(html).toContain(es.campaigns.audience.reachEmailNote);
    expect(html).not.toContain(es.campaigns.audience.reachWhatsAppNote);
  });

  test("in English too", () => {
    expect(audience(counted("email"), "en")).toContain(
      "10 newsletter subscribers",
    );
  });

  test("'everyone' is everyone subscribed", () => {
    expect(audience(counted("email"))).toContain(
      es.campaigns.segment.everyoneEmail,
    );
  });

  test("WhatsApp keeps its own consent and its own words", () => {
    const html = audience(counted("whatsapp"));
    expect(html).toContain("10 con WhatsApp autorizado");
    expect(html).toContain(es.campaigns.audience.reachWhatsAppNote);
    expect(html).not.toContain(es.campaigns.audience.reachEmailNote);
  });
});

describe("before a segment is picked", () => {
  const html = audience({
    ...start("email"),
    reach: { count: 10, en: 3, es: 7 },
  });
  test("the select is empty: 'everyone' is not there on its own", () => {
    expect(html).toContain(es.common.selectOption);
    expect(html).not.toContain(es.campaigns.segment.everyoneEmail);
  });
  test("nobody is counted and the step cannot be confirmed", () => {
    expect(html).not.toContain("10 suscritos");
    expect(html).toMatch(/disabled=""><span class="sr-only">Confirmar/);
  });
});

describe("the review of an email campaign", () => {
  const review = (state: FormState) =>
    render(
      <ReviewStep
        state={{ ...state, step: 6 }}
        audienceCount={COUNTED}
        onTest={async () => {}}
        onSendNow={async () => {}}
        onActivate={async () => {}}
      />,
    );

  test("does not say again who gets it: the segment's step above does", () => {
    const html = review(counted("email"));
    expect(html).not.toContain(es.campaigns.review.condNewsletter);
    expect(html).not.toContain("en inglés ·");
    expect(html).not.toContain(es.campaigns.review.emptyAudience);
  });

  test("warns when nobody would get it, and not while they are being counted", () => {
    const state = counted("email");
    expect(review({ ...state, reach: { count: 0, en: 0, es: 0 } })).toContain(
      es.campaigns.review.emptyAudience,
    );
    expect(review({ ...state, reach: null })).not.toContain(
      es.campaigns.review.emptyAudience,
    );
  });
});

// The segment pages still spell a segment's conditions out.
describe("describeAudience", () => {
  const lines = (patch: object, subscribersOnly = true) => {
    let out: string[] = [];
    function Probe() {
      out = describeAudience(
        { ...EMPTY_AUDIENCE, ...patch },
        useTranslations("dashboard.campaigns.review"),
        useTranslations("dashboard.campaigns.audience"),
        { subscribersOnly, locale: "es" },
      );
      return null;
    }
    render(<Probe />);
    return out;
  };
  const { condNewsletter } = es.campaigns.review;

  test("an email says subscribers only, once, whatever its conditions", () => {
    expect(lines({})).toEqual([condNewsletter]);
    expect(lines({ newsletter: true })).toEqual([condNewsletter]);
    expect(lines({ manualOnly: true, manualIds: ["a", "b"] })).toEqual([
      "Lista manual de 2 personas",
      condNewsletter,
    ]);
  });

  test("a segment on its own says it only when it filters on it", () => {
    expect(lines({}, false)).toEqual([]);
    expect(lines({ newsletter: true }, false)).toEqual([condNewsletter]);
  });
});
