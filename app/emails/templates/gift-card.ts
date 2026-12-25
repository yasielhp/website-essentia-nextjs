import { emailBase } from "./_base";
import { contact } from "../../constants/contact";
import { escapeHtml } from "@/lib/campaigns/body-html";

/**
 * The gift card, as the recipient receives it, drawn like the one the buyer saw
 * before paying (`gift-card-face.tsx`): the treatment's picture behind and the
 * words over it, with the treatment, the dedication, the code and the day it
 * stops working; and under it the button that opens the booking form with the
 * code in place.
 *
 * The picture carries its own petroleum shade (`giftEmailPhoto`), because a
 * mail program cannot be trusted with a gradient. Those that draw no background
 * picture (classic Outlook), or hide pictures until asked, show the same card
 * in plain petroleum: nothing is said only by the picture. The words keep to
 * the left four fifths, where the shade makes them readable.
 *
 * A plain template, NOT part of the editable-message catalogue (like the
 * account codes): the code is the whole message, and a card that cannot be
 * read is a session lost.
 *
 * NO PRICE, ever (owner's rule: the recipient is not told what it cost). The
 * names and the dedication were typed by somebody else, so everything goes
 * through `escapeHtml`; nothing is a link but the centre's own address and its
 * privacy page. That page is linked on purpose: the recipient never gave us her
 * data (the giver did), and this is the first thing we write to her, which is
 * when Art. 14(3)(b) of the GDPR asks us to say where the data came from.
 *
 * What the source document gives literally (page 6 of the client's PDF) is
 * printed as it is in Spanish: «essentia», «TARJETA REGALO», the treatment,
 * «Un tiempo exclusivamente para ti.», «Para: …», «De: …», the dedication,
 * «Código: ESS-XXXXXXXX» and «essentiawellnessclub.com». The English is the
 * translation of that. Lines the source does not give (the length line, how to
 * use it, the valid-until line, the subject) are neutral placeholders, listed
 * in the report of the task that wrote them.
 */

type Copy = {
  preheader: (sender: string) => string;
  subject: (sender: string) => string;
  cardLabel: string;
  phrase: string;
  to: string;
  from: string;
  minutes: (minutes: number) => string;
  code: string;
  validUntil: string;
  redeem: string;
  how: string;
  /** Where her data came from and what it is used for (GDPR Art. 14). */
  data: (sender: string) => string;
  site: string;
};

const COPY: Record<"es" | "en", Copy> = {
  es: {
    subject: (sender) => `Una tarjeta regalo de ${sender}`,
    preheader: (sender) => `${sender} te ha regalado una experiencia Essentia.`,
    cardLabel: "TARJETA REGALO",
    phrase: "Un tiempo exclusivamente para ti.",
    to: "Para",
    from: "De",
    minutes: (minutes) => `${minutes} minutos de cuidado.`,
    code: "Código",
    validUntil: "Válida hasta el",
    redeem: "Canjear mi tarjeta",
    how: `Si lo prefieres, reservamos por ti: dinos tu código en <a href="mailto:${contact.email}" style="color:#335554;">${contact.email}</a> o en el ${contact.phone}.`,
    data: (sender) =>
      `Te escribimos porque ${escapeHtml(sender)} nos ha facilitado tu nombre y tu correo para entregarte este regalo. Los usamos solo para eso y para gestionar su uso; no te suscribimos a nada. Más información en nuestra <a href="https://www.essentiawellnessclub.com/es/privacy" style="color:#335554;">Política de privacidad</a>.`,
    site: "essentiawellnessclub.com",
  },
  en: {
    subject: (sender) => `A gift card from ${sender}`,
    preheader: (sender) => `${sender} has given you an Essentia experience.`,
    cardLabel: "GIFT CARD",
    phrase: "A time exclusively for you.",
    to: "To",
    from: "From",
    minutes: (minutes) => `${minutes} minutes of care.`,
    code: "Code",
    validUntil: "Valid until",
    redeem: "Redeem my card",
    how: `If you prefer, we can book it for you: give us your code at <a href="mailto:${contact.email}" style="color:#335554;">${contact.email}</a> or on ${contact.phone}.`,
    data: (sender) =>
      `We are writing to you because ${escapeHtml(sender)} gave us your name and email address to deliver this gift to you. We use them only for that and to handle its use; we do not subscribe you to anything. More information in our <a href="https://www.essentiawellnessclub.com/privacy" style="color:#335554;">Privacy Policy</a>.`,
    site: "essentiawellnessclub.com",
  },
};

/** The email's subject, in the purchase's language. */
export function giftCardSubject(
  senderName: string,
  locale: "es" | "en",
): string {
  return COPY[locale].subject(senderName);
}

export function giftCardEmail({
  recipientName,
  senderName,
  treatment,
  minutes,
  message,
  code,
  expiresOn,
  redeemUrl,
  photo = null,
  locale = "es",
}: {
  recipientName: string;
  senderName: string;
  treatment: string;
  minutes: number;
  /** The dedication; null or empty prints none. */
  message: string | null;
  code: string;
  /** The last day it works, already formatted for the reader. */
  expiresOn: string;
  /** The booking form with this card in place (`giftRedeemUrl`). */
  redeemUrl: string;
  /** The absolute address of the treatment's picture (`giftEmailPhoto`). */
  photo?: string | null;
  locale?: "es" | "en";
}): string {
  const t = COPY[locale];
  const dedication = message?.trim()
    ? `<p style="margin:18px 0 0;font-size:15px;font-style:italic;color:#f0ede6;line-height:1.6;">&ldquo;${escapeHtml(message.trim())}&rdquo;</p>`
    : "";
  const behind = photo
    ? {
        attribute: ` background="${escapeHtml(photo)}"`,
        style: `background-image:url('${escapeHtml(photo)}');background-size:cover;background-position:center;`,
      }
    : { attribute: "", style: "" };

  return emailBase({
    locale,
    preheader: escapeHtml(t.preheader(senderName)),
    body: `
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#103838;border-radius:12px;margin-bottom:24px;">
        <tr>
          <td align="left" bgcolor="#103838"${behind.attribute} style="padding:32px 20% 32px 28px;border-radius:12px;text-align:left;background-color:#103838;${behind.style}">
            <p style="margin:0 0 6px;font-size:26px;font-weight:500;letter-spacing:2px;color:#f0ede6;">essentia</p>
            <p style="margin:0 0 24px;font-size:12px;font-weight:600;letter-spacing:3px;color:#f0ede6;">${t.cardLabel}</p>
            <p style="margin:0 0 8px;font-size:24px;font-weight:600;color:#f0ede6;line-height:1.3;">${escapeHtml(treatment)}</p>
            <p style="margin:0 0 20px;font-size:15px;color:#f0ede6;line-height:1.5;">${t.phrase}</p>
            <p style="margin:0;font-size:15px;color:#f0ede6;line-height:1.7;">
              ${t.to}: ${escapeHtml(recipientName)}<br />
              ${t.from}: ${escapeHtml(senderName)}
            </p>${dedication}
            <p style="margin:20px 0 0;font-size:14px;color:#f0ede6;line-height:1.5;">${t.minutes(minutes)}</p>
            <p style="margin:24px 0 0;font-size:18px;font-weight:600;letter-spacing:1px;white-space:nowrap;color:#f0ede6;">${t.code}: ${escapeHtml(code)}</p>
            <p style="margin:6px 0 0;font-size:13px;color:#f0ede6;">${t.validUntil} ${escapeHtml(expiresOn)}</p>
            <p style="margin:24px 0 0;font-size:13px;color:#f0ede6;">${t.site}</p>
          </td>
        </tr>
      </table>

      <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
        <tr>
          <td align="center">
            <a href="${escapeHtml(redeemUrl)}" target="_blank" rel="noopener noreferrer"
               style="display:inline-block;padding:14px 32px;background-color:#103838;color:#f5f2ed;text-decoration:none;border-radius:8px;font-size:15px;font-weight:600;">
              ${t.redeem}
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-size:14px;color:#4a6767;line-height:1.6;">${t.how}</p>
      <p style="margin:18px 0 0;font-size:12px;color:#6b7f7f;line-height:1.6;">${t.data(senderName)}</p>
    `,
  });
}
