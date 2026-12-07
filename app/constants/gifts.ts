/**
 * THE switch for selling gift cards. Off: nobody can BUY one. The checkout
 * (`/api/checkout/gift-session`) answers 404 `{ error: "gifts_not_on_sale" }`
 * before it reads the body or the database, so not even a direct call starts a
 * payment.
 *
 * It is about BUYING only. The Redsys webhook, the delivery cron and the
 * dashboard never look at it: a gift paid before the switch went off must still
 * be recorded, delivered and redeemed. What may be SEEN while it is off (the
 * page, the menu entry, the home section) is `giftsShown()` in
 * `app/lib/gifts/switch.ts`.
 *
 * Same spirit as `MEMBERSHIPS_ON_SALE`. Turning it on is the owner's decision,
 * after the gift cards' migration (`insforge/migrations/`, the one dated
 * 2026-12-07) is applied.
 */
export const GIFTS_ON_SALE: boolean = false;
