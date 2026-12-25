import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { GIFT_COPY } from "../_lib/copy";
import { ConfirmPanel } from "./confirm-panel";
import { GiftNavIcon } from "./nav-icon";
import { RecipientPanel } from "./recipient-panel";
import { RedeemPanel } from "./redeem-panel";
import { ViewTabs } from "./view-tabs";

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
    test(`${locale}: title, intro and the wait; no card before the read answers`, () => {
      const html = render(<GiftList />, locale);
      const copy = GIFT_COPY[locale];
      expect(html).toContain(copy.title);
      expect(html).toContain(copy.intro);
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
      expect(html).not.toContain(copy.recipient.confirm);
    });

    test(`${locale}: a button to make a card, and no search box`, () => {
      const html = render(<GiftList />, locale);
      expect(html).toContain('href="/dashboard/gifts/new"');
      expect(html).toContain(GIFT_COPY[locale].create);
      expect(html).not.toContain('role="search"');
      expect(html).not.toContain('type="search"');
    });
  }
});

describe("the button to choose what can be given", () => {
  test("is an administrator's: the reception does not see it", () => {
    const href = 'href="/dashboard/gifts/catalog"';
    expect(render(<GiftList />, "es")).not.toContain(href);
    expect(render(<GiftList canChooseCatalog />, "es")).toContain(href);
  });
});

describe("the two views over the table", () => {
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: the cards and the unpaid orders, one pressed, the unpaid ones counted`, () => {
      const copy = GIFT_COPY[locale];
      const tabs = (view: "cards" | "unpaid", unpaid: number | null) =>
        render(
          <ViewTabs
            copy={copy}
            view={view}
            unpaid={unpaid}
            onChange={() => {}}
          />,
          locale,
        );
      const html = tabs("cards", 3);
      expect(html).toContain(`aria-label="${copy.views.label}"`);
      expect(html.match(/aria-pressed="true"[^>]*>([^<]*)/)?.[1]).toBe(
        copy.views.cards,
      );
      expect(html).toContain(">3</span>");
      expect(
        tabs("unpaid", 3).match(/aria-pressed="true"[^>]*>([^<]*)/)?.[1],
      ).toBe(copy.views.unpaid);
      // Nothing to count, or not read yet: no figure.
      expect(tabs("cards", 0)).not.toContain("<span");
      expect(tabs("cards", null)).not.toContain("<span");
    });
  }
});

describe("the question before correcting the delivery address", () => {
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: names the card, holds the address and says what happens next`, () => {
      const copy = GIFT_COPY[locale];
      const html = render(
        <RecipientPanel
          card={{ code: "ESS-ABCDEFGH" }}
          copy={copy}
          email="lucia@example.test"
          busy={false}
          onEmail={() => {}}
          onConfirm={() => {}}
          onBack={() => {}}
        />,
        locale,
      );
      expect(html).toContain(
        copy.recipient.prompt.replace("{code}", "ESS-ABCDEFGH"),
      );
      expect(html).toContain('type="email"');
      expect(html).toContain('value="lucia@example.test"');
      expect(html).toContain(copy.recipient.help);
      expect(html).toContain(`>${copy.recipient.confirm}<`);
      expect(html).toContain(`>${copy.recipient.back}<`);
    });
  }

  test("while a call is running both buttons wait", () => {
    const html = render(
      <RecipientPanel
        card={{ code: "ESS-ABCDEFGH" }}
        copy={GIFT_COPY.es}
        email="x@y.es"
        busy
        onEmail={() => {}}
        onConfirm={() => {}}
        onBack={() => {}}
      />,
      "es",
    );
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
  });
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

describe("the question before cancelling or putting a card back", () => {
  const panel = (
    locale: "es" | "en",
    options: { busy?: boolean; warning?: string | null } = {},
  ) =>
    render(
      <ConfirmPanel
        title="Anular la tarjeta ESS-ABCDEFGH"
        body={GIFT_COPY[locale].cancel.body}
        warning={options.warning ?? null}
        confirmLabel={GIFT_COPY[locale].cancel.confirm}
        backLabel={GIFT_COPY[locale].cancel.back}
        busy={options.busy ?? false}
        onConfirm={() => {}}
        onBack={() => {}}
      />,
      locale,
    );

  for (const locale of ["es", "en"] as const) {
    test(`${locale}: names the card, says what it does and has both buttons`, () => {
      const html = panel(locale);
      const copy = GIFT_COPY[locale];
      expect(html).toContain("ESS-ABCDEFGH");
      expect(html).toContain(copy.cancel.body);
      expect(html).toContain(copy.cancel.confirm);
      expect(html).toContain(copy.cancel.back);
      expect(html).not.toContain('disabled=""');
      expect(html).not.toContain('role="note"');
    });

    test(`${locale}: the warning, when there is one, is drawn apart`, () => {
      const html = panel(locale, { warning: "Han pasado más de 14 días" });
      expect(html).toContain('role="note"');
      expect(html).toContain("Han pasado más de 14 días");
    });
  }

  test("while a call is running both buttons wait", () => {
    expect(
      (panel("es", { busy: true }).match(/disabled=""/g) ?? []).length,
    ).toBe(2);
  });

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
