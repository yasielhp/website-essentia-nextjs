import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import { BLOG_AUTOMATION_DEFAULTS, draftOf } from "@/lib/blog/automation-rules";

// The card is drawn without a mounted app: the router's hooks are replaced and
// the real module put back afterwards (`mock.module` is process-wide).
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
const { BlogAutomationView } = await import("./blog-automation-card");
const { BylineCard, CoverAltCard } =
  await import("../blog/_components/byline-cards");

/**
 * «Automatización del blog» in Settings, and the byline and alternative-text
 * cards of the post editor, drawn on the server in both languages and in each
 * state. A translation key that is missing throws, so every word exists in
 * Spanish and in English. What a save DOES is the server's (`module.test.ts`).
 */

type Locale = "es" | "en";
const MESSAGES = { es, en };
const LOCALES: Locale[] = ["es", "en"];

const render = (node: ReactNode, locale: Locale) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: MESSAGES[locale] }}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const view = (
  locale: Locale,
  over: Partial<Parameters<typeof BlogAutomationView>[0]> = {},
) =>
  render(
    <BlogAutomationView
      load="ready"
      draft={draftOf(BLOG_AUTOMATION_DEFAULTS)}
      stored
      dirty={false}
      busy={false}
      notice={null}
      onChange={() => {}}
      onSave={() => {}}
      onRetry={() => {}}
      onReplace={() => {}}
      {...over}
    />,
    locale,
  );

describe("the automation card, in both languages", () => {
  for (const locale of LOCALES) {
    test(`${locale}: ready, with the two switches and the four limits, and saying nothing obeys it yet`, () => {
      const html = view(locale);
      const t = MESSAGES[locale].settings.blogAutomation;
      for (const key of [
        "heading",
        "description",
        "enabled",
        "requireApproval",
        "maxPerDay",
        "maxPerMonth",
        "maxImagesPerMonth",
        "imageBudget",
      ] as const) {
        expect(html).toContain(t[key]);
      }
      expect(html.match(/role="switch"/g)).toHaveLength(2);
      // The proposed values: off, approval on, 1, 16, 40 and 10 €.
      expect(html).toContain('aria-checked="false"');
      expect(html).toContain('aria-checked="true"');
      for (const value of [
        'value="1"',
        'value="16"',
        'value="40"',
        'value="10"',
      ]) {
        expect(html).toContain(value);
      }
    });

    test(`${locale}: never saved says the values are the proposed ones`, () => {
      expect(view(locale, { stored: false })).toContain(
        MESSAGES[locale].settings.blogAutomation.defaults,
      );
    });

    test(`${locale}: a read that failed offers to try again, a value that cannot be read offers to replace it, and neither shows the form`, () => {
      const failed = view(locale, { load: "failed" });
      const unreadable = view(locale, { load: "unreadable" });
      const t = MESSAGES[locale].settings.blogAutomation;
      expect(failed).toContain(t.errors.failed);
      expect(failed).toContain(t.retry);
      expect(unreadable).toContain(t.errors.unreadable);
      expect(unreadable).toContain(t.replace);
      expect(failed).not.toContain('role="switch"');
      expect(unreadable).not.toContain('role="switch"');
    });

    test(`${locale}: every notice has words`, () => {
      for (const notice of [
        "saved",
        "invalid",
        "failed",
        "forbidden",
        "timeout",
      ] as const) {
        expect(view(locale, { notice })).toContain(
          MESSAGES[locale].settings.blogAutomation.notice[notice],
        );
      }
    });
  }
});

describe("the post editor's byline and alternative-text cards", () => {
  const AUTHORS = [
    {
      id: "a1",
      name: "Dra. Ana",
      slug: "dra-ana",
      role_en: null,
      role_es: null,
      active: true,
    },
    {
      id: "a2",
      name: "Bea",
      slug: "bea",
      role_en: null,
      role_es: null,
      active: false,
    },
  ];

  for (const locale of LOCALES) {
    test(`${locale}: only the bylines switched on are offered, but the post's own is kept and named as switched off`, () => {
      const t = MESSAGES[locale].blog.byline;
      const fresh = render(
        <BylineCard
          authors={AUTHORS}
          loading={false}
          failed={false}
          value=""
          disabled={false}
          onChange={() => {}}
        />,
        locale,
      );
      expect(fresh).toContain("Dra. Ana");
      expect(fresh).not.toContain("Bea");
      expect(fresh).toContain(t.none);
      const kept = render(
        <BylineCard
          authors={AUTHORS}
          loading={false}
          failed={false}
          value="a2"
          disabled={false}
          onChange={() => {}}
        />,
        locale,
      );
      expect(kept).toContain(t.inactive.replace("{name}", "Bea"));
    });

    test(`${locale}: a list that could not be read is said, and the choice is not offered`, () => {
      const html = render(
        <BylineCard
          authors={[]}
          loading={false}
          failed
          value="a1"
          disabled={false}
          onChange={() => {}}
        />,
        locale,
      );
      expect(html).toContain(MESSAGES[locale].blog.byline.loadFailed);
      expect(html).toMatch(/<select[^>]*disabled/);
    });

    test(`${locale}: the alternative texts, one per language, at most 300 characters`, () => {
      const html = render(
        <CoverAltCard
          en="A bowl"
          es="Un cuenco"
          disabled={false}
          onChange={() => {}}
        />,
        locale,
      );
      expect(html).toContain(MESSAGES[locale].blog.coverAlt.heading);
      expect(html.match(/maxLength="300"/g)).toHaveLength(2);
      expect(html).toContain("A bowl");
      expect(html).toContain("Un cuenco");
    });
  }
});
