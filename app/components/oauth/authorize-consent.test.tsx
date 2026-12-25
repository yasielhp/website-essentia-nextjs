import { afterAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import enOauth from "../../../messages/en/oauth.json";
import esOauth from "../../../messages/es/oauth.json";

// The screen's action reaches the database: replaced here, put back after
// (`mock.module` is process-wide).
// Copied: the module object itself turns into the mock.
const realActions = { ...(await import("@/actions/oauth")) };
mock.module("@/actions/oauth", () => ({
  decideAuthorization: async () => ({ url: null, error: "invalid" }),
}));
afterAll(() => {
  mock.module("@/actions/oauth", () => realActions);
});

const { AuthorizeConsent } = await import("./authorize-consent");

const params = {
  clientId: "c",
  redirectUri: "https://chatgpt.com/connector/oauth/x",
  state: "s",
  codeChallenge: "x".repeat(43),
  scope: "mcp:read",
  resource: null,
};

function draw(
  locale: "es" | "en",
  flags: { canDraft: boolean; mayAddDraft: boolean; mayAddManage?: boolean },
) {
  const messages = { oauth: locale === "es" ? esOauth : enOauth };
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <AuthorizeConsent
        allowed
        params={params}
        mayAddManage={false}
        {...flags}
      />
    </NextIntlClientProvider>,
  );
}

describe("the consent screen", () => {
  for (const locale of ["es", "en"] as const) {
    const t = (locale === "es" ? esOauth : enOauth).consent;

    test(`${locale}: drafting asked for is listed, with no box`, () => {
      const html = draw(locale, { canDraft: true, mayAddDraft: false });
      expect(html).toContain(t.canDraft);
      expect(html).not.toContain('type="checkbox"');
    });

    test(`${locale}: drafting not asked for is a box, unticked`, () => {
      const html = draw(locale, { canDraft: false, mayAddDraft: true });
      expect(html).not.toContain(t.canDraft);
      expect(html).toContain(t.addDraft);
      expect(html).toContain('type="checkbox"');
      expect(html).not.toContain("checked");
    });

    test(`${locale}: managing everything else is a box of its own, unticked`, () => {
      const html = draw(locale, {
        canDraft: true,
        mayAddDraft: false,
        mayAddManage: true,
      });
      expect(html).toContain(t.addManage);
      expect(html).toContain('type="checkbox"');
      expect(html).not.toContain("checked");
    });

    test(`${locale}: read only, nothing more offered`, () => {
      const html = draw(locale, { canDraft: false, mayAddDraft: false });
      expect(html).toContain(t.canRead);
      expect(html).not.toContain(t.canDraft);
      expect(html).not.toContain('type="checkbox"');
    });
  }
});
