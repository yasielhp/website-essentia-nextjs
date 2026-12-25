import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../../messages/en/dashboard.json";
import es from "../../../../../messages/es/dashboard.json";
import type { GiftCardDetail } from "@/lib/gifts/admin";
import { GIFT_COPY } from "../_lib/copy";
import { GiftNavIcon } from "./nav-icon";
import { GiftStatusPanel } from "./gift-status-panel";

/**
 * The screen as it is first drawn (effects do not run in static markup, so
 * this is the title and the wait), in both languages; and the two
 * small pieces, the change of a card's state as it opens and the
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
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      {node}
    </NextIntlClientProvider>,
  );

describe("the gift cards screen", () => {
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: the wait; no card before the read answers`, () => {
      const html = render(<GiftList />, locale);
      const copy = GIFT_COPY[locale];
      expect(html).toContain(copy.title);
      expect(html).toContain(copy.loading);
      // The shape of the table is drawn while it is read, with nothing in it.
      expect(html).toContain('aria-busy="true"');
      expect(html).not.toContain("data-gift-id");
      // Not an empty list passed off as an answer, nor a failure yet.
      expect(html).not.toContain(copy.empty);
      expect(html).not.toContain(copy.loadFailed);
      // No question is open.
      expect(html).not.toContain(copy.redeem.confirm);
      expect(html).not.toContain(copy.cancel.confirm);
      expect(html).not.toContain(copy.restore.confirm);
      expect(html).not.toContain(copy.edit.save);
    });

    test(`${locale}: a button to make a card, another for the filters, and no search box`, () => {
      const html = render(<GiftList />, locale);
      expect(html).toContain('href="/dashboard/gifts/new"');
      expect(html).toContain(GIFT_COPY[locale].create);
      expect(html).toContain((locale === "es" ? es : en).common.filters);
      // What can be given is each session type's, in Settings.
      expect(html).not.toContain("/dashboard/gifts/catalog");
      expect(html).not.toContain('role="search"');
      expect(html).not.toContain('type="search"');
    });
  }
});

describe("changing where a card is", () => {
  test("opens on the state it has: no calendar and nothing to confirm until another is chosen", () => {
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      const html = render(
        <GiftStatusPanel
          card={
            {
              status: "delivered",
              deliveredAt: "2026-12-20T10:00:00Z",
              tierId: "t-1",
              minutes: 30,
            } as GiftCardDetail
          }
          copy={copy}
          locale={locale}
          busy={false}
          onRedeem={() => {}}
          onRestore={() => {}}
          onBack={() => {}}
        />,
        locale,
      );
      expect(html).toContain(copy.columns.status);
      expect(html).toContain(copy.status.delivered);
      expect(html).toContain(copy.edit.back);
      expect(html).not.toContain(copy.redeem.confirm);
      expect(html).not.toContain(copy.redeem.noCalendar);
    }
  });
});

describe("the question before cancelling or putting a card back", () => {
  test("the cancellation says the money goes back by hand (at the centre, for a card paid there), and the other one states the 24-hour rule", () => {
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      expect(copy.cancel.body).toMatch(/Redsys/);
      // The bank knows nothing of a card paid at the centre.
      for (const desk of [
        copy.cancel.bodyDesk,
        copy.cancel.doneDesk,
        copy.flags.cancelledDesk,
      ]) {
        expect(desk).toMatch(/centro|centre/);
        expect(desk).not.toMatch(/Redsys/);
      }
      expect(copy.restore.body).toMatch(/24/);
      expect(copy.restore.body).toMatch(/3\.2/);
    }
  });
});

describe("the sidebar's icon", () => {
  test("is an svg that takes the colour of the text", () => {
    const html = renderToStaticMarkup(<GiftNavIcon />);
    expect(html.startsWith("<svg")).toBe(true);
    expect(html).toContain('stroke="currentColor"');
  });
});
