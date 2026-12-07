import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { GIFT_COPY } from "../_lib/copy";
import { GiftNavIcon } from "./nav-icon";
import { RedeemPanel } from "./redeem-panel";

/**
 * The screen as it is first drawn (effects do not run in static markup, so
 * this is the title, the intro and the wait), in both languages; and the two
 * small pieces that hold no state, the question before redeeming and the
 * sidebar's icon. The table's own markup is `gift-table.test.tsx`; what the
 * actions answer is `app/lib/gifts/admin.test.ts`.
 */

const real = {
  actions: { ...(await import("@/actions/gifts")) },
};

let GiftList: typeof import("./gift-list").GiftList;

beforeAll(async () => {
  mock.module("@/actions/gifts", () => ({
    ...real.actions,
    listGiftCards: () => new Promise(() => {}),
  }));
  ({ GiftList } = await import("./gift-list"));
});

afterAll(() => {
  mock.module("@/actions/gifts", () => real.actions);
});

const render = (node: React.ReactNode, locale: "es" | "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="Atlantic/Canary">
      {node}
    </NextIntlClientProvider>,
  );

describe("the gift cards screen", () => {
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: title, intro and the wait; no table before the read answers`, () => {
      const html = render(<GiftList />, locale);
      const copy = GIFT_COPY[locale];
      expect(html).toContain(copy.title);
      expect(html).toContain(copy.intro);
      expect(html).toContain(copy.loading);
      expect(html).not.toContain("<table");
      // Not an empty list passed off as an answer, nor a failure yet.
      expect(html).not.toContain(copy.empty);
      expect(html).not.toContain(copy.loadFailed);
      // The redeem question is not open.
      expect(html).not.toContain(copy.redeem.confirm);
    });
  }
});

describe("the question before redeeming", () => {
  const panel = (locale: "es" | "en", busy = false) =>
    render(
      <RedeemPanel
        card={{ code: "ESS-ABCDEFGH" }}
        copy={GIFT_COPY[locale]}
        bookingId="abc"
        busy={busy}
        onBookingId={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
      locale,
    );

  for (const locale of ["es", "en"] as const) {
    test(`${locale}: names the card and asks for the booking, optional`, () => {
      const html = panel(locale).replace(/&#x27;/g, "'");
      const copy = GIFT_COPY[locale];
      expect(html).toContain("ESS-ABCDEFGH");
      expect(html).toContain(copy.redeem.bookingLabel);
      expect(html).toContain(copy.redeem.bookingHelp);
      expect(html).toContain(copy.redeem.confirm);
      expect(html).toContain(copy.redeem.cancel);
      expect(html).toContain('value="abc"');
      expect(html).not.toContain('disabled=""');
    });
  }

  test("while a call is running both buttons wait", () => {
    const html = panel("es", true);
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
  });
});

describe("the sidebar's icon", () => {
  test("is an svg that takes the colour of the text", () => {
    const html = renderToStaticMarkup(<GiftNavIcon />);
    expect(html.startsWith("<svg")).toBe(true);
    expect(html).toContain('stroke="currentColor"');
  });
});
