import { describe, expect, test } from "bun:test";
import { giftCardEmail, giftCardSubject } from "./gift-card";
import { giftReceiptEmail, giftReceiptSubject } from "./gift-receipt";

const card = {
  recipientName: "Lucía",
  senderName: "Ana",
  treatment: "Espira",
  minutes: 30,
  message: "Para ti, con cariño",
  code: "ESS-ABCDEFGH",
  expiresOn: "martes, 7 de diciembre de 2027",
  redeemUrl:
    "https://www.essentiawellnessclub.com/es/reserva?service=touch&treatment=espira#gift=ESS-ABCDEFGH",
};

describe("the gift card email", () => {
  test("carries the card of the source document, in Spanish", () => {
    const html = giftCardEmail({ ...card, locale: "es" });
    for (const text of [
      "essentia",
      "TARJETA REGALO",
      "Espira",
      "Un tiempo exclusivamente para ti.",
      "Para: Lucía",
      "De: Ana",
      "Para ti, con cariño",
      "Código: ESS-ABCDEFGH",
      "essentiawellnessclub.com",
      "30 minutos",
      "Válida hasta el martes, 7 de diciembre de 2027",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('lang="es"');
  });

  test("and in English", () => {
    const html = giftCardEmail({ ...card, locale: "en" });
    for (const text of [
      "GIFT CARD",
      "To: Lucía",
      "From: Ana",
      "Code: ESS-ABCDEFGH",
      "30 minutes",
      "Valid until",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('lang="en"');
  });

  test("never says a price", () => {
    for (const locale of ["es", "en"] as const) {
      const html = giftCardEmail({ ...card, locale });
      expect(html).not.toMatch(/€|EUR|euro|price|precio|importe/i);
    }
  });

  test("makes no medical or health claim", () => {
    const html = giftCardEmail({ ...card, locale: "es" });
    expect(html).not.toMatch(/salud|health|cortisol|inflam|toxin|tóxin/i);
  });

  test("everything a person typed is text, not markup", () => {
    const html = giftCardEmail({
      ...card,
      recipientName: "<b>L</b>",
      senderName: '"><img src=x>',
      message: "<script>alert(1)</script>",
      treatment: "A & B",
      locale: "es",
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x>");
    expect(html).not.toContain("<b>L</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B");
  });

  test("the treatment's picture goes behind the card's words, on plain petroleum", () => {
    const photo = "https://www.essentiawellnessclub.com/images/x.jpg";
    const html = giftCardEmail({ ...card, photo, locale: "es" });
    expect(html).toContain(`bgcolor="#103838" background="${photo}"`);
    expect(html).toContain(`background-image:url('${photo}')`);
    const plain = giftCardEmail({ ...card, locale: "es" });
    expect(plain).toContain('bgcolor="#103838" style=');
    expect(plain).not.toContain("background-image");
    // The header's logo is the only picture that is one.
    for (const email of [html, plain]) {
      expect(email.match(/<img/g)).toHaveLength(1);
    }
  });

  test("its button opens the booking form with the code, in both languages", () => {
    for (const [locale, words] of [
      ["es", "Canjear mi tarjeta"],
      ["en", "Redeem my card"],
    ] as const) {
      const html = giftCardEmail({ ...card, locale });
      expect(html).toContain(words);
      expect(html).toContain(
        `href="${card.redeemUrl.replaceAll("&", "&amp;")}"`,
      );
    }
  });

  test("no dedication prints no empty quotation", () => {
    for (const message of [null, "", "   "]) {
      const html = giftCardEmail({ ...card, message, locale: "es" });
      expect(html).not.toContain("&ldquo;");
    }
  });

  test("says where her data came from and links the privacy page of her language (Art. 14: it is the first thing we write to her)", () => {
    const es = giftCardEmail({ ...card, locale: "es" });
    expect(es).toContain("Ana nos ha facilitado tu nombre y tu correo");
    expect(es).toContain("no te suscribimos a nada");
    expect(es).toContain(
      'href="https://www.essentiawellnessclub.com/es/privacy"',
    );
    const en = giftCardEmail({ ...card, locale: "en" });
    expect(en).toContain("Ana gave us your name and email address");
    expect(en).toContain("we do not subscribe you to anything");
    expect(en).toContain('href="https://www.essentiawellnessclub.com/privacy"');
  });

  test("the giver's name in that line is text too", () => {
    const html = giftCardEmail({
      ...card,
      senderName: '<a href="https://evil.test">x</a>',
      locale: "es",
    });
    expect(html).not.toContain('<a href="https://evil.test">');
    expect(html).toContain("&lt;a href=");
  });

  test("the subject names who gives it, in the purchase's language", () => {
    expect(giftCardSubject("Ana", "es")).toBe("Una tarjeta regalo de Ana");
    expect(giftCardSubject("Ana", "en")).toBe("A gift card from Ana");
  });
});

describe("the gift receipt email", () => {
  const receipt = {
    senderName: "Ana",
    recipientName: "Lucía",
    treatment: "Espira",
    amount: "70,00 €",
    expiresOn: "martes, 7 de diciembre de 2027",
  };

  test("says what was bought, to whom, what was paid and when it arrives", () => {
    const now = giftReceiptEmail({ ...receipt, deliverOn: null, locale: "es" });
    for (const text of [
      "Gracias, Ana",
      "Espira",
      "Lucía",
      "70,00 €",
      "Se envía ahora",
      "martes, 7 de diciembre de 2027",
    ]) {
      expect(now).toContain(text);
    }
    const later = giftReceiptEmail({
      ...receipt,
      deliverOn: "jueves, 25 de diciembre de 2026",
      locale: "en",
    });
    expect(later).toContain("on jueves, 25 de diciembre de 2026");
    expect(later).toContain("Thank you, Ana");
  });

  test("never carries a code", () => {
    expect(
      giftReceiptEmail({ ...receipt, deliverOn: null, locale: "es" }),
    ).not.toMatch(/ESS-/);
  });

  test("everything typed is text", () => {
    const html = giftReceiptEmail({
      ...receipt,
      senderName: "<i>A</i>",
      recipientName: "<script>",
      deliverOn: null,
      locale: "es",
    });
    expect(html).not.toContain("<i>A</i>");
    expect(html).not.toContain("<script>");
  });

  test("the subject", () => {
    expect(giftReceiptSubject("es")).toBe("Tu tarjeta regalo Essentia");
    expect(giftReceiptSubject("en")).toBe("Your Essentia gift card");
  });
});

describe("the receipt of a card given away", () => {
  const receipt = {
    senderName: "Ana",
    recipientName: "Lucía",
    treatment: "Espira",
    amount: "0,00 €",
    deliverOn: null,
    expiresOn: "martes, 7 de diciembre de 2027",
  };

  test("never says anything was paid", () => {
    for (const locale of ["es", "en"] as const) {
      const html = giftReceiptEmail({ ...receipt, locale, free: true });
      expect(html).not.toMatch(
        /0,00|Importe pagado|Amount paid|tu pago|your payment/,
      );
      expect(html).toContain("Espira");
    }
  });
});
