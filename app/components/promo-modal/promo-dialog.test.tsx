import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PromoDialog } from "./promo-dialog";

/**
 * The window as markup (what a server render of it holds) and as source (what
 * cannot be seen without a browser: the focus trap, the keys, the scroll lock
 * and the focus return are the native `<dialog>`'s and the effect's, and are
 * pinned here by reading them). Every decision lives in `decide.ts`.
 */

const TEXT = {
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online y se descuenta al pagar.",
  button: "Reservar",
};

const render = (over: Partial<Parameters<typeof PromoDialog>[0]> = {}) =>
  renderToStaticMarkup(
    <PromoDialog
      text={TEXT}
      code="BIENVENIDA10"
      discountLine="10 % de descuento"
      codeLabel="Código"
      closeLabel="Cerrar"
      bookingHref="/es/reserva?cupon=BIENVENIDA10"
      onClose={() => {}}
      onApply={() => {}}
      {...over}
    />,
  );

describe("the window's markup", () => {
  const html = render();

  test("is a modal dialog named by its title and described by its text", () => {
    expect(html).toContain("<dialog");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    const labelled = /aria-labelledby="([^"]+)"/.exec(html)![1]!;
    const described = /aria-describedby="([^"]+)"/.exec(html)![1]!;
    expect(html).toContain(`<h2 id="${labelled}"`);
    expect(html).toContain(`<p id="${described}"`);
    // It can be given the focus itself, and nothing else holds it at first.
    expect(html).toContain('tabindex="-1"');
  });

  test("says every word of the setting as text, and the close button by its name", () => {
    expect(html).toContain(">Bienvenida<");
    expect(html).toContain(">10 % en tu primera sesión<");
    expect(html).toContain(">Reserva online y se descuenta al pagar.<");
    expect(html).toContain(">Reservar<");
    expect(html).toContain('aria-label="Cerrar"');
    expect(html).toContain('type="button"');
  });

  test("the code and its discount are in one chip, the code as a word that is not translated", () => {
    expect(html).toContain(">BIENVENIDA10<");
    expect(html).toContain(">10 % de descuento<");
    expect(html).toContain('translate="no"');
    // A screen reader hears what the chip is before the code.
    expect(html).toContain('<span class="sr-only">Código: </span>');
  });

  test("the button is a link to the booking page of her language, with the code", () => {
    expect(html).toContain('href="/es/reserva?cupon=BIENVENIDA10"');
  });

  test("without a coupon there is no chip, and the button is still there", () => {
    const plain = render({
      code: null,
      discountLine: null,
      bookingHref: "/booking",
    });
    expect(plain).not.toContain("BIENVENIDA10");
    expect(plain).not.toContain("translate=");
    expect(plain).toContain('href="/booking"');
    expect(plain).toContain(">Reservar<");
  });

  test("an empty eyebrow and body are not drawn, and the dialog is not described by nothing", () => {
    const bare = render({ text: { ...TEXT, eyebrow: "  ", body: "" } });
    expect(bare).not.toContain("uppercase");
    expect(bare).not.toContain("aria-describedby");
    expect(bare).toContain(">10 % en tu primera sesión<");
  });

  test("the administrator's text is text: markup typed into it is shown as typed, never run", () => {
    const hostile = render({
      text: {
        eyebrow: "<script>alert(1)</script>",
        title: '<img src=x onerror="alert(2)">',
        body: "<b>bold</b> & more",
        button: "<a href=//evil>go</a>",
      },
    });
    expect(hostile).not.toContain("<script");
    expect(hostile).not.toContain("<img");
    expect(hostile).not.toContain("<b>");
    expect(hostile).not.toContain("<a href=//evil");
    expect(hostile).toContain("&lt;script&gt;");
    expect(hostile).toContain("&lt;img src=x");
    expect(hostile).toContain("&amp; more");
  });

  test("on a phone: a card at the bottom with a 16 px gutter, no horizontal overflow; from sm up, centred", () => {
    expect(html).toContain("mt-auto");
    expect(html).toContain("mb-4");
    expect(html).toContain("w-[calc(100%-2rem)]");
    expect(html).toContain("max-w-md");
    expect(html).toContain("sm:my-auto");
    expect(html).toContain("rounded-3xl");
    expect(html).toContain("rounded-full");
    // Long words wrap instead of widening the card.
    expect(html).toContain("break-words");
  });

  test("moves only for people who have not asked it not to", () => {
    expect(html).toContain("motion-safe:transition-[opacity,translate]");
    expect(html).toContain("motion-safe:starting:opacity-0");
    // No animation that is not behind `motion-safe:` or `motion-reduce:`.
    const classes = [...html.matchAll(/class="([^"]*)"/g)]
      .flatMap((m) => m[1]!.split(/\s+/))
      .filter((c) => /(^|:)(transition|animate|duration|ease)/.test(c));
    for (const klass of classes) {
      expect(klass).toMatch(
        /^(motion-safe:|motion-reduce:|transition-colors$|duration-200$|ease-in-out$)/,
      );
    }
  });
});

describe("the window's source", () => {
  const source = readFileSync(
    join(import.meta.dir, "promo-dialog.tsx"),
    "utf8",
  );
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  test("is a native modal dialog: the browser's focus trap, top layer and Escape", () => {
    expect(code).toContain("dialog.showModal()");
    expect(code).toContain("dialog.focus()");
    expect(code).toContain("onCancel=");
    expect(code).toContain("event.preventDefault()");
  });

  test("locks the page's scroll while it is open and puts it back, and returns the focus", () => {
    expect(code).toContain("lockScroll({");
    expect(code).toContain("body: document.body");
    expect(code).toContain("root: document.documentElement");
    expect(code).toContain("unlock();");
    expect(code).toContain("document.activeElement");
    expect(code).toContain("returnTo.focus()");
    expect(code).toContain("dialog.close()");
  });

  test("closes on the backdrop only when the press began there too", () => {
    expect(code).toContain("onPointerDown=");
    expect(code).toContain(
      "backdrop.press(event.target === event.currentTarget)",
    );
    expect(code).toContain(
      "backdrop.click(event.target === event.currentTarget)",
    );
  });

  test("never builds markup from the setting", () => {
    expect(code).not.toMatch(
      /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/,
    );
  });
});

describe("the colours are the site's own", () => {
  const css = readFileSync(
    join(import.meta.dir, "..", "..", "globals.css"),
    "utf8",
  );
  const defined = new Set(
    [...css.matchAll(/--color-((?:petroleum|sand)-\d+):/g)].map((m) => m[1]!),
  );

  test("every petroleum and sand token the window uses is defined in globals.css (an undefined one draws nothing)", () => {
    const used = new Set<string>();
    for (const file of ["promo-dialog.tsx", "promo-modal.tsx", "loader.tsx"]) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      for (const m of source.matchAll(
        /(?:bg|text|border|ring|fill|stroke|outline|divide)-((?:petroleum|sand)-\d+)\b/g,
      )) {
        used.add(m[1]!);
      }
    }
    expect(used.size).toBeGreaterThan(3);
    expect([...used].filter((token) => !defined.has(token))).toEqual([]);
  });

  test("the chip's dashed border is a defined one", () => {
    expect(render()).toContain("border-petroleum-400");
    expect(render()).not.toContain("border-petroleum-300");
  });
});
