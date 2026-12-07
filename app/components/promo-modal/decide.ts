import { routing } from "../../../i18n/routing";
import type { PromoDiscount, PromoReply } from "@/lib/promo/response";
import type { SupportedLocale } from "@/utils/format";

/**
 * Every DECISION of the promotional window's component, as pure functions: the
 * component only gathers what the browser knows (the path, the cookie notice,
 * the clock, the tab, what is stored) and does what this says. Nothing here
 * touches `window` or `document`, so every rule has a test, and the storage is
 * a parameter so a test can hand over one that throws.
 *
 * WHEN THE WINDOW NEVER SHOWS (design 2026-11-28, section 8, and what the
 * setting's page promises the administrator):
 *
 *  1. On a page where a visitor is in the middle of something: the booking
 *     flow and its confirmation, requested and cancel pages; the bonus checkout
 *     and its confirmation; the page that signs a consent and the one that
 *     unsubscribes; the two registration forms (a run, a course) and the contact form; sign in,
 *     sign up and the password pages; her account; the dashboard. (`isPromoPath`.) A 404 or an error screen is excluded by where
 *     the component is mounted (inside the page layout, which those screens
 *     replace), not here: a path cannot tell.
 *  2. While the cookie notice is unanswered, or its settings are open: never
 *     two layers at once (`consentAnswered`); and for a moment after she
 *     answers it (`CONSENT_GRACE_MS`), so the window does not land on top of
 *     the click that closed the notice.
 *  3. When she already closed or used a version of it that says the same
 *     (`promoVerdict`, from what `readStoredPromo` finds, and what this visit
 *     remembers when the storage is blocked, `dismissals.ts`). A version is a
 *     hash of what the window says in ONE language
 *     (`app/lib/promo/version.ts`): a new text, code or discount is a new
 *     window and shows again; a toggle, a delay or a date does not. The record
 *     keeps the last few versions, whatever their language, so closing the
 *     Spanish window does not bring the English one back when she switches.
 *  4. Before the setting's delay has passed since the page LOADED (not since
 *     the component mounted, which is later).
 *  5. While the tab is hidden: it waits until the tab is seen.
 *  6. While she is typing in a field (a newsletter box, a form): a layer that
 *     takes the focus and the next key press out of her hands is no gift.
 *  7. More than once per page view.
 *
 * THE BUTTON TO OPEN IT AGAIN. A visitor who CLOSED the window (the close
 * button, Escape, the backdrop) gets a small button at the bottom of the
 * screen, in the centre, that opens it again (`promoPillShows`): the same
 * pages, the same cookie-notice rule and the same window, for as long as the
 * route says it shows (its dates, its coupon still working). It never opens
 * the window by itself. It is not there for one who USED the window (she has
 * the code), and it goes for good when she presses its own ✕ (`hidden`).
 *
 * And what it does NOT depend on: the network. A reply that has not arrived
 * (or failed) is "wait" for the first and "off" for the second (`parsePromoReply`
 * turns anything unreadable into `{ show: false }`).
 */

// ─── Where it may show ───────────────────────────────────────

type RouteKey = keyof typeof routing.pathnames;

/**
 * The routes of `i18n/routing.ts` that are never interrupted. By KEY, so a
 * route renamed there fails to compile here instead of quietly opening a page
 * to the window; each is matched in both languages (`/booking`, `/reserva`).
 * A path below one of these is excluded too (a page added under the booking
 * flow is covered without anyone remembering).
 */
export const EXCLUDED_ROUTES = [
  "/booking",
  "/booking/cancel",
  "/booking/confirmation",
  "/booking/requested",
  "/bonus/confirmation",
  "/wellness/manual-therapies/[slug]/bonus/checkout/[planId]",
  "/consent/[token]",
  "/newsletter/unsubscribe",
  "/contact",
  "/gifts",
  // The pages the consent box of a capture window sends her to read: the
  // window must not cover the very policy she opened to decide.
  "/privacy",
  "/terms",
  "/cookies",
  "/experiences/running-club/register",
  "/experiences/education-programs/register",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
] as const satisfies readonly RouteKey[];

/**
 * Pages that exist but are not in the routing table (they live outside
 * `[locale]`, or are not translated): her account, the dashboard, the OAuth
 * screens, the API, the unlock page, and everything under `/bonus`.
 */
export const EXCLUDED_UNROUTED = [
  "/account",
  "/dashboard",
  "/oauth",
  "/api",
  "/unlock-account",
  "/bonus",
] as const;

/** The locale prefixes a path may start with (`as-needed`: English has none). */
const LOCALE_PREFIX = new Set<string>(routing.locales);

/** One segment pattern of a route to a regular expression: `[slug]` is any one segment. */
function segmentSource(segment: string): string {
  if (/^\[[^\]]+\]$/.test(segment)) return "[^/]+";
  return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A route (or a plain prefix) as a matcher over a normalised path: it or anything under it. */
function matcherOf(route: string): RegExp {
  const source = route.split("/").filter(Boolean).map(segmentSource).join("/");
  return new RegExp(`^/${source}(?:/.*)?$`);
}

/** Every spelling of a route, in every language it has. */
function spellingsOf(key: RouteKey): string[] {
  const entry: unknown = routing.pathnames[key];
  if (typeof entry === "string") return [entry];
  if (entry && typeof entry === "object") {
    return Object.values(entry as Record<string, string>);
  }
  return [];
}

const EXCLUDED: readonly RegExp[] = [
  ...EXCLUDED_ROUTES.flatMap(spellingsOf),
  ...EXCLUDED_UNROUTED,
].map(matcherOf);

/**
 * A path as the router sees it: decoded, lower-case, with no empty segment and
 * no locale prefix. `null` when it cannot be read, which callers treat as "do
 * not show".
 */
export function normalisePath(
  pathname: string | null | undefined,
): string | null {
  if (typeof pathname !== "string" || pathname === "") return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const bare = decoded.split(/[?#]/)[0]!;
  const segments = bare.toLowerCase().split("/").filter(Boolean);
  if (segments.length > 0 && LOCALE_PREFIX.has(segments[0]!)) segments.shift();
  return `/${segments.join("/")}`;
}

/**
 * Whether the window may show on this page: true for anything that is not
 * excluded. A path that cannot be read is NOT a page it may show on.
 */
export function isPromoPath(pathname: string | null | undefined): boolean {
  const path = normalisePath(pathname);
  if (path === null) return false;
  return !EXCLUDED.some((matcher) => matcher.test(path));
}

// ─── The cookie notice ───────────────────────────────────────

/**
 * What the consent manager says (`useConsentManager()` of c15t: `hasConsented()`
 * is "has she chosen", `activeUI` is which layer is on screen: `none`,
 * `banner` or `dialog`). Answered means she chose AND nothing of the notice is
 * open, so the settings dialog opened from the corner button holds the window
 * back too.
 */
export function consentAnswered(state: {
  hasConsented: boolean;
  activeUI: string;
}): boolean {
  return state.hasConsented === true && state.activeUI === "none";
}

// ─── The cookie notice, a moment after ───────────────────────

/**
 * How long after she answers the cookie notice the window may still not open:
 * it must not land on the click that closed the notice.
 */
export const CONSENT_GRACE_MS = 1_500;

/** What the consent manager says, as plain data. */
export type ConsentGate = {
  answered: boolean;
  /** When she answered, as epoch milliseconds, when the consent manager says. */
  answeredAtMs: number | null;
};

/**
 * The consent manager's state as a gate. `consentTime` is `consentInfo.time`
 * of c15t: the instant the choice was recorded (a `Date.now()`; a value in
 * seconds is read as seconds). Anything else is no time at all, which means no
 * grace: a choice made on a visit long ago has nothing to wait for.
 */
export function consentGateOf(state: {
  hasConsented: boolean;
  activeUI: string;
  consentTime: unknown;
}): ConsentGate {
  const time = state.consentTime;
  const answeredAtMs =
    typeof time === "number" && Number.isFinite(time) && time > 0
      ? time < 1e11
        ? time * 1000
        : time
      : null;
  return { answered: consentAnswered(state), answeredAtMs };
}

/**
 * How long ago she answered, or null when it is not known or is long past the
 * point of mattering. A clock that is a little behind never gives a negative
 * wait; one that is far ahead is no information.
 */
export function msSinceConsent(
  gate: ConsentGate,
  nowEpochMs: number,
): number | null {
  if (!gate.answered || gate.answeredAtMs === null) return null;
  const delta = nowEpochMs - gate.answeredAtMs;
  if (!Number.isFinite(delta) || delta < -60_000) return null;
  return Math.max(0, delta);
}

// ─── What is stored ──────────────────────────────────────────

/** The `:v1` is the contract: bump it when the stored shape changes. */
export const PROMO_STATE_KEY = "essentia_promo:v1";

/**
 * What she did with a version: `closed` the window (the button to open it
 * again stays), `applied` it (its button: she has the code), or `hidden` the
 * button to open it again (its ✕). Each of the three keeps the window from
 * opening by itself again.
 */
export type PromoDismissal = "closed" | "applied" | "hidden";
/**
 * What the browser remembers: the versions she closed, the versions she used
 * (the button) and the versions whose button to open it again she hid, a few
 * of each. Language-independent on purpose: each language's window has its own
 * version (its own hash), so a visitor who closes the Spanish one and switches
 * to English has closed the English one's neighbour, not it, and the list is
 * what holds both. `hidden` came after the first releases: a stored value
 * without it reads as an empty list, and the key stays `:v1` (an older build
 * reading a newer value only ignores that list).
 */
export type StoredPromo = {
  closed: string[];
  applied: string[];
  hidden: string[];
};
export type PromoStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * The most versions kept of each kind. Two are enough for a window written in
 * both languages; four leave room for one edit of each without forgetting the
 * first.
 */
export const PROMO_REMEMBERED_MAX = 4;

/** The browser's storage, or null when there is none or it cannot be touched. */
export function browserStorage(): PromoStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Some versions out of what was stored: strings only, no repeats, the newest few. */
function versionList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const clean = value.filter(
    (item): item is string =>
      typeof item === "string" && item !== "" && item.length <= 64,
  );
  return [...new Set(clean)].slice(-PROMO_REMEMBERED_MAX);
}

/**
 * What this browser remembers of the window. Never null: nothing remembered is
 * two empty lists. What is there is the browser's, so it is checked, not
 * trusted, and anything that is not one of the two shapes reads as nothing
 * remembered. The shape of the first release, `{ version, state }`, is read as
 * a list of one and rewritten in the new shape by the next write. Every access
 * is inside a `try`: a private window or blocked site data throws on the
 * lookup of `localStorage` itself. Reading never writes.
 */
export function readStoredPromo(
  storage: PromoStorage | null = browserStorage(),
): StoredPromo {
  const nothing: StoredPromo = { closed: [], applied: [], hidden: [] };
  try {
    const raw = storage?.getItem(PROMO_STATE_KEY);
    if (typeof raw !== "string") return nothing;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return nothing;
    }
    const record = value as Record<string, unknown>;
    if ("version" in record || "state" in record) {
      const { version, state } = record;
      if (state === "closed")
        return { ...nothing, closed: versionList([version]) };
      if (state === "applied")
        return { ...nothing, applied: versionList([version]) };
      return nothing;
    }
    return {
      closed: versionList(record.closed),
      applied: versionList(record.applied),
      hidden: versionList(record.hidden),
    };
  } catch {
    return nothing;
  }
}

/** Every version remembered, closed, used or with its button hidden. */
export function dismissedVersions(stored: StoredPromo): string[] {
  return [...new Set([...stored.closed, ...stored.applied, ...stored.hidden])];
}

/**
 * What she last did with this version, or null when nothing is remembered. A
 * write keeps a version in one list only; a value written by hand that has it
 * in two reads as the one that shows the least (used, then hidden, then
 * closed), so a damaged value never brings a button back.
 */
export function storedStateOf(
  stored: StoredPromo,
  version: string,
): PromoDismissal | null {
  if (version === "") return null;
  for (const state of ["applied", "hidden", "closed"] as const) {
    if (stored[state].includes(version)) return state;
  }
  return null;
}

/**
 * Remembers that she closed or used this version, keeping the last
 * `PROMO_REMEMBERED_MAX` of each kind. False when it was not kept.
 */
export function writeStoredPromo(
  version: string,
  state: PromoDismissal,
  storage: PromoStorage | null = browserStorage(),
): boolean {
  try {
    if (!storage || version === "" || version.length > 64) return false;
    const kept = readStoredPromo(storage);
    const next: StoredPromo = {
      closed: kept.closed.filter((v) => v !== version),
      applied: kept.applied.filter((v) => v !== version),
      hidden: kept.hidden.filter((v) => v !== version),
    };
    next[state] = [...next[state], version].slice(-PROMO_REMEMBERED_MAX);
    storage.setItem(PROMO_STATE_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

// ─── Time ────────────────────────────────────────────────────

/**
 * How much of the setting's delay is left, counted from when the page LOADED
 * (`performance.now()` is milliseconds since the navigation began), not from
 * when the component mounted: it is loaded when the browser is idle, which is
 * later, and a five-second delay must not become eight.
 */
export function remainingDelayMs(delayMs: number, sinceLoadMs: number): number {
  if (!Number.isFinite(delayMs) || !Number.isFinite(sinceLoadMs)) {
    // Unknown clock: wait the whole delay rather than show at once.
    return Number.isFinite(delayMs) ? Math.max(0, delayMs) : 0;
  }
  return Math.max(0, Math.ceil(delayMs - sinceLoadMs));
}

/** How often a visitor who is typing is looked at again. */
export const TYPING_RECHECK_MS = 1_000;

/**
 * Whether this element takes typed text: a text-like input, a text area, a
 * select, or anything editable. Takes the few properties it reads so a test
 * needs no document.
 */
export function isTextEntry(
  element: {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
  } | null,
): boolean {
  if (!element) return false;
  if (element.isContentEditable === true) return true;
  const tag = (element.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (element.type ?? "text").toLowerCase();
  return ![
    "button",
    "submit",
    "reset",
    "checkbox",
    "radio",
    "image",
    "file",
    "range",
    "color",
    "hidden",
  ].includes(type);
}

// ─── The verdict ─────────────────────────────────────────────

/** What the component gathered, all of it plain data. */
export type PromoGate = {
  pathname: string | null | undefined;
  /** The route's reply; null while it has not arrived. */
  reply: PromoReply | null;
  consentAnswered: boolean;
  /** How long ago she answered the cookie notice; null when it does not matter. */
  msSinceConsent: number | null;
  /** The versions she closed or used (`dismissedVersions`, and what this visit remembers). */
  dismissed: readonly string[];
  /** Milliseconds since the page loaded. */
  sinceLoadMs: number;
  tabVisible: boolean;
  typing: boolean;
  /** The window was already shown in this page view. */
  shownThisPageView: boolean;
};

export type PromoVerdict =
  /** Not now and not on its own: nothing the visitor does makes it show (until she leaves this page view). */
  | { kind: "never"; why: "path" | "shown" | "off" | "dismissed" }
  /** Not yet: `retryInMs` says when to look again; without it, an event will say. */
  | {
      kind: "wait";
      why: "reply" | "consent" | "grace" | "hidden" | "delay" | "typing";
      retryInMs?: number;
    }
  | { kind: "show"; version: string };

/**
 * The one decision. The order is the order of the reasons that END the
 * question (a path she is on, a window already shown, a reply that says off, a
 * version she closed), and then the ones that only DELAY it.
 *
 * "path" is not final for the page view (she may leave the booking flow and
 * come back to a page that may show it), but it is final for that page; the
 * component asks again when the path changes.
 */
export function promoVerdict(gate: PromoGate): PromoVerdict {
  if (!isPromoPath(gate.pathname)) return { kind: "never", why: "path" };
  if (gate.shownThisPageView) return { kind: "never", why: "shown" };
  const reply = gate.reply ?? undefined;
  if (reply === undefined) return { kind: "wait", why: "reply" };
  if (reply.show !== true) return { kind: "never", why: "off" };
  if (gate.dismissed.includes(reply.version)) {
    return { kind: "never", why: "dismissed" };
  }
  if (!gate.consentAnswered) return { kind: "wait", why: "consent" };
  if (gate.msSinceConsent !== null && gate.msSinceConsent < CONSENT_GRACE_MS) {
    return {
      kind: "wait",
      why: "grace",
      retryInMs: Math.ceil(CONSENT_GRACE_MS - gate.msSinceConsent),
    };
  }
  if (!gate.tabVisible) return { kind: "wait", why: "hidden" };
  const left = remainingDelayMs(reply.delayMs, gate.sinceLoadMs);
  if (left > 0) return { kind: "wait", why: "delay", retryInMs: left };
  if (gate.typing) {
    return { kind: "wait", why: "typing", retryInMs: TYPING_RECHECK_MS };
  }
  return { kind: "show", version: reply.version };
}

/**
 * Whether the window's own code is worth loading now: the reply says show, she
 * has not closed this version, the path may show it and the cookie notice is
 * answered. What is left (the delay, the grace, a hidden tab, her typing) only
 * decides WHEN, and the loaded window waits for it itself. Asked of the same
 * verdict with the clock's questions set aside, so the two cannot disagree.
 */
export function promoArmed(
  gate: Pick<PromoGate, "pathname" | "reply" | "consentAnswered" | "dismissed">,
): boolean {
  return (
    promoVerdict({
      ...gate,
      msSinceConsent: null,
      sinceLoadMs: Number.MAX_SAFE_INTEGER,
      tabVisible: true,
      typing: false,
      shownThisPageView: false,
    }).kind === "show"
  );
}

// ─── The button to open it again ─────────────────────────────

/**
 * Whether the small button that opens the window again is on screen: on a page
 * the window may show on, for a reply that says show (inside its dates, its
 * coupon still working: the route decides, so the button goes when the window
 * does), with the cookie notice answered (never two layers at the bottom), and
 * only when the last thing she did with THIS version was to close it. Not for a
 * version she used (she has the code) or whose button she hid, and not for one
 * she has not seen yet (the window opens by itself then).
 */
export function promoPillShows(gate: {
  pathname: string | null | undefined;
  reply: PromoReply | null;
  consentAnswered: boolean;
  stateOf: (version: string) => PromoDismissal | null;
}): boolean {
  if (!isPromoPath(gate.pathname)) return false;
  const reply = gate.reply;
  if (reply === null || reply.show !== true) return false;
  if (!gate.consentAnswered) return false;
  return gate.stateOf(reply.version) === "closed";
}

// ─── What it says ────────────────────────────────────────────

/**
 * The locale ids `formatPrice` (`app/utils/format.ts`) prints euros in: the
 * Spanish way and the English way of the rest of the site. A test pins that an
 * amount with cents comes out exactly as `formatPrice` prints it.
 */
const AMOUNT_LOCALE: Record<SupportedLocale, string> = {
  es: "es-ES",
  en: "en-GB",
};

/**
 * An amount of euros for a sentence, from CENTS: "10 €" and not "10,00 €" when
 * it is a whole number of euros ("€10" in English), and with its cents ("7,50 €")
 * when it is not. A window that says "10,00 € de descuento" reads like a price
 * list; the sentence is about a gift.
 */
export function euroAmount(cents: number, locale: SupportedLocale): string {
  const whole = Number.isInteger(cents) && cents % 100 === 0;
  return new Intl.NumberFormat(AMOUNT_LOCALE[locale], {
    style: "currency",
    currency: "EUR",
    ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  }).format(cents / 100);
}

/**
 * The line that tells the discount: the message key of `common.promoModal` and
 * its values. A percent is a number; a fixed discount is CENTS, printed as euros
 * (`euroAmount`) in the visitor's language.
 */
export function discountLine(
  discount: PromoDiscount,
  locale: SupportedLocale,
):
  | { key: "discountPercent"; values: { value: number } }
  | { key: "discountFixed"; values: { amount: string } } {
  if (discount.type === "percent") {
    return { key: "discountPercent", values: { value: discount.value } };
  }
  return {
    key: "discountFixed",
    values: { amount: euroAmount(discount.value, locale) },
  };
}

/** The locale this component reads: Spanish when it says so, English otherwise. */
export function promoLocale(raw: string | null | undefined): SupportedLocale {
  return raw === "es" ? "es" : "en";
}
