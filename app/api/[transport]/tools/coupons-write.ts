import { isDeepStrictEqual } from "node:util";
import { revalidateTag } from "next/cache";
import { z } from "zod";
import { actorToken } from "@/lib/mcp/actor";
import { dayShape } from "@/lib/mcp/paging";
import { refusal } from "@/lib/mcp/refusal";
import { defineTool, fail, json, type ToolServer } from "@/lib/mcp/tool";
import {
  newClientConditions,
  parseEligibility,
} from "@/lib/coupons/eligibility";
import { canaryDayEnd, canaryDayStart } from "@/lib/coupons/form-state";
import { getCouponCore, listCouponsCore } from "@/lib/coupons/read";
import { eurosToCents, normalizeCouponCode } from "@/lib/coupons/rules";
import { saveCouponCore, setCouponActiveCore } from "@/lib/coupons/save";
import { PROMO_MODAL_TAG } from "@/lib/promo/constants";
import { setPromoWindowEnabledCore } from "@/lib/promo/save";

/**
 * The writes of coupons and of the welcome windows' switch, administrators
 * only, through the cores the dashboard saves with (`saveCouponCore`,
 * `setCouponActiveCore`, `setPromoWindowEnabledCore`). No delete.
 */

/** A Server Action drops this with `updateTag`, which only works there. */
function dropWindowCache(): void {
  try {
    revalidateTag(PROMO_MODAL_TAG, { expire: 0 });
  } catch {
    console.error("[mcp] could not drop the welcome window's cache");
  }
}

const REFUSALS = {
  not_found: "No coupon has that id.",
  stale: "It changed since you read it: read it again with get_coupon.",
  code_taken: "Another coupon already has that code.",
  code_locked: "The code cannot change once the coupon has been used.",
  code_in_window:
    "A welcome window names this code: change the window first, in the panel.",
  unknown_service: "One of service_ids is not a service.",
  unknown_tier: "One of tier_ids is not a session type.",
  unknown_segment: "No segment has that id.",
  discount_never_applies:
    "No session it covers could take that discount (too large, or nothing covered has a price).",
};

const fields = {
  code: z.string().max(64),
  name: z.string().max(80).describe("Internal name."),
  discount_type: z.enum(["percent", "fixed"]),
  percent: z.number().int().min(1).max(99).optional(),
  amount_eur: z.number().positive().optional(),
  service_ids: z.array(z.string()).describe("Empty with tier_ids: everything."),
  tier_ids: z.array(z.string().uuid()),
  starts_on: dayShape.nullable().describe("Canary day; null is open."),
  ends_on: dayShape.nullable().describe("Canary day, included; null is open."),
  max_redemptions: z.number().int().min(1).nullable(),
  max_per_client: z.number().int().min(1),
  who: z.enum([
    "everyone",
    "new_clients",
    "newsletter",
    "new_clients_and_newsletter",
    "segment",
  ]),
  segment_id: z.string().uuid().optional(),
};

function eligibilityOf(who: string, segmentId: string | undefined) {
  if (who === "everyone") return { kind: "everyone" };
  if (who === "segment") return { kind: "segment", segmentId };
  return {
    kind: "conditions",
    conditions: newClientConditions({
      newClients: who !== "newsletter",
      newsletterOnly: who !== "new_clients",
    }),
  };
}

/** Null when the amount that goes with the type is missing. */
function discountValueOf(
  type: "percent" | "fixed",
  percent: number | undefined,
  amountEur: number | undefined,
): number | null {
  if (type === "percent") return percent ?? null;
  return amountEur === undefined ? null : eurosToCents(amountEur);
}

const NO_VALUE =
  "Give percent for a percent coupon, amount_eur for a fixed one.";

const startOf = (day: string | null) =>
  day === null ? null : canaryDayStart(day);
const endOf = (day: string | null) => (day === null ? null : canaryDayEnd(day));

export function registerCouponWriteTools(server: ToolServer): void {
  defineTool(
    server,
    "create_coupon",
    {
      title: "Create Coupon",
      description:
        "Create a discount coupon. Confirm the values with the person first. Codes are unique, so repeating the same call never makes a second coupon: it answers with the one that exists.",
      needsManage: true,
      annotations: { destructiveHint: false, idempotentHint: true },
      inputSchema: { ...fields, active: z.boolean() },
    },
    async (input, auth) => {
      const token = actorToken(auth);
      const value = discountValueOf(
        input.discount_type,
        input.percent,
        input.amount_eur,
      );
      if (value === null) return fail(NO_VALUE);
      const form = {
        code: input.code,
        name: input.name,
        discountType: input.discount_type,
        discountValue: value,
        serviceIds: input.service_ids,
        tierIds: input.tier_ids,
        startsAt: startOf(input.starts_on),
        endsAt: endOf(input.ends_on),
        maxRedemptions: input.max_redemptions,
        maxPerClient: input.max_per_client,
        eligibility: eligibilityOf(input.who, input.segment_id),
        active: input.active,
      };
      const { reply, written } = await saveCouponCore(
        token,
        { mode: "create" },
        form,
      );
      if (written) dropWindowCache();
      if (reply.ok) {
        return json({ created: true, id: reply.id, code: reply.code });
      }
      if (reply.error === "code_taken") {
        // A retry of a creation that did land: every value the same.
        const list = await listCouponsCore(token);
        const code = normalizeCouponCode(input.code);
        const made = list.ok
          ? list.coupons.find((coupon) => coupon.code === code)
          : undefined;
        if (
          made &&
          isDeepStrictEqual(
            {
              name: made.name,
              discountType: made.discountType,
              discountValue: made.discountValue,
              serviceIds: [...made.serviceIds].sort(),
              tierIds: [...made.tierIds].sort(),
              startsAt: made.startsAt,
              endsAt: made.endsAt,
              maxRedemptions: made.maxRedemptions,
              maxPerClient: made.maxPerClient,
              eligibility: made.eligibility,
              active: made.active,
            },
            {
              name: input.name.trim(),
              discountType: form.discountType,
              discountValue: form.discountValue,
              serviceIds: [...form.serviceIds].sort(),
              tierIds: form.tierIds.map((id) => id.toLowerCase()).sort(),
              startsAt: form.startsAt,
              endsAt: form.endsAt,
              maxRedemptions: form.maxRedemptions,
              maxPerClient: form.maxPerClient,
              eligibility: parseEligibility(form.eligibility),
              active: form.active,
            },
          )
        ) {
          return json({
            created: false,
            already_exists: true,
            id: made.id,
            code,
          });
        }
      }
      return refusal(reply.error, {
        ...REFUSALS,
        invalid: `The value of ${"field" in reply ? (reply.field ?? "a field") : "a field"} is not valid.`,
      });
    },
  );

  defineTool(
    server,
    "update_coupon",
    {
      title: "Change Coupon",
      description:
        "Change a coupon: send only what changes, plus expected_updated_at (updated_at from get_coupon). Switching it on or off is set_coupon_active.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: false },
      inputSchema: {
        id: z.string().uuid(),
        expected_updated_at: z.string(),
        ...z.object(fields).partial().shape,
      },
    },
    async (input, auth) => {
      const token = actorToken(auth);
      const current = await getCouponCore(token, input.id);
      if (!current.ok) return refusal(current.error, REFUSALS);
      const coupon = current.coupon;
      const type = input.discount_type ?? coupon.discountType;
      const sameType = type === coupon.discountType;
      const given = type === "percent" ? input.percent : input.amount_eur;
      const value =
        given === undefined
          ? sameType
            ? coupon.discountValue
            : null
          : discountValueOf(type, input.percent, input.amount_eur);
      if (value === null) return fail(NO_VALUE);
      const eligibility = input.who
        ? eligibilityOf(input.who, input.segment_id)
        : coupon.eligibility;
      if (!eligibility) {
        return fail("Who may use this coupon cannot be read: send who.");
      }
      const { reply, written } = await saveCouponCore(
        token,
        { mode: "update", id: input.id },
        {
          expectedUpdatedAt: input.expected_updated_at,
          code: input.code ?? coupon.code,
          name: input.name ?? coupon.name,
          discountType: type,
          discountValue: value,
          serviceIds: input.service_ids ?? coupon.serviceIds,
          tierIds: input.tier_ids ?? coupon.tierIds,
          startsAt:
            input.starts_on === undefined
              ? coupon.startsAt
              : startOf(input.starts_on),
          endsAt:
            input.ends_on === undefined ? coupon.endsAt : endOf(input.ends_on),
          maxRedemptions:
            input.max_redemptions === undefined
              ? coupon.maxRedemptions
              : input.max_redemptions,
          maxPerClient: input.max_per_client ?? coupon.maxPerClient,
          eligibility,
          active: coupon.active,
        },
      );
      if (written) dropWindowCache();
      if (!reply.ok) {
        return refusal(reply.error, {
          ...REFUSALS,
          invalid: `The value of ${reply.field ?? "a field"} is not valid.`,
        });
      }
      return json({ saved: true, id: reply.id, updated_at: reply.updatedAt });
    },
  );

  defineTool(
    server,
    "set_coupon_active",
    {
      title: "Switch Coupon On or Off",
      description:
        "Switch a coupon on or off. Off is how a coupon is annulled: it stops working and keeps its history.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: { id: z.string().uuid(), active: z.boolean() },
    },
    async ({ id, active }, auth) => {
      const { reply, written } = await setCouponActiveCore(
        actorToken(auth),
        id,
        active,
      );
      if (written) dropWindowCache();
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json({ id, active });
    },
  );

  defineTool(
    server,
    "set_welcome_window_enabled",
    {
      title: "Switch a Welcome Window On or Off",
      description:
        "Switch a welcome window (id from list_welcome_windows) on or off. On, visitors of the public site see it within its dates.",
      needsManage: true,
      annotations: {
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: { id: z.string().uuid(), enabled: z.boolean() },
    },
    async ({ id, enabled }, auth) => {
      const { reply, written } = await setPromoWindowEnabledCore(
        actorToken(auth),
        { id, enabled },
      );
      if (written) dropWindowCache();
      if (!reply.ok) {
        return refusal(reply.error, {
          not_found: "No welcome window has that id.",
          unknown_coupon: "It names a coupon code that no coupon has.",
          overlaps:
            "It would be on at the same time as another window: switch that one off first or change the dates in the panel.",
        });
      }
      return json({ id, enabled });
    },
  );
}
