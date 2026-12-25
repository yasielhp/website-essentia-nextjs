import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * Every team action, called by somebody who must not: the real action and the
 * real `auth-guard`. Each must ANSWER a refusal (not merely fail on the input),
 * write nothing, send nothing and hand back nothing of the database.
 *
 * A new export of these modules is called too: if it is public on purpose, add
 * it to `PUBLIC` with the reason.
 */

const UUID = "00000000-0000-4000-8000-0000000000aa";
const MARK = "SEEDED-PRIVATE-DATA";

/** Open to anybody by design; each has a guard of its own (token, claim, brake). */
const PUBLIC: Record<string, string> = {
  fetchAvailability: "the public booking form's free hours",
  fetchCancellableBooking: "the signed link of the cancellation e-mail",
  cancelBookingByToken: "the signed link of the cancellation e-mail",
  submitConsent: "the client signs from the link",
  subscribeToNewsletter: "the footer's form",
  fetchUnsubscribeEmail: "the unsubscribe link",
  unsubscribeByToken: "the unsubscribe link",
  applyPreferredLanguage: "a cookie of the visitor's own",
  setPreferredLanguage: "a cookie of the visitor's own",
  setPublicDraftTime: "the public booking form",
  registerGuestForEvent: "the public event form",
  savePublicContact: "the public forms",
};

/** Modules of the team: anonymous and a client are refused. */
const TEAM = [
  "blog",
  "bonuses",
  "booking-coupon-view",
  "booking-draft",
  "booking-events",
  "booking-notifications",
  "booking-payment",
  "booking-refunds",
  "calendar-propagate",
  "campaigns",
  "consent",
  "contacts",
  "coupons",
  "create-user-account",
  "desk-booking",
  "message-templates",
  "payment-link",
  "promo-modal",
  "set-user-password",
  "staff-whatsapp",
  "update-user-profile",
  "whatsapp-agent",
  "whatsapp-inbox",
  "session-types",
];

/** Of the administrator alone: a member of staff and a partner are refused too. */
const ADMIN_ONLY = [
  "campaigns",
  "coupons",
  "message-templates",
  "promo-modal",
  "set-user-password",
  "whatsapp-agent",
  "whatsapp-inbox",
];

const REFUSAL =
  /forbidden|insufficient|authentication|unauthori[sz]ed|invalid or expired session|not.?allowed|no autorizado|no tienes|permiso|AuthError|"(session|unauthenticated)"/i;

/**
 * Actions whose refusal is an empty answer (an empty list, zeroes, nulls,
 * `failed: true`), which says nothing and gives nothing.
 */
const isEmpty = (answer: unknown): boolean => {
  if (!answer) return true;
  if (Array.isArray(answer)) return answer.length === 0;
  if (typeof answer !== "object") return false;
  return Object.entries(answer).every(
    ([key, value]) => (key === "failed" && value === true) || isEmpty(value),
  );
};

let h: Harness;
const modules: Record<string, Record<string, unknown>> = {};
let realCache: Record<string, unknown>;

beforeAll(async () => {
  h = await installHarness("door-sweep");
  realCache = { ...(await import("next/cache")) };
  mock.module("next/cache", () => ({
    ...realCache,
    revalidatePath: () => {},
    revalidateTag: () => {},
    updateTag: () => {},
  }));
  for (const name of TEAM) modules[name] = await import(`./${name}.ts`);
});

afterAll(() => {
  h.restore();
  mock.module("next/cache", () => realCache);
});

const TABLES = [
  "account_locks",
  "blog_categories",
  "blog_posts",
  "bonus_plans",
  "booking_events",
  "bookings",
  "campaigns",
  "contact_bonuses",
  "contacts",
  "consent_records",
  "coupons",
  "message_templates",
  "promo_windows",
  "service_tiers",
  "whatsapp_agent_prompts",
  "whatsapp_conversations",
];

beforeEach(() => {
  for (const who of ["admin", "staff", "partner", "contact"] as const) h.as(who);
  h.reset(
    Object.fromEntries(
      TABLES.map((table) => [
        table,
        [{ id: UUID, name: MARK, email: MARK, title: MARK, code: MARK }],
      ]),
    ),
  );
});

/** The arguments every action takes after the token: an id, and a plausible object. */
const ARGS = [
  UUID,
  { id: UUID, bookingId: UUID, contactId: UUID, bonusId: UUID },
  // What `notifyBooking` reads before it looks at who is asking.
  {
    event: "confirmed",
    bookingId: UUID,
    clientName: "A",
    clientEmail: "a@example.test",
    service: "s",
    date: "2026-12-29",
    time: "10:00",
  },
] as const;

async function probe(fn: (...args: unknown[]) => unknown, args: unknown[]) {
  try {
    return { answer: await fn(...args), thrown: null };
  } catch (err) {
    return { answer: undefined, thrown: err as Error };
  }
}

async function expectRefused(
  module: string,
  name: string,
  token: string | null,
) {
  const fn = modules[module]![name] as (...args: unknown[]) => unknown;
  for (const second of ARGS) {
    const { answer, thrown } = await probe(fn, [token, second, {}]);
    const said = thrown
      ? `${thrown.name} ${thrown.message}`
      : (JSON.stringify(answer) ?? "");
    // That one payload is judged first: anything else is nothing sent.
    const unread = name === "notifyBooking" && said.includes("invalidInput");
    if (!unread && (thrown || !isEmpty(answer))) {
      expect(said).toMatch(REFUSAL);
    }
    expect(said).not.toContain(MARK);
  }
  expect(h.state.writes).toEqual([]);
  expect(h.state.rpcs).toEqual([]);
  expect(h.sent).toEqual([]);
}

/** The exports, known before any test runs. */
const exportsOf: Record<string, string[]> = {};
for (const module of TEAM) {
  const source = await Bun.file(`${import.meta.dir}/${module}.ts`).text();
  exportsOf[module] = [...source.matchAll(/^export async function (\w+)/gm)]
    .map((m) => m[1]!)
    .filter((name) => !(name in PUBLIC));
}

for (const module of TEAM) {
  describe(`app/actions/${module}.ts`, () => {
    for (const name of exportsOf[module]!) {
      test(`${name} refuses anonymous and a client`, async () => {
        await expectRefused(module, name, null);
        await expectRefused(module, name, h.as("contact").token);
      });
      if (ADMIN_ONLY.includes(module)) {
        test(`${name} refuses staff and a partner`, async () => {
          await expectRefused(module, name, h.as("staff").token);
          await expectRefused(module, name, h.as("partner").token);
        });
      }
    }
  });
}
