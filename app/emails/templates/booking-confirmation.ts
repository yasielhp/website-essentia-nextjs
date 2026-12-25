import {
  EMAIL_ADDRESS,
  googleCalendarUrl,
  calendarButton,
  consentBlock,
  escapeHtml,
} from "./_base";
import { formatPrice } from "@/utils/format";

export function bookingConfirmationEmail({
  name,
  serviceName,
  date,
  time,
  duration,
  dateIso,
  locale = "en",
  paidEur,
  owedEur,
  gift = false,
  consentUrl,
}: {
  name: string;
  serviceName: string;
  date: string;
  time: string;
  duration: string;
  dateIso?: string;
  locale?: "en" | "es";
  /** What was charged online for this booking. */
  paidEur?: number;
  /**
   * What is still owed at the centre; 0 or absent when nothing is. Online the
   * whole price is paid since 2026-11-24, so only a booking made with a
   * deposit before then still gets the balance line.
   */
  owedEur?: number;
  /** Paid for with a gift card: no amount, and no money to give back. */
  gift?: boolean;
  /** Where a client who has not signed yet fills in their consent. */
  consentUrl?: string | null;
}): string {
  const isEs = locale === "es";

  const labels = isEs
    ? {
        title: "Reserva confirmada",
        heading: `Tu reserva ha sido confirmada, ${escapeHtml(name)}`,
        intro:
          "Estamos deseando verte. Aquí tienes los detalles de tu próxima sesión.",
        sectionLabel: "Detalles de la sesión",
        service: "Servicio",
        date: "Fecha",
        time: "Hora",
        duration: "Duración",
        paid: "Pagado",
        owed: "Pendiente de pago en el centro",
        owedNote: "El resto se abona el día de la sesión.",
        locationLabel: "Ubicación",
        locationLine1: "Rambla de Santa Cruz, 83",
        locationLine2: "38004 Santa Cruz de Tenerife",
        giftCard: "Tarjeta regalo",
        footer: gift
          ? "Para cambiar o cancelar tu cita, escríbenos hasta 24 horas antes de la sesión; si la cancelas, tu tarjeta regalo vuelve a estar disponible dentro de su plazo de validez. Dentro de las 24 horas previas, o si no acudes, la tarjeta se da por usada."
          : "Para cambiar o cancelar tu cita, escríbenos hasta 24 horas antes de la sesión; si la cancelas, te devolvemos el importe pagado. Dentro de las 24 horas previas, o si no acudes, no hay reembolso.",
        footerAddress: EMAIL_ADDRESS,
      }
    : {
        title: "Booking Confirmed",
        heading: `Your booking is confirmed, ${escapeHtml(name)}`,
        intro:
          "We look forward to seeing you. Here are the details of your upcoming session.",
        sectionLabel: "Session details",
        service: "Service",
        date: "Date",
        time: "Time",
        duration: "Duration",
        paid: "Paid",
        owed: "Due at the centre",
        owedNote: "The balance is paid on the day of your session.",
        locationLabel: "Location",
        locationLine1: "Rambla de Santa Cruz, 83",
        locationLine2: "38004 Santa Cruz de Tenerife",
        giftCard: "Gift card",
        footer: gift
          ? "To change or cancel your appointment, write to us up to 24 hours before the session; if you cancel, your gift card becomes available again within its validity period. Within the last 24 hours, or if you do not turn up, the card counts as used."
          : "To change or cancel your appointment, write to us up to 24 hours before the session; if you cancel, we refund what you paid. Within the last 24 hours, or if you do not turn up, there is no refund.",
        footerAddress: EMAIL_ADDRESS,
      };

  const hasOwed = owedEur != null && owedEur > 0;
  const rowStyle = (last: boolean) =>
    `padding:6px 0;${last ? "" : "border-bottom:1px solid #d7dbd9;"}font-size:14px;`;
  const paymentRows = [
    gift ? [labels.paid, labels.giftCard] : null,
    paidEur != null && paidEur > 0
      ? [labels.paid, formatPrice(paidEur, locale)]
      : null,
    hasOwed ? [labels.owed, formatPrice(owedEur, locale)] : null,
  ].filter((row): row is string[] => row !== null);
  const paymentHtml = paymentRows
    .map(
      ([label, value], i) => `
                      <tr>
                        <td style="${rowStyle(i === paymentRows.length - 1)}color:#4a6767;">${label}</td>
                        <td style="${rowStyle(i === paymentRows.length - 1)}font-weight:500;color:#103838;">${value}</td>
                      </tr>`,
    )
    .join("");

  const calBtn = dateIso
    ? calendarButton(
        googleCalendarUrl({
          dateIso,
          time,
          service: serviceName,
          duration,
          location: EMAIL_ADDRESS,
        }),
        locale,
      )
    : "";

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Booking Confirmed</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet" />
</head>
<body style="margin:0;padding:0;background-color:#f5f2ed;font-family:'DM Sans',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;padding:40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #d7dbd9;">

          <!-- Header -->
          <tr>
            <td style="background-color:#103838;padding:24px 32px;text-align:center;">
              <span style="font-family:'DM Sans',sans-serif;font-size:18px;font-weight:600;color:#ffffff;letter-spacing:4px;text-transform:uppercase;">ESSENTIA</span>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${labels.title}</p>
              <h1 style="margin:0 0 24px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
                ${labels.heading}
              </h1>
              <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">
                ${labels.intro}
              </p>

              <!-- Booking details -->
              <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
                <tr>
                  <td style="padding:20px 24px;">
                    <p style="margin:0 0 14px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${labels.sectionLabel}</p>
                    <table width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="padding:6px 0;border-bottom:1px solid #d7dbd9;font-size:14px;color:#4a6767;width:40%;">${labels.service}</td>
                        <td style="padding:6px 0;border-bottom:1px solid #d7dbd9;font-size:14px;font-weight:500;color:#103838;">${serviceName}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;border-bottom:1px solid #d7dbd9;font-size:14px;color:#4a6767;">${labels.date}</td>
                        <td style="padding:6px 0;border-bottom:1px solid #d7dbd9;font-size:14px;font-weight:500;color:#103838;">${date}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;border-bottom:1px solid #d7dbd9;font-size:14px;color:#4a6767;">${labels.time}</td>
                        <td style="padding:6px 0;border-bottom:1px solid #d7dbd9;font-size:14px;font-weight:500;color:#103838;">${time}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;${paymentRows.length ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;color:#4a6767;">${labels.duration}</td>
                        <td style="padding:6px 0;${paymentRows.length ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;font-weight:500;color:#103838;">${duration}</td>
                      </tr>${paymentHtml}
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Location -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
                <tr>
                  <td style="padding:0;">
                    <p style="margin:0 0 4px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${labels.locationLabel}</p>
                    <p style="margin:0;font-size:15px;color:#103838;line-height:1.5;">
                      ${labels.locationLine1}<br />
                      ${labels.locationLine2}
                    </p>
                  </td>
                </tr>
              </table>

              ${hasOwed ? `<p style="margin:0 0 20px;font-size:14px;color:#335554;line-height:1.6;">${labels.owedNote}</p>` : ""}

              ${calBtn}
              ${consentBlock(consentUrl, locale)}

              <p style="margin:${calBtn ? "20px" : "0"} 0 0;font-size:14px;color:#4a6767;line-height:1.6;">
                ${labels.footer}
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #d7dbd9;">
              <p style="margin:0;font-size:13px;color:#4a6767;line-height:1.5;">
                Essentia &mdash; Longevity Center &amp; Social Wellness Club, Tenerife<br />
                ${labels.footerAddress}
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
