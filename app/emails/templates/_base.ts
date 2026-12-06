import { escapeHtml } from "@/lib/campaigns/body-html";

/** Shared HTML shell for all Essentia transactional emails. */
/** The studio's street address, as every transactional email prints it. */
export const EMAIL_ADDRESS =
  "Rambla de Santa Cruz, 83, 38004 Santa Cruz de Tenerife";

export function emailBase({
  preheader,
  body,
  locale = "en",
  footerExtra = "",
}: {
  preheader: string;
  body: string;
  locale?: "en" | "es";
  /** HTML set under the address — a campaign's unsubscribe line, say. */
  footerExtra?: string;
}): string {
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Essentia</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet" />
</head>
<body style="margin:0;padding:0;background-color:#f5f2ed;font-family:'DM Sans',sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</div>
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;padding:40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #d7dbd9;">

          <!-- Header -->
          <tr>
            <td style="background-color:#103838;padding:24px 32px;text-align:center;">
              <img src="https://www.essentiawellnessclub.com/logo-email.png" alt="Essentia" width="200" style="display:block;margin:0 auto;height:auto;border:0;" />
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:32px;">
              ${body}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #d7dbd9;text-align:center;">
              <p style="margin:0;font-size:13px;color:#4a6767;line-height:1.5;text-align:center;">
                Essentia &mdash; Longevity Center &amp; Social Wellness Club, Tenerife<br />
                ${EMAIL_ADDRESS}
              </p>${footerExtra}
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Builds a Google Calendar "add event" URL from raw ISO date + HH:MM time.
 * Dates are passed as floating local time (no Z) — Google Calendar shows them
 * as-is in the user's local timezone.
 */
export function googleCalendarUrl({
  dateIso,
  time,
  service,
  duration,
  location,
}: {
  dateIso: string;
  time: string;
  service: string;
  duration?: string | null;
  /** Street address for the invite; `EMAIL_ADDRESS` unless a session happens elsewhere. */
  location?: string;
}): string {
  const [y, mo, d] = dateIso.split("-");
  const [hh, mm] = time.split(":");
  const startStr = `${y}${mo}${d}T${hh}${mm}00`;

  const durationMins = duration ? parseInt(duration, 10) || 60 : 60;
  const endMs =
    Date.UTC(
      parseInt(y),
      parseInt(mo) - 1,
      parseInt(d),
      parseInt(hh),
      parseInt(mm),
      0,
    ) +
    durationMins * 60_000;
  const e = new Date(endMs);
  const endStr = `${e.getUTCFullYear()}${String(e.getUTCMonth() + 1).padStart(2, "0")}${String(e.getUTCDate()).padStart(2, "0")}T${String(e.getUTCHours()).padStart(2, "0")}${String(e.getUTCMinutes()).padStart(2, "0")}00`;

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `Essentia – ${service}`,
    dates: `${startStr}/${endStr}`,
    details:
      "Essentia Wellness Club · essentiawellnessclub.com · +34 634 09 12 95",
    ...(location ? { location } : {}),
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Renders an "Add to Google Calendar" CTA button. */
export function calendarButton(
  url: string,
  locale: "en" | "es" = "en",
): string {
  const label =
    locale === "es" ? "Añadir al calendario" : "Add to Google Calendar";
  return `
  <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px;">
    <tr>
      <td align="center">
        <a href="${url}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;padding:12px 28px;background-color:#103838;color:#f5f2ed;text-decoration:none;border-radius:8px;font-size:14px;font-weight:500;letter-spacing:0.02em;">
          ${label}
        </a>
      </td>
    </tr>
  </table>`;
}

/**
 * The cancellation line.
 *
 * Deliberately a text link and not a button: it is the escape hatch, not the
 * point of the email, and a second dark button next to "Add to calendar" reads
 * as an equal choice. Says the policy so the click is an informed one.
 */
export function cancellationLink(
  url: string,
  locale: "en" | "es" = "en",
): string {
  const copy =
    locale === "es"
      ? {
          text: "¿No puedes venir? Cancela o cambia tu cita hasta 24 horas antes; si la cancelas, te devolvemos lo que hayas pagado.",
          link: "Cancelar mi cita",
        }
      : {
          text: "Cannot make it? Cancel or change your appointment up to 24 hours before; if you cancel, we refund what you paid.",
          link: "Cancel my appointment",
        };

  return `
  <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;">
    <tr>
      <td align="center">
        <p style="margin:0 0 6px;font-size:13px;color:#4a6767;line-height:1.6;">${copy.text}</p>
        <a href="${url}" target="_blank" rel="noopener noreferrer"
           style="font-size:13px;color:#335554;text-decoration:underline;">${copy.link}</a>
      </td>
    </tr>
  </table>`;
}

/** Renders the booking details card (service / session type / date / time / duration). */
export function bookingDetailsCard({
  service,
  sessionType,
  date,
  time,
  duration,
  locale = "en",
}: {
  service: string;
  sessionType?: string | null;
  date: string;
  time: string;
  duration?: string | null;
  locale?: "en" | "es";
}): string {
  const t =
    locale === "es"
      ? {
          sectionLabel: "Detalles de la sesión",
          service: "Servicio",
          sessionType: "Tipo de sesión",
          date: "Fecha",
          time: "Hora",
          duration: "Duración",
        }
      : {
          sectionLabel: "Session details",
          service: "Service",
          sessionType: "Session type",
          date: "Date",
          time: "Time",
          duration: "Duration",
        };

  const rows: [string, string][] = [
    [t.service, service],
    ...(sessionType ? [[t.sessionType, sessionType] as [string, string]] : []),
    [t.date, date],
    [t.time, time],
    ...(duration ? [[t.duration, duration] as [string, string]] : []),
  ];

  const rowsHtml = rows
    .map(
      ([label, value], i) => `
    <tr>
      <td style="padding:6px 0;${i < rows.length - 1 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;color:#4a6767;width:40%;">${label}</td>
      <td style="padding:6px 0;${i < rows.length - 1 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;font-weight:500;color:#103838;">${value}</td>
    </tr>`,
    )
    .join("");

  return `
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
    <tr>
      <td style="padding:20px 24px;">
        <p style="margin:0 0 14px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${t.sectionLabel}</p>
        <table width="100%" cellpadding="0" cellspacing="0">
          ${rowsHtml}
        </table>
      </td>
    </tr>
  </table>`;
}

/**
 * Asks a new client to sign the informed consent before their first session.
 * Empty when there is no link, so callers can drop it in unconditionally.
 */
export function consentBlock(
  url: string | null | undefined,
  locale: "en" | "es" = "en",
): string {
  if (!url) return "";
  const es = locale === "es";
  return `
  <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px;background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;">
    <tr>
      <td style="padding:20px 24px;">
        <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">
          ${es ? "Antes de tu primera sesión" : "Before your first session"}
        </p>
        <p style="margin:0 0 16px;font-size:14px;color:#335554;line-height:1.6;">
          ${
            es
              ? "Rellena tu consentimiento informado. Solo lo haces una vez y nos ayuda a cuidarte mejor."
              : "Please complete your informed consent. You only do it once and it helps us take better care of you."
          }
        </p>
        <a href="${url}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;padding:12px 28px;background-color:#103838;color:#f5f2ed;text-decoration:none;border-radius:8px;font-size:14px;font-weight:500;letter-spacing:0.02em;">
          ${es ? "Rellenar consentimiento" : "Complete consent"}
        </a>
      </td>
    </tr>
  </table>`;
}

/**
 * The button that takes a client back to the booking form, filled in with the
 * booking whose payment never arrived, to pay it. Empty when there is no link,
 * so callers can drop it in unconditionally. The address is the server's own
 * (a signed token on the app's origin) and is escaped where it lands.
 */
export function resumeButton(
  url: string | null | undefined,
  locale: "en" | "es" = "en",
): string {
  if (!url) return "";
  const label = locale === "es" ? "Retomar mi reserva" : "Resume my booking";
  return `
  <table width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 28px;">
    <tr>
      <td align="center">
        <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;padding:12px 28px;background-color:#103838;color:#f5f2ed;text-decoration:none;border-radius:8px;font-size:14px;font-weight:500;letter-spacing:0.02em;">
          ${label}
        </a>
      </td>
    </tr>
  </table>`;
}

/**
 * Text that came from a person, made safe to sit inside the HTML. One copy for
 * the transactional emails and the campaign renderer.
 */
export { escapeHtml } from "@/lib/campaigns/body-html";
