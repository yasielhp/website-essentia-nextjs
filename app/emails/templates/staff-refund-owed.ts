import { emailBase } from "./_base";

/**
 * To the office: a booking paid online was cancelled and its money has to be
 * returned by hand in the Redsys portal. Staff only and NOT editable (it is
 * not in the catalogue of Messages): it carries the order number, which is
 * what the portal asks for, and the link to the booking, where the refund is
 * marked as made once it is.
 */

export type RefundOwedSource =
  | "client_link"
  | "dashboard"
  | "assistant"
  /** Not a cancellation: a second payment for a booking already paid. */
  | "duplicate"
  /**
   * Not a cancellation: the payment arrived for an hour another booking of the
   * professional already held, so the booking could not be confirmed.
   */
  | "slot_taken"
  /**
   * Not a cancellation: the first payment was for MORE than the booking costs
   * (a bank page opened at an older price). It stays paid; only the excess is
   * owed.
   */
  | "overpaid";

const esc = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const COPY = {
  es: {
    kicker: "Reembolso pendiente",
    title: (amount: string, client: string) =>
      `Hay que devolver ${amount} a ${client}`,
    body: "Esta reserva se pagó online y se ha cancelado. Devuelve el importe desde el portal de Redsys con el número de pedido y, cuando esté hecho, márcala como reembolsada en la reserva.",
    late: "Se canceló dentro de las 24 horas previas: el equipo ha decidido devolverlo.",
    details: "Detalles",
    rows: {
      client: "Cliente",
      email: "Email",
      service: "Servicio",
      session: "Sesión",
      amount: "Importe a devolver",
      order: "Pedido Redsys",
      by: "Cancelada",
    },
    by: {
      client_link: "por el cliente, desde el enlace del correo",
      dashboard: "por el equipo, desde el panel",
      assistant: "por el equipo, desde un asistente",
      duplicate: "no se ha cancelado: es un segundo pago de la misma reserva",
      slot_taken: "no se ha cancelado: la hora ya la tiene otra reserva",
      overpaid: "no se ha cancelado: sigue pagada y confirmada",
    },
    overpaid: {
      kicker: "Reembolso pendiente: pagó de más",
      title: (amount: string, client: string) =>
        `Hay que devolver ${amount} a ${client}: pagó de más`,
      body: "Se cobró más de lo que cuesta la reserva ahora: el precio de la reserva es ahora menor que lo cobrado, por ejemplo porque se aplicó un cupón o un descuento, o porque se cambió el precio. La reserva SIGUE pagada y confirmada: la sesión es suya y no hay que cancelarla. Devuelve solo lo que sobra (el importe de abajo) desde el portal de Redsys, con este número de pedido (devolución parcial), y márcalo como reembolsado en la reserva.",
      paid: "Cobrado",
      price: "Precio de la reserva",
    },
    slotTaken: {
      kicker: "Pago recibido para una hora ya ocupada",
      title: (amount: string, client: string) =>
        `Pago recibido para una hora ya ocupada: reembolsar o recolocar (${amount}, ${client})`,
      body: "El pago llegó para una reserva que no tenía su hora (un borrador, o una que se liberó por no pagarse a tiempo) y esa hora ya es de otra reserva de la misma profesional. La reserva NO está confirmada y a la clienta se le ha dicho que la llamaréis. Búscale otra hora (edita la reserva, ponle la nueva hora y confírmala) o devuelve el importe en el portal de Redsys con este número de pedido y márcalo como reembolsado en la reserva.",
    },
    duplicate: (first: string | null) =>
      first
        ? `Es un pago duplicado: la reserva ya estaba pagada con el pedido ${first} y sigue pagada una sola vez. Devuelve este segundo cobro, con su propio número de pedido, y márcalo como reembolsado en la reserva.`
        : "Es un pago duplicado: la reserva ya estaba pagada (o reembolsada) y sigue contándose una sola vez. Devuelve este segundo cobro, con su propio número de pedido, y márcalo como reembolsado en la reserva.",
    duplicateTitle: (amount: string, client: string) =>
      `Pago duplicado: hay que devolver ${amount} a ${client}`,
    noOrder: "sin número (búscalo por fecha e importe)",
    check: {
      kicker: "Revisar reembolso",
      title: (amount: string, client: string) =>
        `Comprueba si hay que devolver ${amount} a ${client}`,
      body: "Esta reserva figura pagada online y se ha cancelado, pero no consta el cobro de Redsys en su historial (o no se pudo leer). Comprueba en el portal de Redsys si el pedido se cobró: si es así, devuélvelo y márcalo como reembolsado en la reserva; si no, no hay nada que devolver.",
      amount: "Importe que figura pagado",
    },
    button: "Abrir la reserva",
    preheader: (amount: string, client: string) =>
      `Reembolso pendiente de ${amount} para ${client}.`,
  },
  en: {
    kicker: "Refund pending",
    title: (amount: string, client: string) =>
      `${amount} must be returned to ${client}`,
    body: "This booking was paid online and has been cancelled. Return the amount from the Redsys portal with the order number and, once done, mark it as refunded on the booking.",
    late: "It was cancelled within the last 24 hours: the team decided to refund it.",
    details: "Details",
    rows: {
      client: "Client",
      email: "Email",
      service: "Service",
      session: "Session",
      amount: "Amount to return",
      order: "Redsys order",
      by: "Cancelled",
    },
    by: {
      client_link: "by the client, from the email link",
      dashboard: "by the team, from the dashboard",
      assistant: "by the team, from an assistant",
      duplicate: "not cancelled: a second payment for the same booking",
      slot_taken: "not cancelled: another booking holds the hour",
      overpaid: "not cancelled: it stays paid and confirmed",
    },
    overpaid: {
      kicker: "Refund pending: paid too much",
      title: (amount: string, client: string) =>
        `${amount} must be returned to ${client} (paid too much)`,
      body: "More was charged than the booking costs now: the booking's price is now lower than what was charged, for example because a coupon or a discount was applied, or because the price was changed. The booking STAYS paid and confirmed: the session is hers and does not need cancelling. Return only the excess (the amount below) from the Redsys portal, with this order number (a partial refund), and mark it as refunded on the booking.",
      paid: "Charged",
      price: "Booking price",
    },
    slotTaken: {
      kicker: "Payment received for a taken hour",
      title: (amount: string, client: string) =>
        `Payment received for a taken hour: refund or rebook (${amount}, ${client})`,
      body: "The payment arrived for a booking that did not hold its hour (a draft, or one released for not being paid in time) and that hour now belongs to another booking of the same professional. The booking is NOT confirmed and the client has been told you will call her. Find her another hour (edit the booking, set the new hour and confirm it) or return the amount in the Redsys portal with this order number and mark it as refunded on the booking.",
    },
    duplicate: (first: string | null) =>
      first
        ? `This is a duplicate payment: the booking was already paid with order ${first} and stays paid once. Return this second charge, under its own order number, and mark it as refunded on the booking.`
        : "This is a duplicate payment: the booking was already paid (or refunded) and still counts once. Return this second charge, under its own order number, and mark it as refunded on the booking.",
    duplicateTitle: (amount: string, client: string) =>
      `Duplicate payment: ${amount} must be returned to ${client}`,
    noOrder: "no number (look it up by date and amount)",
    check: {
      kicker: "Check refund",
      title: (amount: string, client: string) =>
        `Check whether ${amount} must be returned to ${client}`,
      body: "This booking shows as paid online and has been cancelled, but no Redsys charge is recorded in its history (or the history could not be read). Check the order in the Redsys portal: if it was charged, return it and mark it as refunded on the booking; if not, there is nothing to return.",
      amount: "Amount shown as paid",
    },
    button: "Open the booking",
    preheader: (amount: string, client: string) =>
      `Refund pending of ${amount} for ${client}.`,
  },
} as const;

export function staffRefundOwedEmail({
  locale = "es",
  clientName,
  clientEmail,
  service,
  session,
  amount,
  orderId,
  source,
  late,
  unverified = false,
  duplicateOf,
  overpaid,
  bookingUrl,
}: {
  locale?: "es" | "en";
  clientName: string;
  clientEmail: string | null;
  service: string;
  /** Date and hour, already written out. */
  session: string;
  /** Already formatted, e.g. `100,00 €`. */
  amount: string;
  orderId: string | null;
  source: RefundOwedSource;
  /** Cancelled inside the last 24 hours and refunded by the team's choice. */
  late: boolean;
  /**
   * No Redsys payment is on record: the office is asked to CHECK the order
   * before returning anything, not told to refund.
   */
  unverified?: boolean;
  /**
   * For a duplicate payment (`source: "duplicate"`): the order the booking
   * was first paid with, or null when it was paid at the desk.
   */
  duplicateOf?: string | null;
  /**
   * For an overpayment (`source: "overpaid"`): what the bank charged and the
   * price of the booking, already formatted. `amount` is then the excess.
   */
  overpaid?: { paid: string; price: string } | null;
  bookingUrl: string;
}): string {
  const c = COPY[locale];
  const duplicate = source === "duplicate";
  const slotTaken = source === "slot_taken";
  const excess = source === "overpaid";
  const kicker = unverified
    ? c.check.kicker
    : slotTaken
      ? c.slotTaken.kicker
      : excess
        ? c.overpaid.kicker
        : c.kicker;
  const title = unverified
    ? c.check.title
    : duplicate
      ? c.duplicateTitle
      : slotTaken
        ? c.slotTaken.title
        : excess
          ? c.overpaid.title
          : c.title;
  const body = unverified
    ? c.check.body
    : duplicate
      ? c.duplicate(duplicateOf ?? null)
      : slotTaken
        ? c.slotTaken.body
        : excess
          ? c.overpaid.body
          : c.body;
  const rows: [string, string][] = [
    [c.rows.client, clientName],
    ...(clientEmail ? [[c.rows.email, clientEmail] as [string, string]] : []),
    [c.rows.service, service],
    [c.rows.session, session],
    [unverified ? c.check.amount : c.rows.amount, amount],
    ...(excess && overpaid
      ? ([
          [c.overpaid.paid, overpaid.paid],
          [c.overpaid.price, overpaid.price],
        ] as [string, string][])
      : []),
    [c.rows.order, orderId ?? c.noOrder],
    [c.rows.by, c.by[source]],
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
    preheader: esc(
      unverified || slotTaken || excess
        ? title(amount, clientName)
        : c.preheader(amount, clientName),
    ),
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${esc(kicker)}</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
        ${esc(title(amount, clientName))}
      </h1>
      <p style="margin:0 0 ${late ? "12px" : "24px"};font-size:16px;color:#335554;line-height:1.6;">
        ${esc(body)}
      </p>${
        late
          ? `
      <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">
        ${esc(c.late)}
      </p>`
          : ""
      }

      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
        <tr>
          <td style="padding:20px 24px;">
            <p style="margin:0 0 14px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${esc(c.details)}</p>
            <table width="100%" cellpadding="0" cellspacing="0">
              ${rowsHtml}
            </table>
          </td>
        </tr>
      </table>

      <a href="${esc(bookingUrl)}"
         style="display:inline-block;background-color:#103838;color:#ffffff;font-size:14px;font-weight:600;padding:12px 24px;border-radius:10px;text-decoration:none;">
        ${esc(c.button)}
      </a>
    `,
  });
}
