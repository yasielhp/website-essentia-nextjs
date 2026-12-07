import { emailBase, escapeHtml } from "./_base";

/**
 * The e-mail a visitor gets after she gives her address in the welcome window
 * (a `capture` window, phase 5 of the corrections): the coupon's code, the
 * button that opens the booking page with it already applied and the way to
 * leave the list. This is what goes out when nobody has edited the message;
 * the editable version (`welcome_code` in the catalogue) falls back to it.
 *
 * WHAT IS IN IT is the code and the discount, from the coupon the window
 * names (the server reads both; the browser never sends either), and links
 * that are the server's own. Never her address and never a name: the window
 * asks for neither. The words are PROPOSALS, in the house's voice and without
 * the word «descuento» (the owner's rule for the window): the owner confirms
 * them. The unsubscribe line is always there: it is a commercial message
 * (LSSI art. 21), and the address was just put on the newsletter.
 */

type Locale = "es" | "en";

type Copy = {
  subject: string;
  preheader: string;
  kicker: string;
  heading: (discount: string) => string;
  intro: string;
  codeLabel: string;
  how: string;
  button: string;
  fineprint: string;
  unsubscribe: (url: string) => string;
};

const COPY: Record<Locale, Copy> = {
  es: {
    subject: "Tu bienvenida a Essentia",
    preheader: "Tu código de bienvenida, para tu primera experiencia.",
    kicker: "Bienvenida a Essentia",
    heading: (discount) => `Tu ${discount} de bienvenida`,
    intro:
      "Gracias por suscribirte a nuestras novedades. Este es tu código para tu primera experiencia en Essentia.",
    codeLabel: "Tu código",
    how: "Se aplica al reservar, en el paso de pago. Si pulsas el botón, la reserva se abre con el código ya puesto.",
    button: "Reservar con mi código",
    fineprint: "Válido en sesiones individuales. No aplicable a bonos.",
    unsubscribe: (url) =>
      `Recibes este correo porque te has suscrito a las novedades de Essentia desde nuestra web. Puedes <a href="${url}" style="color:#335554;">darte de baja</a> cuando quieras.`,
  },
  en: {
    subject: "Welcome to Essentia",
    preheader: "Your welcome code, for your first experience.",
    kicker: "Welcome to Essentia",
    heading: (discount) => `Your ${discount} welcome`,
    intro:
      "Thank you for subscribing to our news. This is your code for your first experience at Essentia.",
    codeLabel: "Your code",
    how: "It is applied when you book, at the payment step. If you press the button, the booking opens with the code already in.",
    button: "Book with my code",
    fineprint: "Valid on single sessions. Not applicable to vouchers.",
    unsubscribe: (url) =>
      `You are receiving this e-mail because you subscribed to Essentia's news from our website. You can <a href="${url}" style="color:#335554;">unsubscribe</a> at any time.`,
  },
};

/** The e-mail's subject, in the language of the page she subscribed from. */
export function welcomeCodeSubject(locale: Locale): string {
  return COPY[locale].subject;
}

/**
 * The e-mail. `code` is the coupon's (capitals, `[A-Z0-9_-]`); `discount` is
 * already written for the reader («10 %»); both links are the server's own.
 * Everything that is not fixed copy goes through `escapeHtml`.
 */
export function welcomeCodeEmail({
  code,
  discount,
  bookUrl,
  unsubscribeUrl,
  locale = "es",
}: {
  code: string;
  discount: string;
  bookUrl: string;
  unsubscribeUrl: string;
  locale?: Locale;
}): string {
  const t = COPY[locale];
  return emailBase({
    locale,
    preheader: t.preheader,
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${t.kicker}</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">${escapeHtml(t.heading(discount))}</h1>
      <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">${t.intro}</p>

      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
        <tr>
          <td align="center" style="padding:20px 24px;">
            <p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${t.codeLabel}</p>
            <p style="margin:0;font-size:26px;font-weight:600;color:#103838;letter-spacing:3px;">${escapeHtml(code)}</p>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 16px;font-size:15px;color:#335554;line-height:1.6;">${t.how}</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;">
        <tr>
          <td align="center">
            <a href="${escapeHtml(bookUrl)}" target="_blank" rel="noopener noreferrer"
               style="display:inline-block;padding:12px 28px;background-color:#103838;color:#f5f2ed;text-decoration:none;border-radius:8px;font-size:14px;font-weight:500;letter-spacing:0.02em;">
              ${t.button}
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0 0 24px;font-size:13px;color:#4a6767;line-height:1.6;text-align:center;">${t.fineprint}</p>
      <p style="margin:0;font-size:12px;color:#667e7e;line-height:1.6;">${t.unsubscribe(escapeHtml(unsubscribeUrl))}</p>
    `,
  });
}
