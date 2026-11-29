/**
 * The words the welcome windows are known by. No imports on purpose: a
 * `"use server"` module may not export a constant, and the doors (the windows'
 * own actions, the coupon actions that drop their cache), the public route that
 * reads them and the tests all need the same words, written once.
 */

/**
 * The name the single window of before (one value in `app_settings`, key
 * `promo_modal`) has once it is a row of `promo_windows`: the migration
 * (`20261129_promo_windows.sql`) copies it under this literal, and
 * `promo-windows-migration.test.ts` pins the two together, so the dashboard and
 * the apply guide call the copied window by the same name. Nothing else in the
 * code reads the old key any more.
 */
export const PROMO_FIRST_WINDOW_NAME = "Bienvenida · apertura";

/**
 * The cache tag of the public read. The route that serves the window to the
 * site caches under it, and every write that can change what it may say drops
 * it with `updateTag`: creating, editing, switching or deleting a window, and
 * creating, editing or switching a coupon (a coupon that stops working must
 * stop being announced).
 */
export const PROMO_MODAL_TAG = "promo-modal";
