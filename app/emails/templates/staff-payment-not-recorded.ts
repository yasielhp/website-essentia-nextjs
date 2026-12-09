import { emailBase } from "./_base";

/**
 * To the office: Redsys notified a PAYMENT that the website could not record,
 * because the database could not be read when it looked the order up (a blip,
 * a timeout). Redsys was answered as always and does not notify it again, so
 * without this e-mail the money would sit in the bank with nothing on our
 * side. Staff only and NOT editable (not in the catalogue of Messages).
 *
 * FIXED and minimal: the order number and the amount, which is what the
 * Redsys portal is searched by, and nothing else. No name, no address, no
 * card code: the webhook does not know whose order it is, and what it does
 * not know it cannot leak.
 */

const esc = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const COPY = {
  es: {
    subject: (order: string) => `PAGO NO REGISTRADO: pedido ${order}`,
    kicker: "Pago no registrado",
    title: "Redsys ha cobrado un pago que la web no ha podido registrar",
    body: "Al llegar el aviso del banco no se pudo leer la base de datos, así que el pago no consta en ninguna reserva, bono ni tarjeta regalo, y Redsys no lo volverá a enviar. Busca el pedido en el portal de Redsys y regístralo a mano en lo que corresponda (o devuélvelo si no corresponde a nada).",
    details: "Detalles",
    order: "Pedido Redsys",
    amount: "Importe",
  },
  en: {
    subject: (order: string) => `PAYMENT NOT RECORDED: order ${order}`,
    kicker: "Payment not recorded",
    title: "Redsys took a payment the website could not record",
    body: "When the bank's notice arrived the database could not be read, so the payment is not on any booking, voucher or gift card, and Redsys will not send it again. Look the order up in the Redsys portal and record it by hand where it belongs (or refund it if it belongs to nothing).",
    details: "Details",
    order: "Redsys order",
    amount: "Amount",
  },
} as const;

export function staffPaymentNotRecordedSubject(
  orderId: string,
  locale: "es" | "en" = "es",
): string {
  return COPY[locale].subject(orderId);
}

export function staffPaymentNotRecordedEmail({
  orderId,
  amount,
  locale = "es",
}: {
  orderId: string;
  /** Already formatted (`70,00 €`), or a dash when the bank's figure is unreadable. */
  amount: string;
  locale?: "es" | "en";
}): string {
  const c = COPY[locale];
  const rows: [string, string][] = [
    [c.order, orderId],
    [c.amount, amount],
  ];
  const rowsHtml = rows
    .map(
      ([label, value], i) => `
    <tr>
      <td style="padding:6px 0;${i < rows.length - 1 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;color:#4a6767;width:40%;">${esc(label)}</td>
      <td style="padding:6px 0;${i < rows.length - 1 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;font-weight:500;color:#103838;">${esc(value)}</td>
    </tr>`,
    )
    .join("");

  return emailBase({
    locale,
    preheader: esc(c.subject(orderId)),
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${esc(c.kicker)}</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
        ${esc(c.title)}
      </h1>
      <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">
        ${esc(c.body)}
      </p>

      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
        <tr>
          <td style="padding:20px 24px;">
            <p style="margin:0 0 14px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${esc(c.details)}</p>
            <table width="100%" cellpadding="0" cellspacing="0">
              ${rowsHtml}
            </table>
          </td>
        </tr>
      </table>`,
  });
}
