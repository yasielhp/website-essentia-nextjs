import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PromoPill } from "./promo-pill";

/**
 * The small button that opens the window again, as markup: where it sits, its
 * two buttons and what each is called. Whether it is on screen is
 * `promoPillShows` (`decide.test.ts`).
 */

const render = (over: Partial<Parameters<typeof PromoPill>[0]> = {}) =>
  renderToStaticMarkup(
    <PromoPill
      label="−10 % de bienvenida"
      context="Volver a abrir la oferta"
      hideLabel="No mostrar más"
      concealed={false}
      onOpen={() => {}}
      onHide={() => {}}
      {...over}
    />,
  );

/** The class list of the pill's own box. */
const boxClass = (html: string) =>
  html.match(/<div data-promo-pill="true" class="([^"]*)"/)?.[1] ?? "";

describe("the button that opens the window again", () => {
  const html = render();

  test("sits at the bottom of the screen, in the centre, 2 rem up (1 rem over a phone's home bar when that is higher), and never wider than the screen", () => {
    const box = boxClass(html).split(" ");
    for (const name of [
      "fixed",
      "left-1/2",
      "-translate-x-1/2",
      "bottom-[max(2rem,calc(env(safe-area-inset-bottom)+1rem))]",
      "max-w-[calc(100%-2rem)]",
      "rounded-full",
    ]) {
      expect(box).toContain(name);
    }
  });

  test("is above the page and below the site's overlays (z-50), and its entrance only moves with motion allowed", () => {
    const box = boxClass(html);
    expect(box).toContain("z-40");
    expect(box).toContain("motion-safe:starting:opacity-0");
    expect(box).not.toMatch(/(^| )starting:/);
  });

  test("while the window is open it is hidden (off the screen and the tab order) but still in the page, for the focus to come back to", () => {
    expect(html).not.toMatch(/<div data-promo-pill="true" hidden/);
    const open = render({ concealed: true });
    expect(open).toMatch(/<div data-promo-pill="true" hidden=""/);
    expect(open).toContain("−10 % de bienvenida");
  });

  test("is two buttons and no link: one opens the window, the other hides the pill", () => {
    expect(html.match(/<button type="button"/g)).toHaveLength(2);
    expect(html).not.toContain("<a ");
    expect(html).toContain('aria-label="No mostrar más"');
  });

  test("shows the discount, and a screen reader hears what it does first, with the visible words still part of its name", () => {
    expect(html).toContain('<span class="truncate">−10 % de bienvenida</span>');
    expect(html).toContain(
      '<span class="sr-only">Volver a abrir la oferta: </span>',
    );
    expect(html.indexOf("Volver a abrir la oferta")).toBeLessThan(
      html.indexOf("−10 % de bienvenida"),
    );
  });

  test("with no discount its own words say what it does, and nothing is said twice", () => {
    const plain = render({ label: "Ver la oferta", context: null });
    expect(plain).toContain('<span class="truncate">Ver la oferta</span>');
    expect(plain).not.toContain("sr-only");
  });

  test("its icons are decoration only, and the gift is not one of them (taken off on 2026-12-07): only the ✕ is left", () => {
    const icons = html.match(/<svg[^>]*>/g) ?? [];
    expect(icons).toHaveLength(1);
    expect(html).not.toMatch(/lucide-gift|<svg[^>]*gift/i);
    for (const icon of icons) expect(icon).toContain('aria-hidden="true"');
  });

  test("its words are text, never markup", () => {
    const sneaky = render({ label: "<b>10 %</b>" });
    expect(sneaky).toContain("&lt;b&gt;10 %&lt;/b&gt;");
    expect(sneaky).not.toContain("<b>");
  });
});
