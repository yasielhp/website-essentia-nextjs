import { emailBase } from "./_base";
import { contact } from "../../constants/contact";
import { escapeHtml } from "@/lib/campaigns/body-html";

/**
 * The receipt of a gift card, to the person who bought it: what she bought, to
 * whom it goes and when it is delivered. A plain template, NOT part of the
 * editable-message catalogue.
 *
 * It does not carry the card's code: that is the recipient's, and an address
 * typed wrongly must not hand it to a third person twice. If the card did not
 * arrive, the centre can send it again.
 *
 * The names were typed by somebody, so everything goes through `escapeHtml`.
 * The lines the source document does not give are neutral placeholders, listed
 * in the report of the task that wrote them.
 */

type Copy = {
  subject: string;
  preheader: string;
  kicker: string;
  heading: (name: string) => string;
  intro: string;
  section: string;
  rows: {
    treatment: string;
    recipient: string;
    paid: string;
    validUntil: string;
  };
  deliveryNow: string;
  deliveryOn: (date: string) => string;
  note: string;
  /** A card the centre gave away: nothing was paid, so nothing says it was. */
  free: { preheader: string; heading: (name: string) => string; intro: string };
};

const COPY: Record<"es" | "en", Copy> = {
  es: {
    subject: "Tu tarjeta regalo Essentia",
    preheader: "Hemos recibido tu pago. Estos son los datos de tu regalo.",
    kicker: "Tarjeta regalo",
    heading: (name) => `Gracias, ${name}. Hemos recibido tu pago.`,
    intro: "Estos son los datos de la tarjeta regalo que has comprado.",
    section: "Tu regalo",
    rows: {
      treatment: "Tratamiento",
      recipient: "Para",
      paid: "Importe pagado",
      validUntil: "Válida hasta el",
    },
    deliveryNow: "Se envía ahora por correo a la persona que recibe el regalo.",
    deliveryOn: (date) =>
      `Se enviará por correo a la persona que recibe el regalo el ${date}.`,
    free: {
      preheader: "Estos son los datos de la tarjeta regalo.",
      heading: (name) => `Hola, ${name}. Aquí tienes los datos del regalo.`,
      intro: "Esta tarjeta regalo es gratuita: no se ha cobrado nada.",
    },
    note: `Si tienes cualquier duda, escríbenos a <a href="mailto:${contact.email}" style="color:#335554;">${contact.email}</a> o llámanos al ${contact.phone}.`,
  },
  en: {
    subject: "Your Essentia gift card",
    preheader:
      "We have received your payment. Here are the details of your gift.",
    kicker: "Gift card",
    heading: (name) => `Thank you, ${name}. We have received your payment.`,
    intro: "These are the details of the gift card you bought.",
    section: "Your gift",
    rows: {
      treatment: "Treatment",
      recipient: "For",
      paid: "Amount paid",
      validUntil: "Valid until",
    },
    deliveryNow: "It is being emailed now to the person receiving the gift.",
    deliveryOn: (date) =>
      `It will be emailed to the person receiving the gift on ${date}.`,
    free: {
      preheader: "Here are the details of the gift card.",
      heading: (name) => `Hello, ${name}. Here are the details of the gift.`,
      intro: "This gift card is free: nothing has been charged.",
    },
    note: `If you have any questions, write to us at <a href="mailto:${contact.email}" style="color:#335554;">${contact.email}</a> or call ${contact.phone}.`,
  },
};

/** The email's subject, in the purchase's language. */
export function giftReceiptSubject(locale: "es" | "en"): string {
  return COPY[locale].subject;
}

export function giftReceiptEmail({
  senderName,
  recipientName,
  treatment,
  amount,
  deliverOn,
  expiresOn,
  locale = "es",
  free = false,
}: {
  free?: boolean;
  senderName: string;
  recipientName: string;
  treatment: string;
  /** Already formatted for the reader, currency included. */
  amount: string;
  /** The delivery day, already formatted; null is "right after the payment". */
  deliverOn: string | null;
  /** The last day it works, already formatted. */
  expiresOn: string;
  locale?: "es" | "en";
}): string {
  const t = COPY[locale];
  const rows: [string, string][] = [
    [t.rows.treatment, treatment],
    [t.rows.recipient, recipientName],
    ...(free ? [] : [[t.rows.paid, amount] as [string, string]]),
    [t.rows.validUntil, expiresOn],
  ];
  const words = free ? t.free : t;
  const rowsHtml = rows
    .map(
      ([label, value], i) => `
        <tr>
          <td style="padding:6px 0;${i < rows.length - 1 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;color:#4a6767;width:40%;">${escapeHtml(label)}</td>
          <td style="padding:6px 0;${i < rows.length - 1 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;font-weight:500;color:#103838;">${escapeHtml(value)}</td>
        </tr>`,
    )
    .join("");

  return emailBase({
    locale,
    preheader: words.preheader,
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${t.kicker}</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">${escapeHtml(words.heading(senderName))}</h1>
      <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">${words.intro}</p>

      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
        <tr>
          <td style="padding:20px 24px;">
            <p style="margin:0 0 14px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${t.section}</p>
            <table width="100%" cellpadding="0" cellspacing="0">${rowsHtml}
            </table>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 16px;font-size:15px;color:#335554;line-height:1.6;">${escapeHtml(deliverOn === null ? t.deliveryNow : t.deliveryOn(deliverOn))}</p>
      <p style="margin:0;font-size:14px;color:#4a6767;line-height:1.6;">${t.note}</p>
    `,
  });
}
