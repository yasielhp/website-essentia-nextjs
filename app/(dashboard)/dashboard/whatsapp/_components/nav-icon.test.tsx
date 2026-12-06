import { describe, expect, test } from "bun:test";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import es from "../../../../../messages/es/dashboard.json";
import { NavIconFrame } from "./nav-icon";

/**
 * The icon of the menu's WhatsApp entry, drawn to markup with a known count
 * (the store that feeds the real one is tested apart, `counts-store.test.ts`).
 * Nothing at zero or before the first reading; a number, said in words for a
 * screen reader, when there is something unread.
 */

const draw = (unread: number | null) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      timeZone="Atlantic/Canary"
      messages={{ dashboard: es }}
    >
      <NavIconFrame unread={unread} />
    </NextIntlClientProvider>,
  );

describe("the counter on the icon", () => {
  test("nothing before the first reading, and nothing at zero", () => {
    expect(draw(null)).not.toContain('role="img"');
    expect(draw(0)).not.toContain('role="img"');
  });

  test("the number, and what it means for a screen reader", () => {
    const html = draw(3);
    expect(html).toContain(">3<");
    expect(html).toContain('aria-label="3 mensajes sin leer"');
    expect(draw(1)).toContain('aria-label="1 mensaje sin leer"');
  });

  test("past 99 it stops counting", () => {
    expect(draw(250)).toContain(">99+<");
    expect(draw(250)).toContain('aria-label="250 mensajes sin leer"');
  });

  test("it is drawn over the icon's corner, so it shows when the sidebar is only icons", () => {
    expect(draw(3)).toContain("absolute");
    expect(draw(3)).toContain("<svg");
  });
});
