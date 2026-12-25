/**
 * THE switch for selling gift cards. Off: nobody can BUY one. The checkout
 * (`/api/checkout/gift-session`) answers 404 `{ error: "gifts_not_on_sale" }`
 * before it reads the body or the database, so not even a direct call starts a
 * payment.
 *
 * It is about BUYING only. The Redsys webhook, the delivery cron and the
 * dashboard never look at it: a gift paid before the switch went off must still
 * be recorded, delivered and redeemed. What may be SEEN while it is off (the
 * page, the home section, the treatments' buttons) is `giftsShown()` in
 * `app/lib/gifts/switch.ts`. The menu's entry (`app/constants/menu.tsx`) asks
 * this constant, in the browser too.
 *
 * Same spirit as `MEMBERSHIPS_ON_SALE`. ON since 2026-12-25, by the owner's
 * decision (the gift cards' migration was applied on 2026-12-07). To stop
 * selling, set it to `false` and deploy: what was already sold is still
 * delivered and redeemed.
 */
export const GIFTS_ON_SALE: boolean = true;
