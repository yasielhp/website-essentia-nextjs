import { changeGiftTreatmentCore } from "@/lib/gifts/change-treatment";
import { z } from "zod";
import { actorToken } from "@/lib/mcp/actor";
import { pagingShape, dayShape } from "@/lib/mcp/paging";
import { refusal } from "@/lib/mcp/refusal";
import { defineTool, json, type ToolServer } from "@/lib/mcp/tool";
import {
  cancelGiftCardCore,
  getGiftCardCore,
  listGiftCardsCore,
  redeemGiftCardCore,
  resendGiftCardCore,
  restoreGiftCardCore,
  updateGiftCardCore,
} from "@/lib/gifts/admin";
import { bookGiftCardCore } from "@/lib/gifts/book";
import { createGiftCardCore, giftDeskTreatmentsCore } from "@/lib/gifts/desk";
import { GIFT_DESK_METHODS } from "@/lib/gifts/desk-schema";

/**
 * Gift cards, for administrators and staff as in the dashboard: each tool
 * calls the core its button calls (`app/lib/gifts/`), which checks the role
 * again and writes. There is no delete and no tool that marks a card paid;
 * cancelling never returns money.
 */

const REFUSALS = {
  not_found: "No gift card has that id.",
  not_redeemable: "That card cannot be redeemed (never paid, or cancelled).",
  already_redeemed: "That card was already redeemed.",
  already_cancelled: "That card is already cancelled.",
  not_cancellable: "That card cannot be cancelled: it was never paid.",
  not_redeemed: "That card is not redeemed.",
  not_editable: "That card can no longer be changed.",
  not_sendable: "That card cannot be sent: it is not a live, paid card.",
  expired: "That card is past its last day.",
  scheduled: "That card is set for a later day and will go by itself then.",
  in_progress: "That card is being sent right now.",
  day_locked:
    "The card is already sent or being sent: its delivery day cannot change.",
  booking_not_found: "No booking has that id.",
  booking_active:
    "The booking it was used for still stands: cancel that booking first.",
  slot_taken: "Nobody who does that session is free then.",
  not_giftable: "That session type cannot be given as a gift.",
  treatment_changed:
    "The card or the difference is not that one any more: read get_gift_card and list_giftable_treatments again and confirm it.",
  price_changed:
    "The price is not that one any more: read list_giftable_treatments again and confirm it.",
};

const idInput = { id: z.string().uuid() };

export function registerGiftTools(server: ToolServer): void {
  defineTool(
    server,
    "list_gift_cards",
    {
      title: "List Gift Cards",
      description:
        "Gift cards, newest first, with their code as the dashboard shows it, treatment, giver, recipient, state and dates. query finds one by its exact code or bank order. Unpaid orders only with include_unpaid. state filters the list (the newest 500 at most).",
      inputSchema: {
        query: z.string().max(64).optional(),
        include_unpaid: z.boolean().default(false),
        state: z
          .enum(["paid", "delivered", "redeemed", "cancelled"])
          .optional(),
        ...pagingShape,
      },
    },
    async ({ query, include_unpaid, state, limit, offset }, auth) => {
      const reply = await listGiftCardsCore(actorToken(auth), {
        includeUnpaid: include_unpaid,
        ...(query ? { query } : {}),
      });
      if (!reply.ok) {
        return refusal(reply.error, {
          invalid: "That is not a whole gift card code or bank order.",
        });
      }
      const cards = state
        ? reply.cards.filter((card) => card.status === state)
        : reply.cards;
      return json({
        total: cards.length,
        older_cards_not_listed: reply.truncated,
        offset,
        limit,
        cards: cards.slice(offset, offset + limit),
      });
    },
  );

  defineTool(
    server,
    "get_gift_card",
    {
      title: "Get Gift Card",
      description:
        "One gift card in full, its dedication and the booking it was used for included.",
      inputSchema: idInput,
    },
    async ({ id }, auth) => {
      const reply = await getGiftCardCore(actorToken(auth), { id });
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json(reply.card);
    },
  );

  defineTool(
    server,
    "list_giftable_treatments",
    {
      title: "List Giftable Treatments",
      description:
        "What can be given as a gift today, with tier_id, minutes and price in cents: what create_gift_card needs.",
    },
    async (_args, auth) => {
      const reply = await giftDeskTreatmentsCore(actorToken(auth));
      if (!reply.ok) return refusal(reply.error);
      return json(reply.treatments);
    },
  );

  defineTool(
    server,
    "create_gift_card",
    {
      title: "Create Gift Card",
      description:
        "Create a gift card sold and paid at the centre. It is born paid and EMAILS the giver a receipt and the recipient the card (at once, or on deliver_on), so confirm every detail with the person first. expected_price_cents is the price she saw in list_giftable_treatments. request_id is a new uuid for this sale: the same one on a retry never makes a second card.",
      needsManage: true,
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        request_id: z.string().uuid(),
        tier_id: z.string().uuid(),
        expected_price_cents: z.number().int().positive(),
        paid_method: z.enum(GIFT_DESK_METHODS),
        sender_name: z.string(),
        sender_email: z.string(),
        recipient_name: z.string(),
        recipient_email: z.string(),
        message: z.string().optional(),
        deliver_on: dayShape
          .nullable()
          .default(null)
          .describe("Canary day to send the card; null is now."),
        language: z.enum(["es", "en"]),
      },
    },
    async (input, auth) => {
      const reply = await createGiftCardCore(actorToken(auth), {
        requestId: input.request_id,
        tierId: input.tier_id,
        expectedPriceCents: input.expected_price_cents,
        paidMethod: input.paid_method,
        senderName: input.sender_name,
        senderEmail: input.sender_email,
        recipientName: input.recipient_name,
        recipientEmail: input.recipient_email,
        ...(input.message ? { message: input.message } : {}),
        deliverOn: input.deliver_on,
        locale: input.language,
      });
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json({
        id: reply.id,
        code: reply.code,
        delivery: reply.delivery,
      });
    },
  );

  defineTool(
    server,
    "update_gift_card",
    {
      title: "Change a Gift Card",
      description:
        "Change who a live card is from or for, the recipient's address, the dedication or, while unsent, the delivery day. Send only what changes. It sends nothing: use resend_gift_card for that.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: {
        ...idInput,
        sender_name: z.string().optional(),
        recipient_name: z.string().optional(),
        recipient_email: z.string().optional(),
        message: z.string().optional().describe("Empty removes it."),
        deliver_on: dayShape.nullable().optional(),
      },
    },
    async (input, auth) => {
      const token = actorToken(auth);
      // The core takes the whole set: what is not sent stays as it is.
      const current = await getGiftCardCore(token, { id: input.id });
      if (!current.ok) return refusal(current.error, REFUSALS);
      const card = current.card;
      const reply = await updateGiftCardCore(token, {
        id: input.id,
        senderName: input.sender_name ?? card.senderName,
        recipientName: input.recipient_name ?? card.recipientName,
        recipientEmail: input.recipient_email ?? card.recipientEmail,
        message: input.message ?? card.message ?? "",
        ...(input.deliver_on !== undefined &&
        input.deliver_on !== card.deliverOn
          ? { deliverOn: input.deliver_on }
          : {}),
      });
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json({ saved: true, id: input.id });
    },
  );

  defineTool(
    server,
    "change_gift_card_treatment",
    {
      title: "Change What a Gift Card Gives",
      description:
        "Move a live card to another giftable treatment. If it costs more than the card is worth (get_gift_card's valueCents), the difference is paid at the centre: expected_extra_cents is that difference (0 for none) and paid_method how it was collected, so confirm both with the person first. A cheaper one gives nothing back. It sends nothing.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: false },
      inputSchema: {
        ...idInput,
        from_tier_id: z.string().uuid().describe("get_gift_card's tierId."),
        tier_id: z.string().uuid().describe("One of list_giftable_treatments."),
        expected_extra_cents: z.number().int().min(0),
        paid_method: z.enum(GIFT_DESK_METHODS).optional(),
      },
    },
    async (input, auth) => {
      const reply = await changeGiftTreatmentCore(actorToken(auth), {
        id: input.id,
        fromTierId: input.from_tier_id,
        tierId: input.tier_id,
        expectedExtraCents: input.expected_extra_cents,
        paidMethod: input.paid_method ?? null,
      });
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json({ saved: true, id: input.id });
    },
  );

  const act = (
    name: "resend_gift_card" | "cancel_gift_card" | "restore_gift_card",
    title: string,
    description: string,
    core: (
      token: string,
      input: { id: string },
    ) => Promise<{ ok: true } | { ok: false; error: string }>,
    annotations: {
      destructiveHint: boolean;
      idempotentHint: boolean;
      openWorldHint?: boolean;
    },
  ) =>
    defineTool(
      server,
      name,
      {
        title,
        description,
        needsManage: true,
        annotations,
        inputSchema: idInput,
      },
      async ({ id }, auth) => {
        const reply = await core(actorToken(auth), { id });
        if (!reply.ok) return refusal(reply.error, REFUSALS);
        return json({ done: true, id });
      },
    );

  act(
    "resend_gift_card",
    "Send a Gift Card Again",
    "Email the card again to the recipient's address on it. Each call sends one email.",
    resendGiftCardCore,
    { destructiveHint: false, idempotentHint: false, openWorldHint: true },
  );
  act(
    "cancel_gift_card",
    "Cancel Gift Card",
    "Cancel a paid card that was not redeemed: it stops working for good. NO money is returned: the team returns it by hand (the Redsys portal, or at the centre). Ask before calling it.",
    cancelGiftCardCore,
    { destructiveHint: true, idempotentHint: true },
  );
  act(
    "restore_gift_card",
    "Put a Redeemed Card Back",
    "Make a redeemed card usable again, when the session it paid for was cancelled at least 24 hours ahead (the team's call).",
    restoreGiftCardCore,
    { destructiveHint: false, idempotentHint: true },
  );

  defineTool(
    server,
    "redeem_gift_card",
    {
      title: "Redeem Gift Card",
      description:
        "Mark a card as used, once, optionally naming the booking made for it (the booking's money is not touched). To make the booking and redeem in one step use book_gift_card.",
      needsManage: true,
      annotations: { destructiveHint: true, idempotentHint: true },
      inputSchema: {
        ...idInput,
        booking_id: z.string().uuid().optional(),
      },
    },
    async ({ id, booking_id }, auth) => {
      const reply = await redeemGiftCardCore(actorToken(auth), {
        id,
        bookingId: booking_id ?? null,
      });
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json({ redeemed: true, id });
    },
  );

  defineTool(
    server,
    "book_gift_card",
    {
      title: "Book a Gift Card's Session",
      description:
        "Make the booking a gift card pays for, on that day and hour at the centre, and redeem the card. The recipient and the professional are told. A card already redeemed books nothing.",
      needsManage: true,
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: {
        ...idInput,
        date: dayShape,
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      },
    },
    async ({ id, date, time }, auth) => {
      const reply = await bookGiftCardCore(actorToken(auth), {
        id,
        date,
        time,
      });
      if (!reply.ok) return refusal(reply.error, REFUSALS);
      return json({ booked: true, booking_id: reply.bookingId });
    },
  );
}
