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
  shapeCoupon,
  shapeCouponDetail,
  shapeTotals,
  shapeUse,
  shapeWelcomeWindow,
  NO_NAMES,
  type CouponLookups,
  type WindowCoupon,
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
import { readPromoModalOver } from "@/lib/promo/read";

const handle = (): ReadHandle => readHandleOf(getAdminClient().database);

/**
 * Coupons and the welcome window, for the centre's own assistants. READ ONLY,
 * and for administrators only (`TOOL_ACCESS`): the rules of a discount are the
 * administrator's, and the uses of a coupon carry customers' e-mail addresses.
 * Creating, changing and switching a coupon, and saving the window, stay in the
 * dashboard; there is no tool for them (`coupons-mcp.test.ts` keeps it so).
 *
 * Every read is the dashboard's own function over a handle (`read.ts` of the
 * coupons and of the window), so a use counts here exactly as it counts on the
 * screen and at the checkout, and the state of a coupon is the one rule the
 * page and the public route share. A read that fails fails the tool with a
 * plain sentence: never a list that looks complete and is not, never "off".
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
        "List the discount coupons, newest first: id, code, internal name, discount (type percent with percent, or fixed with amount_eur in euros), what it applies to (everything, or the services and session types it names, by name and id), who may use it (everyone, new_clients, newsletter, new_clients_and_newsletter, segment with the segment's name, custom, or unreadable, which reaches nobody), validity (starts_at and ends_at as UTC instants and starts_on and ends_on as Canary Islands calendar days, both ends inclusive, null when open), max_redemptions, max_per_client, uses (a use counts while its booking is not cancelled, as at the checkout), uses_left, active, segment_missing and state. state is the first that applies: inactive (switched off), not_started, expired, exhausted, otherwise active. Filter by status (one of those states, or all) and by search (a part of the code or the name, accents and case ignored). Returns total (how many match), offset, limit and the page of coupons. Read only: coupons are created and changed from the dashboard.",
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
    "get_welcome_window",
    {
      title: "Get Welcome Window",
      description:
        "The welcome window (the promotional modal visitors see on entering the site), as saved: enabled, delay_seconds, its dates (starts_at and ends_at as UTC instants, starts_on and ends_on as Canary Islands days, both ends inclusive) and dates_state (open, not_started or ended), the coupon it announces (code, found, and the coupon's own state and warning: missing, inactive, not_started, expired or exhausted, null when it works), and for each language (es, en): complete (it has a title and a button), the texts (eyebrow, title, body, button), url (the button's address; null is the booking page), shows_now (whether the public route would show it to a visitor of that language right now) and version (what the public reply carries, null while it is not showing). The coupon is judged even while the window is switched off. The public site caches its answer for about a minute, so a change just made may take that long to show. If it was never saved the answer is saved: false; if it is stored but unreadable the site shows none and the answer says so. Read only: the window is edited in Settings, Welcome window.",
    },
    () =>
      guarded("Could not read the welcome window.", async () => {
        const call = handle();
        const read = await readPromoModalOver(call);
        if (!read.ok) return fail("Could not read the welcome window.");
        const code =
          read.updatedAt !== null && !read.unreadable
            ? read.setting.couponCode
            : null;
        let coupon: WindowCoupon = { kind: "none" };
        if (code !== null) {
          const found = await readCouponByCode(call, code);
          if (found.ok) coupon = { kind: "found", coupon: found.coupon };
          else if (found.error === "not_found")
            coupon = { kind: "missing", code };
          else return fail("Could not read the coupon the window names.");
        }
        // The window's coupon is printed by its own state and discount, not by
        // what it applies to or who it is for, so no name is looked up.
        return json(
          shapeWelcomeWindow(
            {
              setting: read.setting,
              updatedAt: read.updatedAt,
              unreadable: read.unreadable,
            },
            coupon,
            NO_NAMES,
            new Date(),
          ),
        );
      }),
  );
}
