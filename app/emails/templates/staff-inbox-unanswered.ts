import { emailBase, escapeHtml } from "./_base";

/**
 * To the office: clients wrote to the centre on WhatsApp and have waited past
 * the limit for an answer, in the hours the centre is open. Staff only and NOT
 * editable (it is not in the catalogue of Messages): a fixed notice from the
 * inbox's cron.
 *
 * WHAT IT CARRIES, and what it never will: HOW MANY are waiting, WHO (the name
 * the centre knows her by, else her WhatsApp profile name, else her number) and
 * since when, and a link to the panel. NEVER what they wrote: a client may tell
 * the centre things about her health, an email is copied and forwarded and kept
 * in inboxes, and the text of a message is for the administrators who read it
 * in the panel. The template does not even take the text as an input.
 *
 * Every name comes from outside (a contact's, or the profile name WhatsApp gives
 * a stranger who wrote to the number), so every one is escaped before it is
 * placed in the HTML, and the list is cut at `NAMES_SHOWN` so one long run of
 * clients cannot make the email unreadable.
 */

/** The names listed; the rest are counted. */
export const NAMES_SHOWN = 10;

/** One conversation that waits. */
export type WaitingConversation = {
  /** Already one line and cut: her name as the centre knows it. */
  name: string;
  /** Since when she waits, already written out in the centre's time (`6 dic, 22:40`). */
  since: string;
};

const COPY = {
  es: {
    kicker: "WhatsApp sin responder",
    title: (count: number) =>
      count === 1
        ? "Una conversación de WhatsApp espera respuesta"
        : `${count} conversaciones de WhatsApp esperan respuesta`,
    body: (minutes: number) =>
      `Llevan más de ${minutes} minutos sin que nadie les conteste. Ábrelas en el panel para responder.`,
    listHeading: "Esperan",
    since: (when: string) => `desde ${when}`,
    more: (count: number) => `y ${count} más`,
    privacy: "Este aviso no incluye lo que han escrito: se lee en el panel.",
    button: "Abrir la bandeja",
    preheader: (count: number) =>
      count === 1
        ? "Hay una conversación de WhatsApp sin responder."
        : `Hay ${count} conversaciones de WhatsApp sin responder.`,
  },
  en: {
    kicker: "WhatsApp unanswered",
    title: (count: number) =>
      count === 1
        ? "One WhatsApp conversation is waiting for an answer"
        : `${count} WhatsApp conversations are waiting for an answer`,
    body: (minutes: number) =>
      `They have waited more than ${minutes} minutes for somebody to answer. Open them in the dashboard to reply.`,
    listHeading: "Waiting",
    since: (when: string) => `since ${when}`,
    more: (count: number) => `and ${count} more`,
    privacy:
      "This notice does not include what they wrote: read it in the dashboard.",
    button: "Open the inbox",
    preheader: (count: number) =>
      count === 1
        ? "A WhatsApp conversation is unanswered."
        : `${count} WhatsApp conversations are unanswered.`,
  },
} as const;

/** The subject: how many, never who. */
export function staffInboxUnansweredSubject(
  count: number,
  locale: "es" | "en" = "es",
): string {
  return locale === "es"
    ? count === 1
      ? "WhatsApp: 1 conversación sin responder"
      : `WhatsApp: ${count} conversaciones sin responder`
    : count === 1
      ? "WhatsApp: 1 unanswered conversation"
      : `WhatsApp: ${count} unanswered conversations`;
}

export function staffInboxUnansweredEmail({
  locale = "es",
  total,
  waiting,
  minutes,
  panelUrl,
}: {
  locale?: "es" | "en";
  /** Everybody that waits, the ones not listed included. */
  total: number;
  /** The ones to name, oldest first; the email lists at most `NAMES_SHOWN`. */
  waiting: readonly WaitingConversation[];
  /** How long they have waited at least: the limit the cron judges by. */
  minutes: number;
  panelUrl: string;
}): string {
  const c = COPY[locale];
  const shown = waiting.slice(0, NAMES_SHOWN);
  const hidden = Math.max(0, total - shown.length);

  const rows = shown
    .map(
      (item, i) => `
    <tr>
      <td style="padding:6px 0;${i < shown.length - 1 || hidden > 0 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;font-weight:500;color:#103838;">${escapeHtml(item.name)}</td>
      <td style="padding:6px 0;${i < shown.length - 1 || hidden > 0 ? "border-bottom:1px solid #d7dbd9;" : ""}font-size:14px;color:#4a6767;text-align:right;white-space:nowrap;">${escapeHtml(c.since(item.since))}</td>
    </tr>`,
    )
    .join("");
  const more =
    hidden > 0
      ? `
    <tr>
      <td colspan="2" style="padding:6px 0;font-size:14px;color:#4a6767;">${escapeHtml(c.more(hidden))}</td>
    </tr>`
      : "";

  return emailBase({
    locale,
    preheader: escapeHtml(c.preheader(total)),
    body: `
      <p style="margin:0 0 8px;font-size:14px;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${escapeHtml(c.kicker)}</p>
      <h1 style="margin:0 0 16px;font-size:24px;font-weight:600;color:#103838;line-height:1.3;">
        ${escapeHtml(c.title(total))}
      </h1>
      <p style="margin:0 0 24px;font-size:16px;color:#335554;line-height:1.6;">
        ${escapeHtml(c.body(minutes))}
      </p>

      <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f2ed;border-radius:8px;border:1px solid #d7dbd9;margin-bottom:24px;">
        <tr>
          <td style="padding:20px 24px;">
            <p style="margin:0 0 14px;font-size:13px;font-weight:600;color:#4a6767;text-transform:uppercase;letter-spacing:1px;">${escapeHtml(c.listHeading)}</p>
            <table width="100%" cellpadding="0" cellspacing="0">
              ${rows}${more}
            </table>
          </td>
        </tr>
      </table>

      <a href="${escapeHtml(panelUrl)}"
         style="display:inline-block;background-color:#103838;color:#ffffff;font-size:14px;font-weight:600;padding:12px 24px;border-radius:10px;text-decoration:none;">
        ${escapeHtml(c.button)}
      </a>

      <p style="margin:24px 0 0;font-size:13px;color:#4a6767;line-height:1.5;">
        ${escapeHtml(c.privacy)}
      </p>
    `,
  });
}
