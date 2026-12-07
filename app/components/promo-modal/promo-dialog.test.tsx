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
  topLine: "",
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online y se descuenta al pagar.",
  button: "Reservar",
  fineprint: "",
};

const render = (over: Partial<Parameters<typeof PromoDialog>[0]> = {}) =>
  renderToStaticMarkup(
    <PromoDialog
      text={TEXT}
      code="BIENVENIDA10"
      discountLine="10 % de descuento"
      codeLabel="Código"
      closeLabel="Cerrar"
      newTabLabel="se abre en una pestaña nueva"
      target={{ href: "/es/reserva?cupon=BIENVENIDA10", external: false }}
      onClose={() => {}}
      onApply={() => {}}
      {...over}
    />,
  );

describe("the window's markup", () => {
  const html = render();

  test("is a modal dialog named by its title and described by its text AND its code, which is what a screen reader should hear", () => {
    expect(html).toContain("<dialog");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    const labelled = /aria-labelledby="([^"]+)"/.exec(html)![1]!;
    const described = /aria-describedby="([^"]+)"/.exec(html)![1]!.split(" ");
    expect(html).toContain(`<h2 id="${labelled}"`);
    expect(described).toHaveLength(2);
    const [body, chip] = described;
    expect(html).toContain(`<p id="${body}"`);
    // The chip is read: «Código: BIENVENIDA10 · 10 % de descuento».
    expect(html).toMatch(
      new RegExp(
        `<p id="${chip}"[^>]*>.*Código: .*BIENVENIDA10.*10 % de descuento`,
      ),
    );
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

  test("an address of this site is a plain same-tab link to exactly that path: no new tab, no rel", () => {
    const own = render({
      target: { href: "/wellness?x=1#top", external: false },
    });
    expect(own).toContain('href="/wellness?x=1#top"');
    expect(own).not.toContain('target="_blank"');
    expect(own).not.toContain("noopener");
    expect(own).not.toContain("se abre en una pestaña nueva");
  });

  test("a full address is a link for a new tab that cannot reach back, and says so to a screen reader", () => {
    const outside = render({
      target: { href: "https://example.com/oferta?x=1", external: true },
    });
    const link =
      outside.match(/<a [^>]*href="https:\/\/example\.com[^>]*>/)?.[0] ?? "";
    expect(link).toContain('href="https://example.com/oferta?x=1"');
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(outside).toContain(
      '<span class="sr-only"> (se abre en una pestaña nueva)</span>',
    );
    // The button's own words are still there, and it is the one link.
    expect(outside).toContain("Reservar<span");
    expect(outside.match(/<a /g)).toHaveLength(1);
  });

  test.each([
    ["a script", { href: "javascript:alert(1)", external: false }],
    [
      "a script marked as outside",
      { href: "javascript:alert(1)", external: true },
    ],
    ["plain http", { href: "http://example.com", external: true }],
    [
      "another site's address without its scheme",
      { href: "//evil.example", external: false },
    ],
    ["a slash and a backslash", { href: "/\\evil.example", external: false }],
    ["a bare host", { href: "example.com", external: true }],
    [
      "a quote in the address",
      { href: '/a"onmouseover="alert(1)', external: false },
    ],
    ["credentials", { href: "https://user:pass@example.com", external: true }],
    ["nothing", { href: "", external: false }],
    [
      "an outside address marked as ours",
      { href: "https://example.com", external: false },
    ],
    ["a path marked as outside", { href: "/es/reserva", external: true }],
  ])(
    "a target that fails the rule (%s) is not made into a link: the window is not drawn at all",
    (_why, target) => {
      const html = render({ target });
      expect(html).toBe("");
      expect(html).not.toContain("href=");
      expect(html).not.toContain("<dialog");
    },
  );

  test("without a coupon there is no chip, and the button is still there", () => {
    const plain = render({
      code: null,
      discountLine: null,
      target: { href: "/booking", external: false },
    });
    expect(plain).not.toContain("BIENVENIDA10");
    expect(plain).not.toContain("translate=");
    expect(plain).toContain('href="/booking"');
    expect(plain).toContain(">Reservar<");
  });

  test("an empty eyebrow and body are not drawn, and the dialog is not described by nothing: with a code it is described by the code alone, without one by nothing", () => {
    const bare = render({ text: { ...TEXT, eyebrow: "  ", body: "" } });
    expect(bare).not.toContain("uppercase");
    const chip = /aria-describedby="([^"]+)"/.exec(bare)![1]!;
    expect(chip.split(" ")).toHaveLength(1);
    expect(bare).toContain(`<p id="${chip}"`);
    expect(bare).toContain(">10 % en tu primera sesión<");

    const nothing = render({
      text: { ...TEXT, eyebrow: "  ", body: "" },
      code: null,
      discountLine: null,
    });
    expect(nothing).not.toContain("aria-describedby");
    // And a body without a code is described by the body alone.
    const onlyBody = render({ code: null, discountLine: null });
    expect(
      /aria-describedby="([^"]+)"/.exec(onlyBody)![1]!.split(" "),
    ).toHaveLength(1);
  });

  test("the code is in the body font with letter spacing: no monospace face outside the brand's two", () => {
    expect(html).not.toContain("font-mono");
    expect(html).toContain("font-body");
    expect(html).toContain("tracking-[0.12em]");
  });

  test("the administrator's text is text: markup typed into it is shown as typed, never run", () => {
    const hostile = render({
      text: {
        topLine: "",
        eyebrow: "<script>alert(1)</script>",
        title: '<img src=x onerror="alert(2)">',
        body: "<b>bold</b> & more",
        button: "<a href=//evil>go</a>",
        fineprint: "",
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

describe("a window that asks for an address", () => {
  const CAPTURE_TEXT = {
    topLine: "Bienvenida a Essentia",
    eyebrow: "TU PRIMER MOMENTO DE BIENESTAR",
    title: "−10 % en tu primera experiencia",
    body: "Suscríbete a nuestras novedades.",
    button: "ACTIVA TU 10 %",
    fineprint: "Válido en sesiones individuales. No aplicable a bonos.",
  };
  const labels = {
    emailLabel: "Correo electrónico",
    emailPlaceholder: "Tu correo",
    consentPrefix: "Acepto la",
    privacyLink: "Política de Privacidad",
    privacyHref: "/es/privacy",
    consentSuffix: "y consiento recibir mi código.",
    sending: "Enviando…",
    successTitle: "Revisa tu correo",
    successBody: "Si la dirección es correcta, te enviaremos tu código.",
    done: "Entendido",
    errors: {
      emailRequired: "a",
      emailInvalid: "b",
      consentRequired: "c",
      rateLimited: "d",
      unavailable: "e",
      failed: "f",
    },
    data: {
      toggle: "Información sobre protección de datos",
      controller: "Responsable",
      controllerValue: "Essentia",
      purpose: "Finalidad",
      purposeValue: "enviarte tu código",
      legalBasis: "Base jurídica",
      legalBasisValue: "tu consentimiento",
      rights: "Tus derechos",
      rightsValue: "escribe a",
      fullDetails: "Más información en nuestra",
      contactEmail: "hola@example.test",
    },
  };
  const capture = render({
    text: CAPTURE_TEXT,
    code: null,
    discountLine: null,
    target: null,
    capture: {
      labels,
      subscribe: async () => "ok",
      onSubscribed: () => {},
    },
  });

  test("draws the composition of the document in its order: first line, caps line, headline, text, then the field and the button, then the small print", () => {
    const order = [
      "Bienvenida a Essentia",
      "TU PRIMER MOMENTO DE BIENESTAR",
      "−10 % en tu primera experiencia",
      "Suscríbete a nuestras novedades.",
      'type="email"',
      "ACTIVA TU 10 %",
      "Válido en sesiones individuales. No aplicable a bonos.",
    ].map((word) => capture.indexOf(word));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("shows NO code, no chip and no link: there is nothing to copy and nowhere to go before an address is given", () => {
    expect(capture).not.toContain("BIENVENIDA10");
    expect(capture).not.toContain("border-dashed");
    expect(capture).not.toContain("Código");
    expect(capture).not.toMatch(/<a [^>]*href="\/(es\/)?(reserva|booking)/);
  });

  test("is still a modal dialog named by its title, with the close button", () => {
    expect(capture).toContain('role="dialog"');
    expect(capture).toContain('aria-modal="true"');
    expect(capture).toContain('aria-label="Cerrar"');
  });

  test("a button window is drawn exactly as before: its code and its link, and no form", () => {
    const button = render();
    expect(button).toContain("BIENVENIDA10");
    expect(button).not.toContain("<form");
    expect(button).not.toContain('type="email"');
    // The two extra lines of a capture window are not drawn for a button one,
    // even when the text carries them.
    const stray = render({
      text: { ...TEXT, topLine: "Primera línea", fineprint: "Letra pequeña" },
    });
    expect(stray).not.toContain("Primera línea");
  });

  test("a capture window with no link target is still drawn; a button window with none is not", () => {
    expect(capture).toContain("<dialog");
    expect(render({ target: null })).toBe("");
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

  test("an address of this site goes through next/link as the path it is, not through the locale-aware link that would prefix the language again", () => {
    expect(source).toContain('import Link from "next/link";');
    expect(code).not.toMatch(/i18n\/navigation|next-intl/);
    expect(code).toContain("<Link href={link.href}");
  });

  test("the outside link opens a new tab and cannot reach back, and the check comes before any link is made", () => {
    expect(code).toContain('target="_blank"');
    expect(code).toContain('rel="noopener noreferrer"');
    expect(code.indexOf("isDrawableTarget(target)")).toBeGreaterThan(-1);
    expect(code.indexOf("isDrawableTarget(target)")).toBeLessThan(
      code.indexOf("<Link"),
    );
    expect(code.indexOf("isDrawableTarget(target)")).toBeLessThan(
      code.indexOf("<a"),
    );
    // Both links apply the window the same way, whatever the target.
    expect(code.match(/onClick=\{onApply\}/g)).toHaveLength(2);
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
