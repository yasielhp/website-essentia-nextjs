# Several welcome windows — implementation plan

Decisions: `docs/plans/2026-11-29-promo-windows-list-design.md`. Branch
`feat/promo-windows`, from `feat/coupons` (eae896aa). Ships AFTER the launch
of 2026-11-30 and after `feat/coupons` is merged and deployed.

Today the window is ONE JSON value in `app_settings` (`promo_modal`), typed as
`PromoModal` (`app/lib/promo/schema.ts`). After this, it is a table of rows,
each a `PromoModal` plus a `name`, an `id` and a version (`updated_at`).

## Contracts (every task holds to these names)

### Table — `insforge/migrations/20261129_promo_windows.sql` (NOT applied)

```sql
CREATE TABLE public.promo_windows (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  enabled       boolean NOT NULL DEFAULT false,
  coupon_code   text CHECK (coupon_code IS NULL OR coupon_code ~ '^[A-Z0-9_-]{3,32}$'),
  delay_seconds integer NOT NULL CHECK (delay_seconds BETWEEN 0 AND 60),
  starts_at     timestamptz,
  ends_at       timestamptz,
  content       jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_windows_dates CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist (
    tstzrange(COALESCE(starts_at, '-infinity'::timestamptz),
              COALESCE(ends_at,   'infinity'::timestamptz), '[]') WITH &&
  ) WHERE (enabled)
);
ALTER TABLE public.promo_windows ENABLE ROW LEVEL SECURITY;   -- no policies
REVOKE INSERT, UPDATE, DELETE ON public.promo_windows FROM anon, authenticated;
```

The same migration copies the current `app_settings.promo_modal` value into
the first row (name `Bienvenida · apertura`, its `updated_by`/`updated_at` as
both created and updated), only when that value is an object with an object
`content`. The `app_settings` row is LEFT in place (code rolled back to before
this branch reads it again). Rollback block at the end: `DROP TABLE
public.promo_windows;` (code gone first). Header: how to apply with the CLI
(strip comments, `BEGIN`/`COMMIT`), the `pg_locks` pre-check, the verification
queries (RLS on, no policy, no browser-role write, the constraint exists, the
row copied), and "apply right before the deploy that uses it; do not edit the
window in between (an edit to `app_settings` after the copy is lost)".

### Pure — `app/lib/promo/schema.ts`, new `app/lib/promo/windows.ts`

- `promoModalSchema` gains `name`: plain text (the same `plainText` rule),
  at most `PROMO_LIMITS.name = 80` code points, and not blank after trim
  (issue message `nameRequired`). `PromoField` gains `"name"`.
  `defaultPromoModal()` has `name: ""` (its test now says the default with a
  name filled in passes the schema).
- `windows.ts` (pure, browser-safe):
  - `type PromoWindowRow` = the table's columns as PostgREST answers them.
  - `windowFromRow(row): PromoModal | null` — columns into the schema's shape
    and through `promoModalSchema` (null = unreadable row).
  - `windowToRow(window: PromoModal)` — the columns a save writes (not id,
    created__, updated__).
  - `rangesOverlap(a, b)` over `{ startsAt: string | null; endsAt: string | null }`:
    inclusive ends, null is unbounded (the SQL constraint's rule, pinned by the
    PGlite test against the database).
  - `type PromoWindowSummary = { id; name; updatedAt; window: PromoModal | null }`.

### Server — `app/lib/promo/read.ts`, `save.ts`, `names-coupon.ts`

Same door as today (`asAdmin`, 8 s, `AdminFailure` keys, never the DB's text,
`call.wrote` for "may have landed"). New functions; the old app_settings ones
stay until the cleanup task.

- `readPromoWindowsStrict(db?)` → `{ ok: true; windows: { id; setting: PromoModal }[] } | { ok: false }`:
  ENABLED rows only, ordered by `starts_at` nulls first then `id`; an
  unreadable row is skipped and logged. For the public snapshot.
- `listPromoWindowsOver(call)` / `listPromoWindowsForAdmin(token)` →
  `{ ok: true; windows: PromoWindowSummary[] } | { ok: false; error }`,
  every row, newest `created_at` first. An unreadable row is listed with its
  `name` column and `window: null`.
- `getPromoWindowOver(call, id)` / `getPromoWindowForAdmin(token, id)` →
  `{ ok: true; id; setting: PromoModal; updatedAt; unreadable } | { ok: false; error: AdminFailure | "not_found" }`
  (a non-uuid id is `not_found` without a query).
- `createPromoWindowCore(token, raw, opts)` — raw is the form (the schema,
  strict). `updatePromoWindowCore(token, raw, opts)` — raw is
  `{ id, expectedUpdatedAt: string, ...form }`, ONE conditional update on
  `id` + `updated_at` (0 rows: `stale`, or `not_found` when the id is gone).
  `setPromoWindowEnabledCore(token, raw)` — `{ id, enabled }` strict, writes
  `enabled`, `updated_at`, `updated_by` only. `deletePromoWindowCore(token, raw)`
  — `{ id }` strict.
- Replies: `{ ok: true; id; updatedAt; couponWarning: PromoCouponWarning | null }`
  (delete: `{ ok: true }`), or `{ ok: false; error: PromoSaveError; field?: PromoField; overlapsWith?: { id; name } }`.
  `PromoSaveError` = `AdminFailure | "invalid" | "unknown_coupon" | "stale" | "not_found" | "overlaps"`.
  Outcome `{ reply, written }` as today.
- The coupon named must exist (`unknown_coupon`, field `couponCode`); one that
  would not work is only `couponWarning` (today's rule, `usesLeftOf`).
- OVERLAP: before writing a window that will be ON (create/update with
  `enabled`, or `setPromoWindowEnabled` to true), read the other enabled rows
  and refuse with `overlaps` + `overlapsWith` (first by `starts_at`), field
  `startsAt`, when `rangesOverlap`. The database's exclusion constraint is the
  barrier: its refusal (`23P01`, or the constraint name in the text) is
  `overlaps` too (no `overlapsWith`).
- `windowNamesCoupon(call, code)` → any row of `promo_windows` with that
  `coupon_code` (`select id … limit 1`); keeps today's failure answer.

### Actions — `app/actions/promo-modal.ts` (async exports only)

`listPromoWindows(token)`, `getPromoWindow(token, id)`,
`createPromoWindow(token, input)`, `updatePromoWindow(token, input)`,
`setPromoWindowEnabled(token, input)`, `deletePromoWindow(token, input)`. Every
write that may have landed drops the tag (`dropPromoModalCache`). The old
`getPromoModal` / `savePromoModal` are removed by the cleanup task.

### Public — `public-load.ts`, `public.ts`, `version.ts`

- `PromoSnapshot` becomes `{ windows: { id; setting; coupon: PromoCouponReading }[] }`:
  the enabled windows with a complete language whose end has not passed at
  load time; the coupon read for each that names one (`unread` otherwise).
- `decidePublicPromo(snapshot, locale, now)`: the windows open NOW
  (`promoShowsIn`), the latest `startsAt` first (there should be at most one),
  then exactly today's rules for that window. The route's answer keeps its
  exact keys. `promoVersionOf` takes the window's `id` too, so a new window
  shows again to whoever closed the previous one.

### Dashboard

- Routes (`routes.ts`): `WELCOME_WINDOW_ANCHOR` unchanged;
  `newWelcomeWindowHref()` → `/dashboard/settings/welcome-window/new`;
  `welcomeWindowHref(id)` → `/dashboard/settings/welcome-window/<id>`; the bare
  `/dashboard/settings/welcome-window` redirects to `welcomeWindowCardHref()`.
- The Settings card becomes a TABLE (the coupons table's look): Nombre,
  Estado, Fechas (Canary days), Cupón, and a switch per row; «Crear nueva» in
  the card's header where «Configurar» was; a row opens its page; empty state.
  Estado per row: `Sale ahora` (green), `Programada` (on, not started yet),
  `Terminada` (on, ended), `Encendida, pero no sale` (amber: no language, or
  its coupon would not work), `Apagada` (grey). Under the table, «Ahora en la
  web»: the preview (the card's current `WelcomeWindowStatusView` preview, with
  its language switch) of the window showing now, or «Ahora no sale ninguna
  ventana». The switch refusing for an overlap says, in place, with which
  window it clashes.
- Pages `welcome-window/new` and `welcome-window/[id]` (admin only, decided on
  the server like today's page): today's form plus a required «Nombre»
  (internal, never shown to visitors) at the top; Save creates (then replaces
  the address with the new id) or updates; `[id]` has «Eliminar» in its header
  with a `ConfirmDialog`; an overlap refusal marks the dates and names the
  other window. Breadcrumbs: Ajustes › Ventana de bienvenida › (Nueva | its
  name).

### MCP — `app/api/[transport]/tools/coupons.ts`, `app/lib/mcp/coupon-shape.ts`

`list_welcome_windows` (every window: id, name, enabled, dates, coupon, state,
`shows_now`) and `get_welcome_window` (`{ id? }`: that window, or without an
id the one showing now; the same per-language `shows_now` and `version` as
today). Read only, admin only, through the read functions over a handle.

## Tasks

1. **Data + server** (one agent, main tree): migration + PGlite test, schema
   `name`, `windows.ts`, read/save/names-coupon, the six actions, guard tests.
   Old app_settings functions stay so the tree compiles.
2. **Public** (worktree), 3. **Dashboard** (worktree), 4. **MCP** (worktree):
   in parallel, disjoint files, each switches its consumers to task 1's API.
3. **Cleanup + docs** (lead): remove the app_settings code and its tests, the
   guard lists, CLAUDE.md, the apply guide, a final review.
