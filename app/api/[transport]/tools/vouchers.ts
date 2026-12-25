import { z } from "zod";
import {
  assignBookingBonus,
  clearBookingBonus,
  fetchBonusPlans,
  fetchContactBonuses,
  grantContactBonus,
  upsertBonusPlan,
} from "@/actions/bonuses";
import { actorToken } from "@/lib/mcp/actor";
import { refusal } from "@/lib/mcp/refusal";
import { DESK_METHODS } from "@/lib/payments/methods";
import { defineTool, json, type ToolServer } from "@/lib/mcp/tool";

/**
 * Bonuses (session vouchers), as the dashboard handles them: every tool calls
 * the panel's own function with the caller as the verified person, so the role
 * rules and the checks are the panel's. A sold bonus cannot be edited, and the
 * only way the panel removes one is a permanent delete: no tool for either.
 */

const BOOKING_REFUSALS = {
  not_found: "No booking has that id.",
  no_contact: "That booking has no contact or no session type.",
  already_assigned: "That booking is already paid with a bonus or a gift card.",
  has_payment: "That booking already has money on it.",
  has_coupon: "That booking carries a coupon: take it off in the panel first.",
  not_usable:
    "That bonus cannot pay it: wrong client or session type, expired, or no sessions left.",
};

export function registerVoucherTools(server: ToolServer): void {
  defineTool(
    server,
    "list_bonus_plans",
    {
      title: "List Bonus Plans",
      description:
        "The bonuses the centre sells: id, session type (tier_id and label), sessions, price in euros, validity in days and whether it is on sale.",
    },
    async (_args, auth) => {
      const plans = await fetchBonusPlans(actorToken(auth));
      return json(
        plans.map((plan) => ({
          id: plan.id,
          tier_id: plan.tierId,
          session_type: plan.tierLabel,
          sessions: plan.sessions,
          price_eur: plan.priceEur,
          validity_days: plan.validityDays,
          active: plan.active,
        })),
      );
    },
  );

  defineTool(
    server,
    "save_bonus_plan",
    {
      title: "Create or Change a Bonus Plan",
      description:
        "Create a bonus plan (no id) or change one (id from list_bonus_plans); send every field. active false takes it off sale. Bonuses already sold keep what was bought. There is one plan per session type and number of sessions, so repeating a creation is refused as duplicate.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: {
        id: z.string().uuid().optional(),
        tier_id: z.string().uuid(),
        sessions: z.number().int().min(1).max(50),
        price_eur: z.number().min(0),
        validity_days: z.number().int().min(1).max(1095),
        active: z.boolean(),
      },
    },
    async (input, auth) => {
      const token = actorToken(auth);
      // The action's update of an id nobody has changes nothing and says ok.
      if (
        input.id &&
        !(await fetchBonusPlans(token)).some((plan) => plan.id === input.id)
      ) {
        return refusal("not_found", {
          not_found: "No bonus plan has that id.",
        });
      }
      const { error } = await upsertBonusPlan(token, {
        ...(input.id ? { id: input.id } : {}),
        tierId: input.tier_id,
        sessions: input.sessions,
        priceEur: input.price_eur,
        validityDays: input.validity_days,
        active: input.active,
      });
      if (error) {
        return refusal(error, {
          duplicate:
            "There is already a plan for that session type and number of sessions (see list_bonus_plans).",
        });
      }
      return json({ saved: true });
    },
  );

  defineTool(
    server,
    "list_contact_bonuses",
    {
      title: "List a Client's Bonuses",
      description:
        "The bonuses one contact holds: id, session type, sessions total, used, lost and left, price, how it was paid, dates, notes and the bookings that drew on each.",
      inputSchema: { contact_id: z.string().uuid() },
    },
    async ({ contact_id }, auth) => {
      const bonuses = await fetchContactBonuses(actorToken(auth), contact_id);
      return json(
        bonuses.map((b) => ({
          id: b.id,
          tier_id: b.tierId,
          session_type: b.tierLabel,
          sessions_total: b.sessionsTotal,
          sessions_used: b.used,
          sessions_lost: b.lost,
          sessions_left: b.remaining,
          price_eur: b.priceEur,
          paid_method: b.paidMethod,
          purchased_at: b.purchasedAt,
          expires_at: b.expiresAt,
          notes: b.notes,
          bookings: b.bookings,
        })),
      );
    },
  );

  defineTool(
    server,
    "sell_bonus",
    {
      title: "Sell a Bonus",
      description:
        'Record the sale of a bonus to a contact (plan_id from list_bonus_plans, on sale), paid at the centre with paid_method ("free" gives it away: nothing is charged; administrators and staff). Ask the person before calling it. request_id is a new uuid you make for this sale: send the same one on a retry and no second bonus is created.',
      needsManage: true,
      annotations: { destructiveHint: false, idempotentHint: true },
      inputSchema: {
        request_id: z.string().uuid(),
        contact_id: z.string().uuid(),
        plan_id: z.string().uuid(),
        paid_method: z.enum(DESK_METHODS),
        notes: z.string().trim().max(500).optional(),
      },
    },
    async (input, auth) => {
      const { error } = await grantContactBonus(actorToken(auth), {
        requestId: input.request_id,
        contactId: input.contact_id,
        planId: input.plan_id,
        paidMethod: input.paid_method,
        notes: input.notes,
      });
      if (error) {
        return refusal(error, {
          plan_unavailable: "That plan is not on sale.",
          request_used:
            "That request_id belongs to another sale: make a new one.",
        });
      }
      return json({ sold: true, id: input.request_id });
    },
  );

  defineTool(
    server,
    "assign_bonus_to_booking",
    {
      title: "Pay a Booking With a Bonus",
      description:
        "Draw one session of a client's bonus for an existing booking of hers that has no money on it.",
      needsManage: true,
      annotations: { destructiveHint: false, idempotentHint: true },
      inputSchema: {
        booking_id: z.string().uuid(),
        bonus_id: z.string().uuid(),
      },
    },
    async ({ booking_id, bonus_id }, auth) => {
      const { error } = await assignBookingBonus(actorToken(auth), {
        bookingId: booking_id,
        bonusId: bonus_id,
      });
      if (error) return refusal(error, BOOKING_REFUSALS);
      return json({ assigned: true, booking_id, bonus_id });
    },
  );

  defineTool(
    server,
    "remove_bonus_from_booking",
    {
      title: "Give a Bonus Session Back",
      description:
        "Take the bonus off a booking: the session goes back to the bonus and the booking is unpaid again.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: { booking_id: z.string().uuid() },
    },
    async ({ booking_id }, auth) => {
      const { error } = await clearBookingBonus(actorToken(auth), booking_id);
      if (error) {
        return refusal(error, {
          not_found: "That booking does not exist or has no bonus on it.",
        });
      }
      return json({ removed: true, booking_id });
    },
  );
}
