import type { IssuePaymentLinkReply } from "@/lib/bookings/issue-payment-link";
import { serviceNameIn } from "@/lib/services/service-name";
import { parseIsoDate, TIME_ZONE, type SupportedLocale } from "@/utils/format";
import type { PayableBooking } from "./payable-bookings";

/**
 * The payment link in the reply box (point 2.5 of the corrections): the team
 * picks one of the contact's bookings that wait for payment, the server makes
 * a signed link (`createPaymentLink`), and the screen puts a short text with
 * it INTO THE DRAFT, never sending it: a person reads it and presses Send.
 * Everything here is PURE; the action is called by the screen.
 *
 * The text goes to the CLIENT, so it is written in HER language (the link's
 * `locale`, the language of her record), whatever the dashboard's is. Its
 * words are in the copy files, one text per language
 * (`reply.payLink.text.<locale>`), in both dashboard files, so the screen
 * reads the one it needs; what this module makes are the values that go into
 * it.
 */

/** What the action answers: the library's reply, or the refusal of a token that is not the team's. */
export type PayLinkReply =
  IssuePaymentLinkReply | { ok: false; error: "session" };

type ReplyError = Extract<PayLinkReply, { ok: false }>["error"];

/**
 * Why a link was not made, as the screen says it: each answer of the action,
 * and `unknown` for the call that got no answer at all (the connection
 * dropped). Nothing is inserted for any of them.
 */
export type PayLinkNotice = ReplyError | "unknown";

/** For the copy test: every notice has a sentence in both languages. */
export const PAY_LINK_NOTICES = [
  "session",
  "invalid",
  "not_found",
  "forbidden",
  "failed",
  "not_open",
  "already_paid",
  "not_desk",
  "not_centre",
  "no_tier",
  "past",
  "unknown",
] as const satisfies readonly PayLinkNotice[];

const KNOWN: ReadonlySet<string> = new Set(PAY_LINK_NOTICES);

/** A link that was made: where it goes, the language of the text, and until when it works. */
export type MadeLink = {
  url: string;
  locale: SupportedLocale;
  /** UTC. */
  expiresAt: string;
};

export type ReadReply =
  { ok: true; link: MadeLink } | { ok: false; notice: PayLinkNotice };

/** What the reply box is told when it asks for a link: made (and in the draft), or why not. */
export type PayLinkOutcome =
  { ok: true } | { ok: false; notice: PayLinkNotice };

/** Whether the server's address is one that can be sent: `http` or `https`, as an address. */
function isSendable(address: unknown): address is string {
  if (typeof address !== "string" || address.trim() === "") return false;
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * The action's answer, as the screen uses it. An error it does not know (a
 * code added to the server) and an answer that is `ok` but with no usable
 * address or date are both «could not be made»: nothing is inserted from a
 * reply that cannot be trusted whole.
 */
export function readPayLinkReply(reply: PayLinkReply): ReadReply {
  if (!reply.ok) {
    return {
      ok: false,
      notice: KNOWN.has(reply.error) ? reply.error : "failed",
    };
  }
  if (
    !isSendable(reply.url) ||
    Number.isNaN(new Date(reply.expiresAt).getTime())
  ) {
    return { ok: false, notice: "failed" };
  }
  return {
    ok: true,
    link: {
      url: reply.url,
      locale: reply.locale === "es" ? "es" : "en",
      expiresAt: reply.expiresAt,
    },
  };
}

const INTL_LOCALE: Record<SupportedLocale, string> = {
  es: "es-ES",
  en: "en-GB",
};

/**
 * A day in words, in the language given: «sábado 12 de diciembre» /
 * «Saturday 12 December». Built from the parts, so the commas and «de» do not
 * depend on the browser's ICU version. `zone` is the zone the instant is read
 * in: UTC for a plain date (`parseIsoDate` gives midnight UTC), the Canaries
 * for an instant.
 */
export function dayLabel(
  date: Date,
  locale: SupportedLocale,
  zone: string,
): string {
  const parts = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((found) => found.type === type)?.value ?? "";
  const [weekday, day, month] = [part("weekday"), part("day"), part("month")];
  return locale === "es"
    ? `${weekday} ${day} de ${month}`
    : `${weekday} ${day} ${month}`;
}

/** The wall clock of an instant in the Canaries, `HH:MM`, winter and summer. */
export function canaryClock(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (type: string) =>
    parts.find((found) => found.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")}`;
}

/**
 * A service's name inside a sentence: the Spanish names are written with a
 * capital («Terapias manuales») and read oddly after «reserva de», so the
 * first letter is lowered unless the word starts with an acronym («IV»).
 * English names are title case and stay as they are.
 */
export function nameInSentence(name: string, locale: SupportedLocale): string {
  if (locale !== "es" || name.length < 2) return name;
  const second = name.charAt(1);
  if (second !== second.toLowerCase()) return name;
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** The values the client's text takes, all of it written in `link.locale`. */
export type PayLinkValues = {
  treatment: string;
  day: string;
  time: string;
  url: string;
  until_day: string;
  until_time: string;
};

export function payLinkValues(
  booking: PayableBooking,
  link: MadeLink,
): PayLinkValues {
  const day = parseIsoDate(booking.date);
  const until = new Date(link.expiresAt);
  return {
    treatment: nameInSentence(
      serviceNameIn(link.locale, {
        id: booking.serviceId,
        title: booking.serviceTitle,
      }),
      link.locale,
    ),
    day: day ? dayLabel(day, link.locale, "UTC") : booking.date,
    time: booking.time,
    url: link.url,
    until_day: dayLabel(until, link.locale, TIME_ZONE),
    until_time: canaryClock(until),
  };
}

/**
 * The draft with the text of the link after what is already there, on a
 * paragraph of its own: what was typed is kept, and nothing is sent. (The text
 * is a whole message, which has two lines of its own, so it is set apart by a
 * blank line; `draftWithLink` adds a bare address after one line break.)
 */
export function draftWithPayLink(draft: string, text: string): string {
  if (draft.trim() === "") return text;
  if (/\n\n$/.test(draft)) return `${draft}${text}`;
  if (/\n$/.test(draft)) return `${draft}\n${text}`;
  return `${draft}\n\n${text}`;
}
