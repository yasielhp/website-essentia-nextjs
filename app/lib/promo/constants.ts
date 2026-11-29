/**
 * The two names the promotional window is known by. No imports on purpose: a
 * `"use server"` module may not export a constant, and the doors (the window's
 * own action, the coupon actions that drop its cache), the public route that
 * reads it and the tests all need the same words, written once.
 */

/**
 * The row of `app_settings` that holds the window. NO MIGRATION creates it:
 * the table exists (next to the row `payments`) and the page's first save
 * writes this row (an INSERT; the upsert is only the no-version path tests
 * use). Until then there is no row, and a missing row reads as the default: a
 * window that is switched off. On the live database the row exists since
 * 2026-11-29.
 */
export const PROMO_SETTING_KEY = "promo_modal";

/**
 * The cache tag of the public read. The route that serves the window to the
 * site caches under it, and every write that can change what it may say drops
 * it with `updateTag`: saving the window, and creating, editing or switching a
 * coupon (a coupon that stops working must stop being announced).
 */
export const PROMO_MODAL_TAG = "promo-modal";
