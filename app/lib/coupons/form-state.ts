import { canaryWallClockToUtc } from "@/lib/campaigns/visit-time";
import { formatAmountInput, parseEuroAmount } from "@/utils/parse-amount";
import {
  describeEligibilityKey,
  newClientConditions,
  type CouponEligibility,
} from "./eligibility";
import {
  COUPON_INT_MAX,
  COUPON_MAX_PER_CLIENT,
  COUPON_NAME_MAX,
  couponInputSchema,
  type CouponField,
  type CouponInput,
} from "./input";
import type { CouponView } from "./read";
import { eurosToCents, normalizeCouponCode } from "./rules";
import type { ScopeService } from "./scope-options";

/**
 * The coupon form as plain values: what is typed, what is picked, and the two
 * conversions at its edges (the view the server answers with into the form,
 * and the form into the strict input the actions take). PURE and free of the
 * server's modules (the view is a type-only import), so the screen and its
 * tests share it and a client bundle can hold it.
 *
 * Three things here exist because a plain mapping would change a coupon's
 * meaning without a word:
 *
 *  - NOTHING PICKED IS NOT "EVERYTHING". Both lists empty means every
 *    treatment, so "only some" with nothing ticked is refused here instead of
 *    being sent as the widest coupon there is. The same for "clients who meet
 *    conditions" with both boxes empty, which builds conditions that restrict
 *    nobody.
 *  - AN UNREADABLE WHO IS NEVER "EVERYONE". A coupon whose eligibility the
 *    server could not read reaches nobody; the form shows that and refuses to
 *    save until somebody picks who it is for. Conditions the form cannot build
 *    (a language, services booked, a last booking) are carried through
 *    untouched as `custom`, never flattened to two boxes.
 *  - DATES ARE CANARY DAYS. The form takes a calendar day and the database
 *    holds instants: "from" is that day's first moment in the Canaries and
 *    "until" its last (the next midnight less a millisecond, since the bound
 *    is inclusive). An instant that is not an edge of a day (a coupon made
 *    some other way) is kept as it came while the day shown is not touched.
 */

export type DiscountType = "percent" | "fixed";
export type ScopeChoice = "all" | "some";
export type WhoChoice =
  "everyone" | "conditions" | "segment" | "custom" | "unreadable";

export type CouponFormState = {
  code: string;
  name: string;
  /** Empty on a new coupon until she chooses; so are `scope` and `who`. */
  discountType: DiscountType | "";
  /** As typed: a whole percent, or euros the Spanish or the English way. */
  discountValue: string;
  scope: ScopeChoice | "";
  /** Independent of `tierIds`: a coupon holding both keeps both (they add up). */
  serviceIds: string[];
  tierIds: string[];
  /** Canary calendar days, `YYYY-MM-DD`, or empty for open. */
  startsOn: string;
  endsOn: string;
  /** As typed; empty is no limit. */
  maxRedemptions: string;
  maxPerClient: string;
  who: WhoChoice | "";
  newClients: boolean;
  newsletterOnly: boolean;
  segmentId: string;
  /** The stored conditions the form cannot build, held as they came. */
  customEligibility: CouponEligibility | null;
  active: boolean;
  /** The instants the coupon came with (see the note on dates above). */
  originalStartsAt: string | null;
  originalEndsAt: string | null;
};

export function emptyForm(): CouponFormState {
  return {
    code: "",
    name: "",
    discountType: "",
    discountValue: "",
    scope: "",
    serviceIds: [],
    tierIds: [],
    startsOn: "",
    endsOn: "",
    maxRedemptions: "",
    maxPerClient: "1",
    who: "",
    newClients: false,
    newsletterOnly: false,
    segmentId: "",
    customEligibility: null,
    active: true,
    originalStartsAt: null,
    originalEndsAt: null,
  };
}

// ── Canary days ─────────────────────────────────────────────────────────

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether the text is a real calendar day (`2026-02-30` is not). */
export function isRealDay(day: string): boolean {
  const m = DAY.exec(day);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  return (
    at.getUTCFullYear() === y &&
    at.getUTCMonth() === mo - 1 &&
    at.getUTCDate() === d
  );
}

function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const next = new Date(Date.UTC(y!, m! - 1, d! + 1));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** The first instant of a Canary day, as the ISO text the schema takes; null for a text that is no day. */
export function canaryDayStart(day: string): string | null {
  if (!isRealDay(day)) return null;
  const at = canaryWallClockToUtc(day, "00:00");
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * The last instant of a Canary day: the next day's first moment less a
 * millisecond. Computed from the next midnight so it holds on the days the
 * clocks change (23 or 25 hours long). `canaryWallClockToUtc` ignores seconds,
 * which is why the end is not asked of it directly.
 */
export function canaryDayEnd(day: string): string | null {
  if (!isRealDay(day)) return null;
  const at = canaryWallClockToUtc(nextDay(day), "00:00");
  return Number.isNaN(at.getTime())
    ? null
    : new Date(at.getTime() - 1).toISOString();
}

/** The Canary calendar day an instant falls on; empty when it is no instant. */
export function canaryDayOf(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Atlantic/Canary",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// ── View into the form ──────────────────────────────────────────────────

/** The form a stored coupon opens as. `locale` only decides how euros are written back. */
export function formFromView(
  view: CouponView,
  locale: "es" | "en" = "es",
): CouponFormState {
  const eligibility = view.eligibility;
  const key = describeEligibilityKey(eligibility);

  let who: WhoChoice = "everyone";
  if (eligibility === null) who = "unreadable";
  else if (key === "segment") who = "segment";
  else if (key === "custom") who = "custom";
  else if (key !== "everyone") who = "conditions";

  return {
    code: view.code,
    name: view.name,
    discountType: view.discountType,
    discountValue:
      view.discountType === "percent"
        ? String(view.discountValue)
        : formatAmountInput(view.discountValue / 100, locale),
    scope: view.serviceIds.length + view.tierIds.length > 0 ? "some" : "all",
    serviceIds: [...view.serviceIds],
    tierIds: [...view.tierIds],
    startsOn: canaryDayOf(view.startsAt),
    endsOn: canaryDayOf(view.endsAt),
    maxRedemptions:
      view.maxRedemptions === null ? "" : String(view.maxRedemptions),
    maxPerClient: String(view.maxPerClient),
    who,
    newClients: key === "new" || key === "new_newsletter",
    newsletterOnly: key === "newsletter" || key === "new_newsletter",
    segmentId: eligibility?.kind === "segment" ? eligibility.segmentId : "",
    customEligibility: key === "custom" ? eligibility : null,
    active: view.active,
    originalStartsAt: view.startsAt,
    originalEndsAt: view.endsAt,
  };
}

// ── The form into the input ─────────────────────────────────────────────

/**
 * The keys of `dashboard.coupons.validation`: what a field can be told it did
 * wrong. A tuple so a test can hold every one of them to a text in both
 * languages.
 */
export const VALIDATION_KEYS = [
  "selectRequired",
  "codeInvalid",
  "nameRequired",
  "nameTooLong",
  "nameInvalid",
  "percentRange",
  "fixedInvalid",
  "fixedTooBig",
  "scopeEmpty",
  "whoUnreadable",
  "conditionsEmpty",
  "segmentRequired",
  "maxRedemptionsInvalid",
  "maxPerClientInvalid",
  "dateInvalid",
  "dateIncomplete",
  "dateRange",
  "endBeforeStart",
  "invalidField",
  "codeTaken",
  "codeLocked",
  "codeInWindow",
  "unknownService",
  "unknownConditionService",
  "unknownTier",
  "unknownSegment",
  "neverApplies",
] as const;
export type ValidationKey = (typeof VALIDATION_KEYS)[number];

/** The message to put under each field the form (or the server) refused. */
export type FormErrors = Partial<Record<CouponField, ValidationKey>>;

/** Typed text as a whole number within bounds, or null. Digits only. */
function wholeNumber(text: string, min: number, max: number): number | null {
  const typed = text.trim();
  if (!/^\d{1,10}$/.test(typed)) return null;
  const n = Number(typed);
  return n >= min && n <= max ? n : null;
}

/** The discount as the input holds it: a percent, or CENTS. Null when it is not a usable figure. */
export function discountFromText(
  type: DiscountType,
  text: string,
): { value: number } | { error: ValidationKey } {
  if (type === "percent") {
    const n = wholeNumber(text, 1, 99);
    return n === null ? { error: "percentRange" } : { value: n };
  }
  const euros = parseEuroAmount(text);
  if (euros === null || euros <= 0) return { error: "fixedInvalid" };
  const cents = eurosToCents(euros);
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return { error: "fixedInvalid" };
  }
  return cents > COUPON_INT_MAX ? { error: "fixedTooBig" } : { value: cents };
}

/**
 * The bound to send for a day: the instant it came with when the day is
 * untouched, else the day's edge. Exported for the promotional window's page,
 * whose dates are Canary days the same way.
 */
export function boundFor(
  day: string,
  original: string | null,
  edge: (day: string) => string | null,
): { value: string | null } | { error: ValidationKey } {
  if (day === "") return { value: null };
  if (!isRealDay(day)) return { error: "dateInvalid" };
  if (original !== null && canaryDayOf(original) === day) {
    return { value: original };
  }
  const at = edge(day);
  return at === null ? { error: "dateInvalid" } : { value: at };
}

function eligibilityFor(
  state: CouponFormState,
): { value: CouponEligibility } | { error: ValidationKey } {
  switch (state.who) {
    case "":
      return { error: "selectRequired" };
    case "everyone":
      return { value: { kind: "everyone" } };
    case "conditions":
      if (!state.newClients && !state.newsletterOnly) {
        return { error: "conditionsEmpty" };
      }
      return {
        value: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: state.newClients,
            newsletterOnly: state.newsletterOnly,
          }),
        },
      };
    case "segment":
      return state.segmentId.trim() === ""
        ? { error: "segmentRequired" }
        : { value: { kind: "segment", segmentId: state.segmentId.trim() } };
    case "custom":
      return state.customEligibility
        ? { value: state.customEligibility }
        : { error: "whoUnreadable" };
    case "unreadable":
      return { error: "whoUnreadable" };
  }
}

/** What a rule of the schema says, in the form's words; the schema's own text is English and never shown. */
const SCHEMA_MESSAGES: Record<string, ValidationKey> = {
  invalidCode: "codeInvalid",
  controlCharacters: "nameInvalid",
  percentOutOfRange: "percentRange",
  endBeforeStart: "endBeforeStart",
  unreadableDate: "dateInvalid",
  dateOutOfRange: "dateRange",
  repeated: "invalidField",
};

export type BuiltInput =
  { ok: true; input: CouponInput } | { ok: false; errors: FormErrors };

/**
 * The strict input the actions take, or the field errors that say why not.
 * Everything the form can judge itself is judged here, field by field; what is
 * left goes through the very schema the server applies (`couponInputSchema`),
 * so a value the server would refuse is named on its field before anything is
 * sent.
 */
export function inputFromForm(state: CouponFormState): BuiltInput {
  const errors: FormErrors = {};

  const code = normalizeCouponCode(state.code);
  if (code === null) errors.code = "codeInvalid";

  const name = state.name.trim();
  if (name === "") errors.name = "nameRequired";
  else if (name.length > COUPON_NAME_MAX) errors.name = "nameTooLong";

  // The figure is judged once it is known what it is a figure of.
  const discount =
    state.discountType === ""
      ? null
      : discountFromText(state.discountType, state.discountValue);
  if (state.discountType === "") errors.discountType = "selectRequired";
  else if (discount && "error" in discount) {
    errors.discountValue = discount.error;
  }

  const serviceIds = state.scope === "all" ? [] : state.serviceIds;
  const tierIds = state.scope === "all" ? [] : state.tierIds;
  if (state.scope === "some" && serviceIds.length + tierIds.length === 0) {
    errors.serviceIds = "scopeEmpty";
  }
  // Not chosen is not "everything", though both lists are empty.
  if (state.scope === "") errors.serviceIds = "selectRequired";

  const maxRedemptions =
    state.maxRedemptions.trim() === ""
      ? null
      : wholeNumber(state.maxRedemptions, 1, COUPON_INT_MAX);
  if (state.maxRedemptions.trim() !== "" && maxRedemptions === null) {
    errors.maxRedemptions = "maxRedemptionsInvalid";
  }

  const maxPerClient = wholeNumber(
    state.maxPerClient,
    1,
    COUPON_MAX_PER_CLIENT,
  );
  if (maxPerClient === null) errors.maxPerClient = "maxPerClientInvalid";

  const starts = boundFor(
    state.startsOn,
    state.originalStartsAt,
    canaryDayStart,
  );
  if ("error" in starts) errors.startsAt = starts.error;
  const ends = boundFor(state.endsOn, state.originalEndsAt, canaryDayEnd);
  if ("error" in ends) errors.endsAt = ends.error;

  const who = eligibilityFor(state);
  if ("error" in who) errors.eligibility = who.error;

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const input: CouponInput = {
    code: code!,
    name,
    discountType: state.discountType as DiscountType,
    discountValue: (discount as { value: number }).value,
    serviceIds: [...serviceIds],
    tierIds: [...tierIds],
    startsAt: (starts as { value: string | null }).value,
    endsAt: (ends as { value: string | null }).value,
    maxRedemptions,
    maxPerClient: maxPerClient!,
    eligibility: (who as { value: CouponEligibility }).value,
    active: state.active,
  };

  const checked = couponInputSchema.safeParse(input);
  if (checked.success) return { ok: true, input };

  const fromSchema: FormErrors = {};
  for (const issue of checked.error.issues) {
    const head = issue.path[0];
    if (typeof head !== "string" || head in fromSchema) continue;
    fromSchema[head as CouponField] =
      SCHEMA_MESSAGES[issue.message] ?? "invalidField";
  }
  return { ok: false, errors: fromSchema };
}

/**
 * Whether the "Until" day typed is already past, in Canary time: the coupon
 * works until the END of that day, so today is not past, yesterday is. Only a
 * real day is judged (an empty or half-typed box has nothing to say here: the
 * errors have their own words). It is a line of information under the dates,
 * never a refusal: a coupon with a past end can be saved (it is how an old one
 * is kept off).
 */
export function endDatePassed(endsOn: string, now: Date): boolean {
  if (!isRealDay(endsOn)) return false;
  const today = canaryDayOf(now.toISOString());
  return today !== "" && endsOn < today;
}

// ── What the browser knows and the state does not ───────────────────────

/**
 * Whether each date box holds something the browser could not turn into a day.
 * A half-typed `<input type="date">` reports an EMPTY value (and
 * `validity.badInput`), so the state reads it as "no date": the coupon would
 * be saved with an open end that its owner had half written. The component
 * reads the two flags from the boxes; what to do with them is decided here.
 */
export type BadDates = { startsOn: boolean; endsOn: boolean };

export function halfTypedDates(bad: BadDates): FormErrors {
  const errors: FormErrors = {};
  if (bad.startsOn) errors.startsAt = "dateIncomplete";
  if (bad.endsOn) errors.endsAt = "dateIncomplete";
  return errors;
}

/**
 * Everything wrong with the form before anything is sent: the form's own
 * rules and the half-typed dates, together, so one press shows all of it.
 * Null when there is nothing to say.
 */
export function blockedErrors(
  state: CouponFormState,
  bad: BadDates,
): FormErrors | null {
  const built = inputFromForm(state);
  const all: FormErrors = {
    ...(built.ok ? {} : built.errors),
    ...halfTypedDates(bad),
  };
  return Object.keys(all).length > 0 ? all : null;
}

// ── Has anything changed ────────────────────────────────────────────────

/** What counts when asking whether the form was touched (not the instants it remembers). */
function comparable(state: CouponFormState) {
  const { originalStartsAt, originalEndsAt, ...rest } = state;
  void originalStartsAt;
  void originalEndsAt;
  return {
    ...rest,
    code: rest.code.trim(),
    name: rest.name.trim(),
    serviceIds: [...rest.serviceIds].sort(),
    tierIds: [...rest.tierIds].sort(),
  };
}

export function isDirty(
  state: CouponFormState,
  initial: CouponFormState,
): boolean {
  return (
    JSON.stringify(comparable(state)) !== JSON.stringify(comparable(initial))
  );
}

/**
 * Letters, digits, hyphen and underscore, and nothing else. Capitals are made
 * from ASCII letters only: `toUpperCase` would fold "ß" into "SS" (and the
 * dotless "ı" into "I"), so a code typed with one would be stored as a
 * different code than the one on screen. What is not allowed is dropped as it
 * is typed.
 */
export function typedCode(raw: string): string {
  return raw
    .replace(/[^A-Za-z0-9_-]/g, "")
    .replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32))
    .slice(0, 32);
}

/** One id in the list, or out of it when it was there. */
export function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/**
 * Ticks or unticks a whole service. Ticking it covers all its session types,
 * so the ones that were ticked on their own are taken out of the list (they
 * would be listed twice, and shown as included anyway); unticking it leaves
 * the session types as they were, so a coupon that names both keeps both
 * until somebody changes them.
 */
export function toggleService(
  state: Pick<CouponFormState, "serviceIds" | "tierIds">,
  id: string,
  services: ScopeService[],
): Pick<CouponFormState, "serviceIds" | "tierIds"> {
  const serviceIds = toggleId(state.serviceIds, id);
  if (!serviceIds.includes(id)) return { serviceIds, tierIds: state.tierIds };
  const own = new Set(
    services.find((s) => s.id === id)?.tiers.map((tier) => tier.id) ?? [],
  );
  return {
    serviceIds,
    tierIds: state.tierIds.filter((tier) => !own.has(tier)),
  };
}
