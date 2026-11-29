# Several welcome windows, in a table — design notes

Owner's decisions of 2026-11-29. Not built yet: the launch of 2026-11-30 goes
out with the single window (`app_settings.promo_modal`, BIENVENIDA10). This is
the delivery after it, on its own branch once `feat/coupons` is merged.

## What the owner asked

- Create MORE THAN ONE welcome window, each switched on or off, each with its
  own dates, so one can be ready for December and another for January.
- In Settings the card «Ventana de bienvenida» becomes a TABLE of windows. Its
  button «Configurar» becomes «Crear nueva».
- (Already shipped in 8b8aa243: the card shows a preview of the window instead
  of the lines of languages and coupon. With the table, the preview moves to
  each window's own page and, for the one showing now, can stay on the card.)

## Decisions

1. **When**: after the launch of Monday 2026-11-30. Nothing of this goes into
   `feat/coupons`.
2. **Overlap**: two windows that are ON cannot share a moment. Saving or
   switching one on when its dates meet another that is on is REFUSED, naming
   the other. So at any instant at most one window can show, and the admin
   always knows which. A window with no dates covers all time, so while it is
   on no other can be.
3. **Where**: a table inside Settings (no sidebar entry): name, state (the
   pills of today: on, on but not showing, off), dates, coupon, its switch;
   «Crear nueva» on top; each row opens its page
   (`/dashboard/settings/welcome-window/[id]`, and `/new`) with the form and
   the preview it has today.
4. **Storage**: a NEW TABLE, `promo_windows`, one row per window, with a
   migration the owner approves before it is applied (and applied before the
   deploy that uses it).

## Sketch (to be settled in the implementation plan)

- `promo_windows`: `id uuid`, `name text` (internal), `enabled bool`,
  `starts_at`, `ends_at` (nullable, inclusive, the Canary day as today),
  `coupon` (by code as today, or by `coupon_id` with ON DELETE RESTRICT),
  `content jsonb` (es/en: eyebrow, title, body, button, url), `delay_seconds`,
  `created_by`, `created_at`, `updated_at` (compare-and-set as today).
  RLS on, no policies, INSERT/UPDATE/DELETE revoked from `anon` and
  `authenticated` (it is internal, as `coupons`).
- The overlap rule in the DATABASE too, not only in the save: an exclusion
  constraint over `tstzrange(coalesce(starts_at, '-infinity'),
coalesce(ends_at, 'infinity'), '[]')` WITH `&&` WHERE `enabled`
  (`btree_gist` is already installed for `bookings_no_overlap`). The save
  maps its refusal (23P01) to «choca con la ventana X».
- The public route (`/api/promo-modal`) reads the one window on and inside its
  dates; everything else of it (cache, tag, `{ show: false }` on failure, the
  coupon checks, `href`, the pages it never shows on) stays as it is. The
  `version` hash takes the window's id too, so a NEW window shows again to
  someone who closed the previous one.
- The current `app_settings.promo_modal` value is copied into the first row by
  the migration; the key is then left unread (and deleted later).
- What names a window's coupon locks the coupon's code (`code_in_window`)
  for ANY window, not just the one setting.
- MCP: `list_welcome_windows` and `get_welcome_window` by id (with which one
  shows now), read-only, admin only, as the coupon tools.
- Guards to extend: `coupons-writes.test.ts` (who writes the new table),
  `session-types.test.ts` if a function is added, the migration test with
  PGlite for the exclusion constraint.
