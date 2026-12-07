import { z } from "zod";
import { canaryToday } from "@/lib/gifts/rules";

/**
 * TEMPORARY STUB of the gift contract (track T4a owns the real file).
 *
 * The purchase, as the checkout takes it: strict, so any other key refuses the
 * whole call. NOT a "use server" module.
 */

export const GIFT_NAME_MAX = 80;
export const GIFT_MESSAGE_MAX = 500;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** No `<`, `>` or control character: plain text only. */
const PLAIN = /^[^<>\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/;

/** The earliest and latest day a card can be scheduled for. */
export function deliverOnBounds(now: Date): { min: string; max: string } {
  const min = canaryToday(now);
  const [y, m, d] = min.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y + 1, m, 0)).getUTCDate();
  const max = new Date(Date.UTC(y + 1, m - 1, Math.min(d, last)))
    .toISOString()
    .slice(0, 10);
  return { min, max };
}

const name = z.string().trim().min(1).max(GIFT_NAME_MAX).regex(PLAIN);

export const giftPurchaseSchema = z
  .object({
    tierId: z.string().uuid(),
    senderName: name,
    senderEmail: z.string().trim().email().max(160),
    recipientName: name,
    recipientEmail: z.string().trim().email().max(160),
    message: z.string().trim().max(GIFT_MESSAGE_MAX).regex(PLAIN).optional(),
    deliverOn: z
      .string()
      .regex(DAY)
      .refine((day) => {
        const { min, max } = deliverOnBounds(new Date());
        return day >= min && day <= max;
      })
      .nullable(),
    locale: z.enum(["es", "en"]),
  })
  .strict();

export type GiftPurchase = z.infer<typeof giftPurchaseSchema>;
