import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import {
  readCouponById,
  readCouponByCode,
  readCouponCreator,
  readCouponList,
  readCouponTotals,
  readCouponUsesPage,
  readScopeNames,
  readSegmentNames,
  type CouponReadError,
  type CouponView,
  type ReadHandle,
} from "@/lib/coupons/read";
import { couponIdSchema } from "@/lib/coupons/input";
import {
  COUPON_STATUS_FILTERS,
  filterCoupons,
  filterWindows,
  shapeCoupon,
  shapeCouponDetail,
  shapeNoWindowShowing,
  shapeTotals,
  shapeUse,
  shapeWelcomeWindow,
  shapeWindowListItem,
  windowEntryOf,
  windowOpenNow,
  windowShowingNow,
  type CouponLookups,
  type WindowCoupon,
  type WindowRead,
} from "@/lib/mcp/coupon-shape";
import { pagingShape } from "@/lib/mcp/paging";
import { readHandleOf } from "@/lib/mcp/read-handle";
import {
  defineTool,
  fail,
  json,
  type ToolResult,
  type ToolServer,
} from "@/lib/mcp/tool";
import { getPromoWindowOver, listPromoWindowsOver } from "@/lib/promo/read";
import type { PromoModal } from "@/lib/promo/schema";

const handle = (): ReadHandle => readHandleOf(getAdminClient().database);

/**
 * Coupons and the welcome windows, for the centre's own assistants. READ
 * ONLY, and for administrators only (`TOOL_ACCESS`): the rules of a discount
 * are the administrator's, the uses of a coupon carry customers' e-mail
 * addresses, and a window's name is the team's. The writes are apart, in
 * `coupons-write.ts`; `coupons-mcp.test.ts` keeps this file to readers.
 *
 * Every read is the dashboard's own function over a handle (`read.ts` of the
 * coupons and of the windows, `promo_windows`), so a use counts here exactly
 * as it counts on the screen and at the checkout, the state of a coupon is the
 * one rule the page and the public route share, and what a window shows is
 * the public route's own decision over the same row. A read that fails fails
 * the tool with a plain sentence: never a list that looks complete and is
 * not, never "off".
 * What the database says about itself is logged and never reaches the
 * assistant.
 */

/** Runs a read; whatever goes wrong becomes one plain sentence. */
async function guarded(
  message: string,
  work: () => Promise<ToolResult>,
): Promise<ToolResult> {
  try {
    return await work();
  } catch (error) {
    console.error(
      `[mcp] ${message}:`,
      error instanceof Error ? error.message : "error",
    );
    return fail(message);
  }
}

const unique = (ids: string[]): string[] => [...new Set(ids)];

/** The names behind the ids of these coupons. */
async function lookupsFor(
  call: ReadHandle,
  coupons: CouponView[],
): Promise<CouponLookups> {
  const segmentIds = coupons.flatMap((coupon) =>
    coupon.eligibility?.kind === "segment"
      ? [coupon.eligibility.segmentId]
      : [],
  );
  const [scope, segments] = await Promise.all([
    readScopeNames(
      call,
      unique(coupons.flatMap((coupon) => coupon.serviceIds)),
      unique(coupons.flatMap((coupon) => coupon.tierIds)).map((id) =>
        id.toLowerCase(),
      ),
    ),
    readSegmentNames(call, unique(segmentIds)),
  ]);
  return { scope, segments };
}

/**
 * The coupon each of these windows names, every code read once and the way
 * the window's page reads it (`readCouponByCode`: the coupon and its live
 * uses). A code no coupon has is `missing`; any other answer is a read that
 * failed, and fails the tool, never "the coupon is fine".
 */
async function couponsNamedBy(
  call: ReadHandle,
  windows: (PromoModal | null)[],
): Promise<Map<string, WindowCoupon>> {
  const codes = unique(
    windows.flatMap((window) =>
      window?.couponCode ? [window.couponCode] : [],
    ),
  );
  const read = await Promise.all(
    codes.map(async (code): Promise<[string, WindowCoupon]> => {
      const found = await readCouponByCode(call, code);
      if (found.ok) return [code, { kind: "found", coupon: found.coupon }];
      if (found.error === "not_found") return [code, { kind: "missing", code }];
      throw new Error("could not read the coupon a window names");
    }),
  );
  return new Map(read);
}

/** The coupon one window names, from what `couponsNamedBy` read for it. */
function couponOf(
  window: PromoModal | null,
  coupons: Map<string, WindowCoupon>,
): WindowCoupon {
  if (window === null || window.couponCode === null) return { kind: "none" };
  const coupon = coupons.get(window.couponCode);
  // Every code of the windows answered was read: one that was not would be
  // a coupon said to work without being asked.
  if (coupon === undefined) throw new Error("a window's coupon was not read");
  return coupon;
}

/** What a failed lookup of one coupon says to the assistant. */
function lookupFailure(error: CouponReadError, by: "id" | "code"): ToolResult {
  if (error === "invalid") {
    return fail(
      by === "id"
        ? "That is not a coupon id."
        : "That is not a valid coupon code: three to 32 letters, digits, hyphens or underscores, with no spaces.",
    );
  }
  if (error === "not_found") return fail(`No coupon has that ${by}.`);
  return fail("Could not read the coupon.");
}

export function registerCouponTools(server: ToolServer): void {
  defineTool(
    server,
    "list_coupons",
    {
      title: "List Coupons",
      description:
        "List the discount coupons, newest first: id, code, internal name, discount (type percent with percent, or fixed with amount_eur in euros), what it applies to (everything, or the services and session types it names, by name and id), who may use it (everyone, new_clients, newsletter, new_clients_and_newsletter, segment with the segment's name, custom, or unreadable, which reaches nobody), validity (starts_at and ends_at as UTC instants and starts_on and ends_on as Canary Islands calendar days, both ends inclusive, null when open), max_redemptions, max_per_client, uses (a use counts while its booking is not cancelled, as at the checkout), uses_left, active, segment_missing and state. state is the first that applies: inactive (switched off), not_started, expired, exhausted, otherwise active. Filter by status (one of those states, or all) and by search (a part of the code or the name, accents and case ignored). Returns total (how many match), offset, limit and the page of coupons. Read only: create_coupon, update_coupon and set_coupon_active change them.",
      inputSchema: {
        status: z.enum(COUPON_STATUS_FILTERS).default("all"),
        search: z.string().max(80).optional(),
        ...pagingShape,
      },
    },
    ({ status, search, limit, offset }) =>
      guarded("Could not read the coupons.", async () => {
        const call = handle();
        const now = new Date();
        const matching = filterCoupons(
          await readCouponList(call),
          { status, search },
          now,
        );
        const page = matching.slice(offset, offset + limit);
        const lookups = await lookupsFor(call, page);
        return json({
          total: matching.length,
          offset,
          limit,
          coupons: page.map((coupon) => shapeCoupon(coupon, lookups, now)),
        });
      }),
  );

  defineTool(
    server,
    "get_coupon",
    {
      title: "Get Coupon",
      description:
        "One coupon, by its id OR its code (give exactly one; the code is read in any case). Everything list_coupons returns, plus the conditions when it is for clients who meet some, created_at, updated_at, created_by (the account's id) and totals over all its live uses: uses, discount_eur (what it took off) and paid_eur (what those bookings hold today, less any refund). Read only.",
      inputSchema: {
        id: z.string().uuid().optional(),
        code: z.string().max(64).optional(),
      },
    },
    ({ id, code }) =>
      guarded("Could not read the coupon.", async () => {
        if ((id === undefined) === (code === undefined)) {
          return fail("Give exactly one of id or code.");
        }
        const call = handle();
        const reply =
          id !== undefined
            ? await readCouponById(call, id)
            : await readCouponByCode(call, code);
        if (!reply.ok) {
          return lookupFailure(reply.error, id !== undefined ? "id" : "code");
        }
        const { coupon } = reply;
        const now = new Date();
        const [lookups, createdBy, totals] = await Promise.all([
          lookupsFor(call, [coupon]),
          readCouponCreator(call, coupon.id),
          readCouponTotals(call, coupon.id),
        ]);
        return json(
          shapeCouponDetail(coupon, lookups, now, { createdBy, totals }),
        );
      }),
  );

  defineTool(
    server,
    "list_coupon_uses",
    {
      title: "List Coupon Uses",
      description:
        "The uses of one coupon (id from list_coupons), newest first: booking_id, the client's e-mail address (personal data), the code at the time, list_eur, discount_eur and final_eur, used_at, the booking's status now and live (false when that booking was cancelled, which frees the use). Cancelled uses are listed too, as history. Returns coupon_id, totals over all its live uses (uses, discount_eur, paid_eur), offset, limit, has_more and the page of uses. Read only.",
      inputSchema: { id: z.string().uuid(), ...pagingShape },
    },
    ({ id, limit, offset }) =>
      guarded("Could not read the uses of the coupon.", async () => {
        const couponId = couponIdSchema.safeParse(id);
        if (!couponId.success) return lookupFailure("invalid", "id");
        const call = handle();
        const page = await readCouponUsesPage(call, couponId.data, {
          offset,
          limit,
        });
        if (!page.ok) return lookupFailure(page.error, "id");
        const totals = await readCouponTotals(call, couponId.data);
        return json({
          coupon_id: couponId.data,
          totals: shapeTotals(totals),
          offset,
          limit,
          has_more: page.hasMore,
          uses: page.uses.map(shapeUse),
        });
      }),
  );

  defineTool(
    server,
    "list_welcome_windows",
    {
      title: "List Welcome Windows",
      description:
        "List the welcome windows (the promotional modals visitors see on entering the site), newest first: id, name (internal, never shown to visitors), enabled, kind (button: shows the coupon's code and leads to booking; capture: asks for an email address and emails the code, which is never in the window), its dates (starts_at and ends_at as UTC instants, starts_on and ends_on as Canary Islands days, both ends inclusive, null when open) and dates_state (open, not_started or ended), complete_languages (es, en: those with a title and a button), coupon_code and coupon (the coupon it announces: code, found, and the coupon's own state and warning: missing, inactive, not_started, expired or exhausted, null when it works), state, shows_now (whether the public route would show it to a visitor of some language right now) and updated_at. state is the first that applies: unreadable (stored but not a window the site can read: it never shows), off, scheduled (on, not started yet), ended (on, its end has passed), showing, blocked (on and inside its dates but it shows in no language: none is written, or its coupon would not work). Two windows that are on never share a moment, so at most one is showing. Filter by search (a part of the name, accents and case ignored). Returns total (how many match), offset, limit, as_of and the page of windows. The public site caches its answer for about a minute. Read only: set_welcome_window_enabled switches one; they are written in Settings, Welcome window.",
      inputSchema: {
        search: z.string().max(80).optional(),
        ...pagingShape,
      },
    },
    ({ search, limit, offset }) =>
      guarded("Could not read the welcome windows.", async () => {
        const call = handle();
        const now = new Date();
        const list = await listPromoWindowsOver(call);
        if (!list.ok) return fail("Could not read the welcome windows.");
        const matching = filterWindows(list.windows, search);
        const page = matching.slice(offset, offset + limit);
        // The coupons of the windows on the page only, each code once.
        const coupons = await couponsNamedBy(
          call,
          page.map((read) => read.window),
        );
        return json({
          total: matching.length,
          offset,
          limit,
          as_of: now.toISOString(),
          windows: page.map((read) =>
            shapeWindowListItem(read, couponOf(read.window, coupons), now),
          ),
        });
      }),
  );

  defineTool(
    server,
    "get_welcome_window",
    {
      title: "Get Welcome Window",
      description:
        "One welcome window (the promotional modal visitors see on entering the site): by its id (from list_welcome_windows), or with no id the one the site shows right now. The answer: id, name (internal, never shown to visitors), enabled, kind (button, or capture: it asks for an email address and emails the coupon's code, which is not in the window), delay_seconds, its dates (starts_at and ends_at as UTC instants, starts_on and ends_on as Canary Islands days, both ends inclusive) and dates_state (open, not_started or ended), state and shows_now (as list_welcome_windows says them), the coupon it announces (code, found, and the coupon's own state and warning: missing, inactive, not_started, expired or exhausted, null when it works), and for each language (es, en): complete (it has a title and a button), the texts (eyebrow, title, body, button; top_line and fineprint too for a capture window), url (the button's address; null is the booking page, and for a capture window it leads nowhere), shows_now (whether the public route would show it to a visitor of that language right now) and version (what the public reply carries, null while it is not showing). The coupon is judged even while the window is switched off. With no id and no window showing, the answer is shows_now: false with a note, and nothing else. A window stored in a shape the site cannot read says unreadable: true, and its texts are not given. The public site caches its answer for about a minute, so a change just made may take that long to show. Read only: set_welcome_window_enabled switches one; its texts are edited in Settings, Welcome window.",
      inputSchema: { id: z.string().uuid().optional() },
    },
    ({ id }) =>
      guarded("Could not read the welcome window.", async () => {
        const call = handle();
        const now = new Date();
        if (id !== undefined) {
          const got = await getPromoWindowOver(call, id);
          if (!got.ok) {
            return fail(
              got.error === "not_found"
                ? "No welcome window has that id."
                : "Could not read the welcome window.",
            );
          }
          const read: WindowRead = {
            id: got.id,
            name: got.setting.name,
            updatedAt: got.updatedAt,
            // A row the schema refuses is never described from the default
            // the page would open on.
            window: got.unreadable ? null : got.setting,
          };
          const coupons = await couponsNamedBy(call, [read.window]);
          return json(
            shapeWelcomeWindow(read, couponOf(read.window, coupons), now),
          );
        }

        // The one showing now: the public route's own choice among the windows
        // that can show at this instant (only their coupons are read).
        const list = await listPromoWindowsOver(call);
        if (!list.ok) return fail("Could not read the welcome window.");
        const open = list.windows.flatMap((read) =>
          read.window !== null && windowOpenNow(read.window, now)
            ? [{ read, setting: read.window }]
            : [],
        );
        const coupons = await couponsNamedBy(
          call,
          open.map(({ setting }) => setting),
        );
        const shown = windowShowingNow(
          open.map(({ read, setting }) =>
            windowEntryOf(read.id, setting, couponOf(setting, coupons)),
          ),
          now,
        );
        const chosen =
          shown === null
            ? undefined
            : open.find(({ read }) => read.id === shown.id);
        if (chosen === undefined) {
          return json(shapeNoWindowShowing(list.windows.length, now));
        }
        return json(
          shapeWelcomeWindow(
            chosen.read,
            couponOf(chosen.setting, coupons),
            now,
          ),
        );
      }),
  );
}
