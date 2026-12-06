import { emailBase, escapeHtml, resumeButton } from "./_base";

/**
 * The web booking whose payment never arrived: the expiry cron has released
 * it, so the booking was NOT made and its hour is free again. One email, with
 * a button that takes her back to the form filled in with the same values, on
 * the last step, to pay (`resumeUrl`, a signed token valid 72 hours).
 *
 * The first email of the public form is the paid confirmation; until the
 * money arrives nothing else is sent, and this is what is sent when it never
 * does (owner's decision, 2026-12-06). Editable from Settings as
 * `booking_payment_incomplete`; this is what goes out while nobody edits it.
 *
 * Everything that comes from the booking is escaped: the public form let a
 * stranger choose some of it.
 */

/** The subject it goes out with while nobody has edited the message. */
export function bookingPaymentIncompleteSubject(locale: "en" | "es"): string {
  return locale === "es"
    ? "No se ha completado el pago de tu reserva"
    : "The payment for your booking was not completed";
}

export function bookingPaymentIncompleteEmail({
  name,
  service,
  date,
  time,
  resumeUrl,
  locale = "es",
}: {
  name: string;
  service: string;
  /** Already formatted, with the weekday, as the other booking emails print it. */
  date: string;
  time: string;
  resumeUrl: string;
  locale?: "en" | "es";
}): string {
  const n = escapeHtml(name);
  const s = escapeHtml(service);
  const d = escapeHtml(date);
  const t = escapeHtml(time);

  if (locale === "es") {
    return emailBase({
      locale,
      preheader: `Tu reserva de ${s} del ${d} no se ha completado.`,
      body: `
        <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">Pago no completado</p>
        <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
          ${n}, tu reserva no se ha completado
        </h1>
        <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">
          No hemos recibido el pago de tu sesión de ${s} del ${d} a las ${t}, así que la reserva no se ha realizado y esa hora ha quedado libre. Si todavía quieres esa cita, puedes retomarla con los mismos datos y pagar en un momento:
        </p>

        ${resumeButton(resumeUrl, locale)}

        <p style="margin:0;font-size:14px;color:#4a6767;line-height:1.6;">
          El enlace es válido durante 72 horas. Si para entonces esa hora ya está ocupada, podrás elegir otra.
        </p>
      `,
    });
  }

  return emailBase({
    locale,
    preheader: `Your ${s} booking on ${d} was not completed.`,
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">Payment not completed</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
        ${n}, your booking was not completed
      </h1>
      <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">
        We did not receive the payment for your ${s} session on ${d} at ${t}, so the booking was not made and that time is free again. If you still want that appointment, you can resume it with the same details and pay in a moment:
      </p>

      ${resumeButton(resumeUrl, locale)}

      <p style="margin:0;font-size:14px;color:#4a6767;line-height:1.6;">
        The link is valid for 72 hours. If that time has been taken by then, you will be able to choose another.
      </p>
    `,
  });
}
