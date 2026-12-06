import type { CampaignTrigger } from "@/types/campaign";
import { formatLongDate } from "@/lib/format-date";
import { serviceLocaleOf, serviceNameIn } from "@/lib/services/service-name";
import type { Appointment, Recipient, VisitInfo } from "./audience-filter";

/**
 * Which recipients an automated campaign owes an email to today, and under
 * which cycle key. Pure: the runner loads the segment and the posts, this
 * decides, the runner inserts and sends. The unique index on
 * (campaign_id, email, cycle) makes every decision idempotent — asking twice
 * on the same day inserts nothing new.
 */

export type Due = {
  recipient: Recipient;
  /** "" for once-ever rules; a year, a date or a post id for repeating ones. */
  cycle: string;
  vars?: Record<string, string>;
};

export type BlogPostSummary = {
  id: string;
  publishedAt: string;
  title: Record<"en" | "es", string>;
  excerpt: Record<"en" | "es", string>;
  url: Record<"en" | "es", string>;
};

/**
 * The variables a message can use to talk about a visit: `{{service}}`,
 * `{{session_type}}`, `{{date}}` and `{{time}}`. A piece the booking lacks is
 * left out, so it reads as empty (an email) or a dash (WhatsApp).
 *
 * The date is localised to the recipient with the same helper the booking
 * notices use; the time is the saved `HH:MM` (already cut by `foldVisits`).
 * Nothing here converts between time zones: these are the wall-clock strings
 * the centre's clients booked.
 *
 * Note: `{{service}}`, `{{session_type}}`, `{{date}}` and `{{time}}` in an
 * email body are therefore filled in `after_booking` and `first_visit`
 * campaigns; before, a token of those names rendered as empty.
 */
function visitVars(
  visit: VisitInfo | null | undefined,
  locale: Recipient["language"],
): Record<string, string> | undefined {
  if (!visit) return undefined;
  const vars: Record<string, string> = {};
  const set = (key: string, value: string | null | undefined) => {
    const text = (value ?? "").trim();
    if (text) vars[key] = text;
  };
  // Stored in English: named in the recipient's language.
  set(
    "service",
    serviceNameIn(serviceLocaleOf(locale), {
      id: visit.serviceId,
      title: visit.service,
    }),
  );
  set("session_type", visit.sessionType);
  const date = formatLongDate(visit.date, locale);
  // `formatLongDate` answers "Invalid Date" for a malformed day: better no
  // date than that on a client's phone.
  if (date !== "Invalid Date") set("date", date);
  set("time", visit.time);
  return Object.keys(vars).length > 0 ? vars : undefined;
}

/** `vars` only when there is something to say, so the field stays absent. */
const withVars = (vars: Record<string, string> | undefined) =>
  vars ? { vars } : {};

/**
 * How late an appointment notice may still go, past its moment. The cron runs
 * every 15 minutes, so a notice is normally at most one tick late.
 *
 * Without a bound the rule would send whatever it found "due": a booking
 * confirmed 30 minutes before it starts would set off every 48 h, 24 h and 2 h
 * campaign at once (three messages in a row with three different deadlines),
 * and a campaign paused for three days would send three days of arrears the
 * moment it was resumed (`activated_at` is kept on resume).
 *
 * The compromise: if the cron is down for longer than the bound, that notice
 * is LOST rather than sent out of time. A reminder that arrives after the
 * moment it was for is worse than none, and the instant confirmation covers
 * the last-minute bookings.
 *
 * Before the visit: 45 minutes, three ticks of the cron. After it: 3 hours,
 * enough to ride out an outage without sending a thank-you a day late.
 */
export const GRACE_BEFORE_MS = 45 * 60_000;
export const GRACE_AFTER_MS = 3 * 3_600_000;

/** A whole number of hours, at least one, or null: what the engine can time. */
const whole = (hours: number | undefined): number | null =>
  Number.isInteger(hours) && (hours as number) >= 1 ? (hours as number) : null;

/**
 * The bookings of the recipients that `pick` says are due, one `Due` each with
 * the booking as its cycle: the unique index on (campaign, phone, cycle) then
 * makes one notice per booking whatever the number of runs, and one client
 * with two due bookings has two rows. `services`, when it names any, keeps only
 * the bookings of those services.
 */
function appointmentsDue(
  recipients: Recipient[],
  services: string[],
  pick: (appointment: Appointment) => Appointment | null,
): Due[] {
  const due: Due[] = [];
  for (const recipient of recipients) {
    for (const appointment of recipient.appointments ?? []) {
      if (
        services.length > 0 &&
        !(appointment.serviceId && services.includes(appointment.serviceId))
      ) {
        continue;
      }
      if (!pick(appointment)) continue;
      due.push({
        recipient,
        cycle: appointment.id,
        ...withVars(visitVars(appointment.visit, recipient.language)),
      });
    }
  }
  return due;
}

/** YYYY-MM-DD in Atlantic/Canary, where the centre and its clients live. */
export function localDay(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Atlantic/Canary" });
}

const DAY_MS = 86_400_000;

function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  return new Date(d.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** "MM-DD" of a YYYY-MM-DD, for once-a-year matches. */
const monthDay = (day: string) => day.slice(5, 10);

export function dueRecipients({
  trigger,
  recipients,
  activatedAt,
  now,
  posts = [],
  services = [],
}: {
  trigger: CampaignTrigger;
  /** The campaign's segment, resolved now. */
  recipients: Recipient[];
  activatedAt: string;
  now: Date;
  /** Published blog posts, for `new_blog_post`. */
  posts?: BlogPostSummary[];
  /**
   * The campaign's service condition, for the appointment notices: they filter
   * the BOOKINGS by it, one by one, not the client.
   */
  services?: string[];
}): Due[] {
  const today = localDay(now);
  const year = today.slice(0, 4);

  switch (trigger.event) {
    // Once, to whoever is in the segment. New entrants are picked up on the
    // next run; the cycle "" keeps everybody at one email ever.
    case "segment_entry":
      return recipients.map((recipient) => ({ recipient, cycle: "" }));

    // Whoever subscribed since the campaign went live (on WhatsApp: whoever
    // agreed to receive news there). Older subscribers are not greeted late: a
    // welcome three months on reads as a mistake.
    case "newsletter_subscribed":
      return recipients
        .filter(
          (r) =>
            r.subscribedAt &&
            // Instants, not text: `Z` and `+00:00` (and a fraction or not)
            // write the same moment differently.
            Date.parse(r.subscribedAt) >= Date.parse(activatedAt),
        )
        .map((recipient) => ({
          recipient,
          // "" for the newsletter; a WhatsApp consent brings its own, so a
          // fresh consent after a STOP is welcomed once more.
          cycle: recipient.subscriptionCycle ?? "",
        }));

    // N days after the most recent booking. Keyed by that booking's date, so
    // a client who comes back next month is written to again for that visit.
    case "after_booking": {
      const days = trigger.days ?? 0;
      return recipients
        .filter(
          (r) =>
            r.lastBookingDate && addDays(r.lastBookingDate, days) === today,
        )
        .map((recipient) => ({
          recipient,
          cycle: recipient.lastBookingDate ?? "",
          ...withVars(visitVars(recipient.lastVisit, recipient.language)),
        }));
    }

    // Once in a lifetime, N hours after the end of the first confirmed visit —
    // of the campaign's session type when it names one, of any otherwise.
    // Older first visits are left alone: switching the campaign on must not
    // write to everyone who ever came.
    case "first_visit": {
      const delayMs = (trigger.hours ?? 0) * 3_600_000;
      const { tierId } = trigger;
      return recipients
        .filter((r) => {
          const firstEnd = tierId
            ? r.firstVisitEndsAtByTier?.[tierId]
            : r.firstVisitEndsAt;
          if (!firstEnd) return false;
          const ends = Date.parse(firstEnd);
          return (
            ends >= Date.parse(activatedAt) && ends + delayMs <= now.getTime()
          );
        })
        .map((recipient) => ({
          recipient,
          cycle: "",
          ...withVars(
            visitVars(
              tierId
                ? recipient.firstVisitByTier?.[tierId]
                : recipient.firstVisit,
              recipient.language,
            ),
          ),
        }));
    }

    // An appointment notice: one per booking, N hours before it starts. Every
    // confirmed booking of the client counts, not only the next one. Due in the
    // `GRACE_BEFORE_MS` after the moment it is N hours away (and never once the
    // visit has started), and only when that moment is not older than the
    // campaign: switching it on does not message the bookings that were already
    // inside the window.
    case "before_visit":
      return appointmentsDue(recipients, services, (a) => {
        if (a.status !== "confirmed") return null;
        const starts = Date.parse(a.startsAt);
        const hours = whole(trigger.hours);
        if (hours === null) return null;
        const notice = starts - hours * 3_600_000;
        return notice <= now.getTime() &&
          now.getTime() - notice <= GRACE_BEFORE_MS &&
          now.getTime() < starts &&
          notice >= Date.parse(activatedAt)
          ? a
          : null;
      });

    // N hours after a booking ends (confirmed, or completed once it is over),
    // due in the `GRACE_AFTER_MS` after that moment, under the same rule about
    // not reaching back before activation.
    case "after_visit":
      return appointmentsDue(recipients, services, (a) => {
        if (a.status !== "confirmed" && a.status !== "completed") return null;
        const hours = whole(trigger.hours);
        if (hours === null) return null;
        const notice = Date.parse(a.endsAt) + hours * 3_600_000;
        return notice <= now.getTime() &&
          now.getTime() - notice <= GRACE_AFTER_MS &&
          notice >= Date.parse(activatedAt)
          ? a
          : null;
      });

    case "birthday":
      return recipients
        .filter((r) => r.birthdate && monthDay(r.birthdate) === monthDay(today))
        .map((recipient) => ({ recipient, cycle: year }));

    // The anniversary of the first visit, from the second year on.
    case "first_booking_anniversary":
      return recipients
        .filter(
          (r) =>
            r.firstBookingDate &&
            monthDay(r.firstBookingDate) === monthDay(today) &&
            r.firstBookingDate.slice(0, 4) < year,
        )
        .map((recipient) => ({ recipient, cycle: year }));

    // One email per post published since activation, to the whole segment,
    // carrying the post's title, excerpt and link in the recipient's language.
    case "new_blog_post":
      return posts
        .filter((post) => post.publishedAt >= activatedAt)
        .flatMap((post) =>
          recipients.map((recipient) => ({
            recipient,
            cycle: post.id,
            vars: {
              post_title: post.title[recipient.language],
              post_excerpt: post.excerpt[recipient.language],
              post_url: post.url[recipient.language],
            },
          })),
        );

    default:
      return [];
  }
}
