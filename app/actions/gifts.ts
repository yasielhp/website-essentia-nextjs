"use server";

import {
  changeGiftTreatmentCore,
  type ChangeTreatmentReply,
} from "@/lib/gifts/change-treatment";
import { updateTag } from "next/cache";
import {
  cancelGiftCardCore,
  getGiftCardCore,
  listGiftCardsCore,
  redeemGiftCardCore,
  resendGiftCardCore,
  restoreGiftCardCore,
  updateGiftCardCore,
  type CancelReply,
  type GiftCardReply,
  type GiftListReply,
  type UpdateReply,
  type RedeemReply,
  type RestoreReply,
  type ResendReply,
} from "@/lib/gifts/admin";
import { bookGiftCardCore, type BookReply } from "@/lib/gifts/book";
import {
  createGiftCardCore,
  giftDeskTreatmentsCore,
  type GiftDeskReply,
  type GiftDeskTreatmentsReply,
} from "@/lib/gifts/desk";
import {
  readGiftChoiceCore,
  saveHomeGiftsCore,
  type GiftChoiceReply,
  type GiftChoiceSaveReply,
} from "@/lib/gifts/choice-admin";
import { GIFT_CHOICE_CACHE_TAG } from "@/lib/gifts/choice";

/**
 * The team's side of gift cards: the list (and its search by code or bank
 * order), one card, redeeming it, cancelling it (the withdrawal), putting a
 * redeemed one back, editing it, sending it again and creating one paid at the
 * centre. Administrators and staff only; the rules are in `app/lib/gifts/admin.ts`
 * (who may ask, the strict inputs, one conditional write, an answer within
 * eight seconds whatever the database does). These are public endpoints like
 * every Server Action: the access token is checked on the server, never taken
 * on the browser's word, and an anonymous caller, a partner and a client all
 * get the same `forbidden`.
 *
 * A module of actions exports ONLY async functions (a type or a constant
 * exported from here crashes at run time, and the build does not notice): the
 * shapes of the answers are in `@/lib/gifts/admin` and `@/lib/gifts/desk`.
 *
 * A card exists because Redsys said so (the webhook) or because a member of
 * the team sold it at the desk and `createGiftCard` made it (owner's decision
 * of 2026-12-25; `@/lib/gifts/desk`). THERE IS NO DELETE and no action that
 * marks an existing card paid: a card that was sold is history (cancelling
 * turns its status, it does not remove it). `gifts-writes.test.ts` fails if an
 * action here is added without being listed.
 *
 * Never throw and never return the database's text: every failure is a key the
 * screen translates.
 */

/** The cards, newest first (unpaid orders left out unless asked for). */
export async function listGiftCards(
  accessToken: string | null,
  input: unknown = {},
): Promise<GiftListReply> {
  return listGiftCardsCore(accessToken, input);
}

/** One card, for its own page. */
export async function getGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<GiftCardReply> {
  return getGiftCardCore(accessToken, input);
}

/** Marks a card redeemed; optionally says which booking was made for it. */
export async function redeemGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<RedeemReply> {
  return redeemGiftCardCore(accessToken, input);
}

/** Redeems a card for the day and hour given, making the booking with them. */
export async function bookGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<BookReply> {
  return bookGiftCardCore(accessToken, input);
}

/** Sends the recipient's card again, to the address on the card. */
export async function resendGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<ResendReply> {
  return resendGiftCardCore(accessToken, input);
}

/** Cancels a card that was paid and not redeemed (the buyer's withdrawal). */
export async function cancelGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<CancelReply> {
  return cancelGiftCardCore(accessToken, input);
}

/** Puts a redeemed card back (its session was cancelled in time). */
export async function restoreGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<RestoreReply> {
  return restoreGiftCardCore(accessToken, input);
}

/** Edits what is written on a card (not redeemed, cancelled or expired). */
export async function updateGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<UpdateReply> {
  return updateGiftCardCore(accessToken, input);
}

/** Changes what a card gives; a dearer treatment collects the difference. */
export async function changeGiftTreatment(
  accessToken: string | null,
  input: unknown,
): Promise<ChangeTreatmentReply> {
  return changeGiftTreatmentCore(accessToken, input);
}

/** What can be given today, for the desk's form. */
export async function giftDeskTreatments(
  accessToken: string | null,
): Promise<GiftDeskTreatmentsReply> {
  return giftDeskTreatmentsCore(accessToken);
}

/** Creates a card paid at the centre and sends what it owes. */
export async function createGiftCard(
  accessToken: string | null,
  input: unknown,
): Promise<GiftDeskReply> {
  return createGiftCardCore(accessToken, input);
}

/** What can be given, with its switches, and what the home page features. Administrators only. */
export async function giftChoice(
  accessToken: string | null,
): Promise<GiftChoiceReply> {
  return readGiftChoiceCore(accessToken);
}

/**
 * Chooses what the home page's band features and tells the site at once
 * (`updateTag`). Administrators only. Whether a session type can be given is
 * saved with the session type itself (`saveSessionType`).
 */
export async function saveHomeGifts(
  accessToken: string | null,
  input: unknown,
): Promise<GiftChoiceSaveReply> {
  const { reply, written } = await saveHomeGiftsCore(accessToken, input);
  if (written) {
    try {
      updateTag(GIFT_CHOICE_CACHE_TAG);
    } catch {
      // The save stands; the page catches up when its five minutes pass.
    }
  }
  return reply;
}
