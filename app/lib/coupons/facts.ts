import { getAdminClient } from "@/lib/insforge-admin";
import { readAllPages } from "@/lib/campaigns/paged-read";
import type { ConditionFacts } from "@/lib/campaigns/conditions";
import { normalizeEmail } from "@/utils/contact";

/**
 * What the conditions of a coupon read about the person who is paying: her
 * contact (language, newsletter) and her bookings (how many, which services,
 * the last one). The same `ConditionFacts` the campaign audience filters on,
 * so a coupon "for new clients" and a segment "never booked" are decided by
 * the one engine (`conditionsMatch`).
 *
 * It is NOT the campaign resolver's count. `audience.ts` counts every booking
 * that is not cancelled, drafts and pending ones included, and a client is
 * promoted the moment her booking turns `pending`, BEFORE she pays: judged
 * that way nobody would ever be new at the payment step. Here a booking
 * counts only when it is `confirmed` or `completed`, and the one being paid
 * (`excludeBookingId`) never counts. An abandoned draft and a cancelled
 * booking leave her new; a confirmed one does not (design 2026-11-28, §11
 * rule 3).
 *
 * The same rule holds for a SAVED SEGMENT used as a coupon's audience: its
 * "never booked", "has booked", services and "last booking" are counted over
 * confirmed and completed bookings only, while the segment screen's own counts
 * (the audience resolver) include pending ones. The two can disagree about the
 * same person on purpose; the dashboard says so where it shows a coupon's
 * audience.
 *
 * `excludeBookingId` is for a caller that holds a booking it has VERIFIED (a
 * claim). The judge (`validate.ts`) never passes one: the booking being paid
 * is a draft or pending one, which is never counted anyway, and an id from a
 * request body could only make a returning client look new.
 *
 * SERVER ONLY: it reads through the admin client, which sees every contact.
 * What it returns must never reach the browser (it says whether an address has
 * bought before).
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export type BuyerFacts = {
  /** The contact that carries this address, or null when she has none. */
  contactId: string | null;
  facts: ConditionFacts;
};

/** The longest an e-mail address can be (RFC 5321: 254 octets). */
const MAX_ADDRESS_LENGTH = 254;

/** The statuses that make a client "not new" for a coupon. Nothing else does. */
export const COUNTED_BOOKING_STATUSES = ["confirmed", "completed"] as const;

type ContactRow = {
  id: string;
  email: string | null;
  preferred_language: string | null;
  newsletter_subscribed: boolean | null;
  newsletter_unsubscribed_at: string | null;
};

type BookingRow = {
  id: string;
  contact_id: string | null;
  email: string | null;
  service_id: string | null;
  date: string | null;
  status: string | null;
};

/**
 * A LIKE pattern that holds the address as written, with `%` on both sides:
 * the address typed by hand in a booking can carry spaces at its edges (the
 * desk's rows are not normalised), which an exact match would miss, and a
 * client counted as new because of a stray space is a discount she was not
 * owed. `%`, `_` and `\` are wildcards to ILIKE, so they are escaped (the way
 * `public-booking.ts` writes `likeLiteral`); the read is then a candidate list
 * and the exact decision is made in JS, on the NORMALISED address, below.
 */
function containing(email: string): string {
  return `%${email.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const EMPTY_FACTS: ConditionFacts = {
  language: null,
  newsletter: false,
  serviceIds: [],
  bookingsCount: 0,
  lastBookingDate: null,
};

/**
 * The facts about the person behind `email`, or `"failed"` when any read fails
 * (the caller must then fail CLOSED: a person whose history could not be read
 * is neither new nor subscribed). Never throws.
 *
 * An address that cannot be one is also `"failed"`: empty once normalised
 * (with nothing to look up, "no history" would make a stranger of everybody),
 * with no `@`, or longer than 254 characters (the most an address can be): the
 * reads below match it as `%address%`, and on a public path a long or
 * meaningless string would only make the database scan for nothing.
 *
 * So is an address that two contacts carry once normalised. `contacts_email_key`
 * is case-sensitive, so `Ana@x.com` and `ana@x.com` can coexist, and there is
 * no way to tell which of them is the buyer: her language and her newsletter
 * choice are unknown, and a coupon must not pick the friendlier one.
 *
 * Reads are paged (`readAllPages`, in order of `id`): the database answers a
 * thousand rows at most per request, so one read would quietly come back short.
 * The bound is `readAllPages`' own: a person with more than 10 000 bookings is
 * an error, never a cut list.
 */
export async function loadBuyerFacts(
  email: string | null | undefined,
  options: { excludeBookingId?: string | null; db?: Db } = {},
): Promise<BuyerFacts | "failed"> {
  const address = normalizeEmail(email);
  if (
    address === null ||
    !address.includes("@") ||
    address.length > MAX_ADDRESS_LENGTH
  ) {
    return "failed";
  }

  try {
    const db = options.db ?? getAdminClient().database;
    const pattern = containing(address);

    // The contact: addresses are stored lower case today, but the match is the
    // normalised one anyway, so a row written otherwise is still hers.
    const contacts = await readAllPages<ContactRow>(
      "[coupon facts] contacts",
      (from, to) =>
        db
          .from("contacts")
          .select(
            "id, email, preferred_language, newsletter_subscribed, newsletter_unsubscribed_at",
          )
          .ilike("email", pattern)
          .order("id", { ascending: true })
          .range(from, to),
    );
    const matching = contacts.filter(
      (row) => normalizeEmail(row.email) === address,
    );
    // Two contacts under one normalised address: see the doc above.
    if (matching.length > 1) return "failed";
    const contact = matching[0] ?? null;

    // Her bookings: by the contact's id (the desk sets it) AND by address
    // (most desk bookings never did). Two reads, never one `or(...)` string:
    // the address is typed by a visitor and would be written into its syntax.
    const bookingSelect = "id, contact_id, email, service_id, date, status";
    const [byContact, byAddress] = await Promise.all([
      contact
        ? readAllPages<BookingRow>(
            "[coupon facts] bookings by contact",
            (from, to) =>
              db
                .from("bookings")
                .select(bookingSelect)
                .eq("contact_id", contact.id)
                .in("status", [...COUNTED_BOOKING_STATUSES])
                .order("id", { ascending: true })
                .range(from, to),
          )
        : Promise.resolve<BookingRow[]>([]),
      readAllPages<BookingRow>(
        "[coupon facts] bookings by address",
        (from, to) =>
          db
            .from("bookings")
            .select(bookingSelect)
            .ilike("email", pattern)
            .in("status", [...COUNTED_BOOKING_STATUSES])
            .order("id", { ascending: true })
            .range(from, to),
      ),
    ]);

    const counted = new Map<string, BookingRow>();
    for (const row of byContact) counted.set(row.id, row);
    for (const row of byAddress) {
      // A candidate of the LIKE read is hers only when its normalised address
      // is exactly hers: `a_b@x.com` is not `axb@x.com`, and `ana@x.com` is
      // not the end of `mariana@x.com`.
      if (normalizeEmail(row.email) === address) counted.set(row.id, row);
    }

    const excluded = options.excludeBookingId ?? null;
    const rows = [...counted.values()].filter(
      (row) =>
        row.id !== excluded &&
        // The query already asked for these; the rule is kept here as well,
        // because it is the one the whole feature rests on.
        (COUNTED_BOOKING_STATUSES as readonly (string | null)[]).includes(
          row.status,
        ),
    );

    const serviceIds = [
      ...new Set(
        rows.flatMap((row) => (row.service_id ? [row.service_id] : [])),
      ),
    ];
    // A booking with no date still proves she booked, and what; it cannot be
    // "the last one". `YYYY-MM-DD` sorts as dates do.
    const days = rows.flatMap((row) =>
      row.date ? [row.date.slice(0, 10)] : [],
    );

    return {
      contactId: contact?.id ?? null,
      facts: {
        ...EMPTY_FACTS,
        // Unsubscribed is not subscribed, for a coupon either: it is the
        // person's own word, and it outranks the flag.
        language: contact?.preferred_language ?? null,
        newsletter:
          contact?.newsletter_subscribed === true &&
          !contact.newsletter_unsubscribed_at,
        serviceIds,
        bookingsCount: rows.length,
        lastBookingDate:
          days.length > 0 ? days.reduce((a, b) => (b > a ? b : a)) : null,
      },
    };
  } catch (error) {
    console.error("[loadBuyerFacts] read failed", error);
    return "failed";
  }
}
