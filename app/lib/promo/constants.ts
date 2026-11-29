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
 * The name the window of `app_settings` has once it is a row of
 * `promo_windows`: the migration (`20261129_promo_windows.sql`) copies it under
 * this name, and the readers of the old key give the value (which was saved
 * before windows had names) this same one, so it is called the same wherever
 * it is read. A test pins the migration's literal to this one.
 */
export const PROMO_FIRST_WINDOW_NAME = "Bienvenida · apertura";

/**
 * The cache tag of the public read. The route that serves the window to the
 * site caches under it, and every write that can change what it may say drops
 * it with `updateTag`: saving the window, and creating, editing or switching a
 * coupon (a coupon that stops working must stop being announced).
 */
export const PROMO_MODAL_TAG = "promo-modal";
