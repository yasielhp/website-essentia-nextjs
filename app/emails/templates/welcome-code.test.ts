import { describe, expect, test } from "bun:test";
import { welcomeCodeEmail, welcomeCodeSubject } from "./welcome-code";

/**
 * The e-mail that carries a capture window's code. The words are proposals the
 * owner confirms; what is pinned here is what must not change by accident: the
 * code and the booking link are in it, the way to leave the list is ALWAYS in
 * it, nothing of the visitor is (nobody gave a name), the word «descuento» is
 * not used, and what comes from outside the template is escaped.
 */

const base = {
  code: "BIENVENIDA10",
  discount: "10 %",
  bookUrl: "https://app.example.test/es/reserva?cupon=BIENVENIDA10",
  unsubscribeUrl:
    "https://app.example.test/es/newsletter/unsubscribe?token=11111111-2222-4333-8444-555555555555",
};

describe("the e-mail, in both languages", () => {
  test("Spanish: the code, the button to book with it, the small print and the way to leave the list", () => {
    const html = welcomeCodeEmail({ ...base, locale: "es" });
    for (const text of [
      'lang="es"',
      "Bienvenida a Essentia",
      "Tu 10 % de bienvenida",
      "BIENVENIDA10",
      "Reservar con mi código",
      "Válido en sesiones individuales. No aplicable a bonos.",
      "darte de baja",
      base.bookUrl,
      base.unsubscribeUrl,
    ]) {
      expect(html).toContain(text);
    }
    expect(welcomeCodeSubject("es")).toBe("Tu bienvenida a Essentia");
  });

  test("English: the same, in English", () => {
    const html = welcomeCodeEmail({ ...base, locale: "en" });
    for (const text of [
      'lang="en"',
      "Welcome to Essentia",
      "Your 10 % welcome",
      "BIENVENIDA10",
      "Book with my code",
      "Valid on single sessions. Not applicable to vouchers.",
      "unsubscribe",
      base.bookUrl,
      base.unsubscribeUrl,
    ]) {
      expect(html).toContain(text);
    }
    expect(welcomeCodeSubject("en")).toBe("Welcome to Essentia");
  });

  test("the way to leave the list is a link to the unsubscribe address, in every language", () => {
    for (const locale of ["es", "en"] as const) {
      const html = welcomeCodeEmail({ ...base, locale });
      expect(html).toContain(`<a href="${base.unsubscribeUrl}"`);
    }
  });

  test("it is a message from the centre and not about the visitor: no name, no address", () => {
    const html = welcomeCodeEmail({ ...base, locale: "es" });
    expect(html).not.toMatch(/{{|undefined|null/);
    expect(html).not.toContain("@example.test");
    expect(html).not.toMatch(/Hola,|Hi,/);
  });

  test("the word «descuento» is not used, nor its English", () => {
    for (const locale of ["es", "en"] as const) {
      const text = welcomeCodeEmail({ ...base, locale })
        .replace(/<[^>]+>/g, " ")
        .toLowerCase();
      expect(text).not.toContain("descuento");
      expect(text).not.toContain("discount");
    }
  });

  test("what comes from outside the template is escaped", () => {
    const html = welcomeCodeEmail({
      code: 'X"><script>alert(1)</script>',
      discount: "<b>10</b>",
      bookUrl: 'https://x.test/?a="b"&c=<d>',
      unsubscribeUrl: 'https://x.test/u?t="1"<>',
      locale: "es",
    });
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<b>10</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&quot;");
    expect(html).not.toContain('href="https://x.test/?a="b"');
  });
});
