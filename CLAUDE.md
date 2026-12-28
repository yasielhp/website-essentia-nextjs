# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
bun run dev          # dev server
bun run build        # production build (also validates TypeScript)
bun run lint         # ESLint
bun run format       # Prettier (write)
bun run format:check # Prettier (check only)
bun run test         # bun test — pure modules, plus callers run for real with the database and the mailer replaced
```

Automated tests cover pure modules (`app/lib/{campaigns,whatsapp,messages,bookings,coupons,promo,services,blog}/`, which takes in `app/lib/whatsapp/inbox/` and `app/lib/whatsapp/agent/`; `app/emails/defaults/`, `app/emails/templates/campaign.test.ts`) and the sending paths (`app/lib/bookings/notify.test.ts`, `app/lib/messages/callers.test.ts`, `app/api/cron/booking-reminders/route.test.ts`, `app/lib/bookings/payment-incomplete.test.ts`, `app/lib/whatsapp/callers.test.ts`; the inbox's webhook, routes, actions and cron `app/api/webhooks/whatsapp/route.test.ts`, `app/api/dashboard/whatsapp/routes.test.ts`, `app/actions/whatsapp-inbox.test.ts`, `app/api/cron/whatsapp-inbox/route.test.ts`, with a fake database, a fake storage and a fake `fetch`; the agent's turn and suggestion routes `app/api/dashboard/whatsapp-agent/{turn,suggest}/route.test.ts`, with a fake model; the coupon checkout `app/api/checkout/booking-session/route.test.ts` and the window's route `app/api/promo-modal/route.test.ts`), which run the real function with its database, mailer and history replaced through `mock.module` and put the real modules back in `afterAll` (`mock.module` is process-wide). Everything else is validated with `bun run build`, which does NOT validate what hangs off `app/actions/` (a `"use server"` module may only export async functions; never re-export types from one). Those tests that must not hang the suite spawn a child process with a timeout (`app/lib/messages/safe-doc.child.ts`). `app/lib/coupons/reserve-coupon.test.ts` applies the coupons migration, exactly as the CLI sends it, to a Postgres in memory (PGlite) and calls both functions as the checkout does; two transactions racing for the last use cannot be shown there (see "Coupons"). `app/lib/promo/promo-windows-migration.test.ts` does the same with the welcome windows' migration (the exclusion constraint held against the save's own overlap rule), and `app/lib/whatsapp/inbox/inbox-migration.test.ts` and `app/lib/whatsapp/agent/agent-migration.test.ts` with the inbox's and the agent's, and `app/lib/blog/blog-migration.test.ts` with the blog's two (over stand-ins of the live blog tables), `app/lib/blog/slug-redirects-migration.test.ts` with the redirects' one. No test calls Meta, Anthropic or Resend. The privacy and cookie pages' text is pinned by `app/(site)/[locale]/(page)/(legal)/payment-policy.test.tsx`, which reads the retention, the life of a file's address, the wait before the alert email and the opening hours from the code.

**Always run `bun run format && bun run lint` before committing.** Both must pass clean (zero errors, zero warnings).

---

## Stack

- **Next.js 16** App Router · **React 19** · **TypeScript 5** · **Tailwind CSS v4**
- **next-intl 4** for i18n (EN/ES) with `localePrefix: "as-needed"` — English at `/`, Spanish at `/es/*`
- **@supabase/supabase-js** as the database, auth and storage client, against our own self-hosted Supabase (LIVE since the cutover of 2026-12-06 (`main` = `feat/supabase`; Insforge, **@insforge/sdk**, is frozen and unused: see "Supabase migration (feat/supabase)"))
- **Resend** for transactional email
- **Redsys** as the sole payment gateway (Santander TPV)
- **GSAP** for all animations — scroll-driven reveals, letter-split hover effects

---

## Repository Structure

```
app/
  layout.tsx                  # Root layout: fonts, schema.org, AuthProvider, ConsentManager
  (site)/[locale]/
    (page)/                   # All public-facing pages (home, wellness, medicine, community…)
    opengraph-image.tsx        # Locale-aware OG image (EN/ES copy)
  (dashboard)/dashboard/      # Staff-only dashboard: bookings, contacts, members, staff…
    blog/                      # Posts (list, new, [id]) and categories (admin and staff; reads in the browser, every write a Server Action of app/actions/blog.ts), authors/ (the bylines, admin only, decided on the server). See "Blog (phase 1)"
    campaigns/                 # Campaigns, email and WhatsApp (admin only)
    coupons/                   # Coupons (admin only; admin-only sidebar entry, staff and partners see only Overview and Bookings): list, /new, /[id] (form + uses). The welcome windows are NOT here: they are configured under Settings (`settings/welcome-window/`). See "Coupons"
    gifts/                     # Gift cards (admin and staff; sidebar entry for administrators only): the list, «Canjear» and «Reenviar». See "Gifts (Regala Essentia)"
    whatsapp/                  # The WhatsApp inbox (admin only, decided on the server; `?c=<id>` opens a conversation; sidebar entry with the unread counter). See "WhatsApp inbox"
    settings/                  # Settings (admin only): cards for sessions (with «Servicios», the two switches of each bookable service, over them: see "Services on and off"), vouchers, subscriptions, payments, the welcome windows (#settings-welcome-window, see welcome-window-card.tsx: a table of the windows and «Crear nueva»; no preview there since 2026-12-07, it is on each window's page), automatic messages (#settings-messages) and WhatsApp templates (#settings-whatsapp-templates), see messages-cards.tsx, and last the blog's automation switch and caps (#settings-blog-automation, blog-automation-card.tsx, see "Blog (phase 1)"); the last three, and the table of windows, load only when near the screen
      whatsapp-agent/          # The WhatsApp agent's playground: the editable prompt, the test chat and the corrections (a card in Settings, not in the sidebar; admin only). See "WhatsApp agent (playground)"
      messages/                # The code of those two cards and the page of each message: /dashboard/settings/messages/{email|whatsapp}/<key>/<locale> (email/, whatsapp/). Messages is NOT in the sidebar. The old /dashboard/messages addresses redirect (308, app/lib/redirects.ts). A new WhatsApp template is written on its own page, /dashboard/settings/whatsapp-templates/new (`?from=<id>` rewrites a rejected one; `newWhatsAppTemplateHref`), not in a window over the card
      welcome-window/          # The welcome windows' pages, /dashboard/settings/welcome-window/new and /dashboard/settings/welcome-window/<id> (reached from the card's table; admin only, decided on the server like the Settings page; the bare /dashboard/settings/welcome-window redirects to the card; its components are `promo-*` in `_components/`)
  (account)/account/          # Authenticated user account pages
  actions/                    # Server Actions (booking-notifications, payments, newsletter, campaigns, message-templates, whatsapp-templates, coupons, coupon-preview, booking-coupon, booking-coupon-view, booking-release, booking-resume, promo-modal, whatsapp-inbox, whatsapp-welcome, whatsapp-agent, blog…)
  api/
    [transport]/route.ts       # MCP server for AI agent tool calling (list_services, get_availability, create_booking)
    google/calendar/           # Google OAuth callback + FreeBusy endpoint
    checkout/                  # Redsys payment session creation (booking-session also prices and reserves the booking's coupon)
    checkout/gift-session/     # POST: a gift card's Redsys order (404 `gifts_not_on_sale` while `GIFTS_ON_SALE` is off). See "Gifts (Regala Essentia)"
    newsletter/one-click/      # POST ?token=: the one-click unsubscribe (RFC 8058) the `List-Unsubscribe` header of every newsletter e-mail points at; GET only redirects to the unsubscribe page
    promo-modal/               # GET ?locale=es|en: the welcome window open now (a button window, or one that asks for an address and never carries its code), for the public site, chosen among the windows that are on (snapshot cached 60 s, key ["promo-modal", "windows", "v2"], tag promo-modal)
    health/                    # GET: 200 { ok: true } when the service key AND the public key can both read the database, else 503 { ok: false, failed: ["service" | "anon"] } naming only the key that failed (for Coolify, an uptime monitor and the cutover; 30 calls a minute per caller; logic in app/lib/health.ts)
    webhooks/redsys/           # Redsys payment webhook → triggers confirmation email
    webhooks/whatsapp/         # Meta: message states, template reviews, inbound STOP/BAJA, and every inbound message (stored for the inbox; files copied after the 200)
    webhooks/resend/           # Resend delivery events → booking_events and record_campaign_event
    cron/campaigns/            # Every 15 min: sends scheduled campaigns (email and WhatsApp), resumes interrupted ones, runs automations
    cron/gift-delivery/        # Hourly (minute 5): sends the cards whose day has come (never one past its last day: logged by id for the team) and the senders' receipts
    cron/booking-reminders/    # Hourly: the EMAIL reminder for sessions 40–56 h away (its WhatsApp version is an appointment campaign)
    cron/whatsapp-templates/   # Hourly: brings the account's WhatsApp templates from Meta into the local copy
    cron/whatsapp-inbox/       # Every 5 min: the 15-minute «unanswered» email to the office (never message text), retries pending files, deletes conversations 12 months after their last message
    dashboard/whatsapp/        # The inbox's read routes (summary, conversations, messages, templates, media, by-contact): admin only, bearer header, no-store
    dashboard/whatsapp-agent/  # The agent playground's two routes that call the model: turn and suggest (POST, admin only, maxDuration 60)
  components/
    ui/                        # Primitives: Button, Input, Accordion, Logo, AnimatedText…
    sections/                  # Page-section components grouped by page (home/, wellness/, booking/…)
    dashboard/maily-editor.tsx # Maily editor for transactional messages (slash menu without raw HTML)
    sections/{gifts,method}/   # The gifts page (/gifts, /regalos) and the Método Essentia's own treatment page; home/method-block.tsx and gifts/gift-home-section.tsx are the home's two blocks. components/gifts/ holds the gift button of the treatment pages
    promo-modal/               # The promotional window of the public site (loaded apart, when the browser is idle; mounted by the site layout)
    header.tsx / footer.tsx
  emails/
    send.ts                    # sendEmail() — Resend wrapper, auto-BCCs admin
    templates/                 # HTML email templates: _base.ts helpers + per-event files (the "legacy" emails; staff-inbox-unanswered.ts is the inbox's fixed internal one)
    defaults/                  # Default text of each editable message (editor and reset only), one file per key
  lib/
    insforge.ts                # Browser client (anon key, access token read from the session cookie; browser-safe). Its three siblings: insforge-server.ts (per request, the caller's token), insforge-public.ts (anonymous, public data), insforge-admin.ts (`getAdminClient()`, service role, server only); the server's calls to Supabase Auth are `createAuthClient()` of auth-client.ts (public key as the client's, SERVICE key as its `apikey`: see "Supabase migration"). The four names and their exported shapes are kept on feat/supabase; inside they use supabase-js
    session-cookies.ts         # Names of the session cookies (essentia_access_token, essentia_refresh_token, the LEGACY_* insforge_* ones) and the pure helpers that read the access token
    gifts/                     # Gift cards: switch.ts, rules.ts, code.ts, orders.ts, schema.ts, urls.ts, catalog.ts (the contract), delivery.ts, admin.ts, team-call.ts. See "Gifts (Regala Essentia)"
    campaigns/                 # audience.ts (who gets it), dispatch.ts (send + resume), dispatch-whatsapp.ts (WhatsApp send), body-html.ts (text → safe HTML)
    whatsapp/                  # client.ts (Meta Cloud API), consent.ts, suppression.ts, optout.ts, notify-client.ts (to the client: confirmation and first payment), notify.ts (to staff), inbox/ (the inbox: pure rules, the webhook's store and media, the admin door and its reads, sends and cron jobs), agent/ (the agent: fixed limits and prompt assembly, the model client (the only file that imports the SDK), the tool loop in rehearsal mode, the versioned prompt, the playground, ratings and corrections)
    messages/                  # catalog.ts (editable messages), render.ts + compose.ts (legacy/custom/skip), fixed-blocks.ts, safe-doc.ts, schema.ts (saving)
    blog/                      # the ONE writer of the blog (posts.ts, categories.ts, authors.ts, audit.ts, automation.ts) through door.ts (asBlogCall: role, deadline, log line, signed writes); schema.ts + automation-rules.ts are pure; moved.ts is the public page's read of blog_slug_redirects. See "Blog (phase 1)"
    coupons/                   # rules.ts (pure: code, dates, scope, cents, bestCharge), eligibility.ts + facts.ts + validate.ts (the judge), preview.ts (previewCoupon), booking-coupon.ts (setBookingCoupon), booking-judge.ts, checkout-coupon.ts (the checkout's side), save.ts + read.ts + admin-call.ts (dashboard), step-*.ts (the payment step's state)
    promo/                     # The welcome windows (rows of promo_windows): schema.ts + windows.ts (row ↔ schema, the overlap rule), save.ts + read.ts (dashboard; read.ts also the public read), names-coupon.ts (code_in_window), card-status.ts (the card's table), public.ts + public-load.ts + response.ts + version.ts (the public route)
    google-calendar.ts         # Google Calendar OAuth + CRUD + token auto-refresh
    payments/                  # RedsysProvider (sole payment provider)
    og-logo.ts                 # Edge-safe SVG data URL helper for OG images
    sitemap-data.ts            # Shared sitemap utilities + fetchBlogPosts (unstable_cache, 1h TTL)
  data/                        # Static data: bookableServices, manualTherapyTreatments, testimonials…
  constants/
    booking.ts                 # TIME_SLOTS (08:00–19:00, 30-min intervals)
  lib/schemas.ts               # Shared Zod schemas (booking, sign-in…)
messages/
  en/ es/                      # Translation JSON files, one per page namespace
i18n/
  request.ts                   # next-intl config — loads all namespaces per request
  routing.ts                   # Locale routing config
insforge/migrations/           # SQL migration files (the folder keeps its name on feat/supabase)
scripts/whatsapp-inbox/        # create-bucket.ts: makes the private bucket `whatsapp-media` (dry run by default; never run by a test)
scripts/supabase-migration/    # (feat/supabase) the migration's scripts (prepare-target.sql, export-users.ts, import-users.ts, restore.ts, import-storage.ts, storage-policies.sql, rewrite-urls.sql, parity.ts and their libraries and tests): see "Supabase migration (feat/supabase)"
app/llms.txt/ app/llms-full.txt/ # route handlers: AI agent discoverability (ChatGPT, Claude, Gemini, Perplexity), built by app/lib/llms.ts
```

---

## Key Architectural Patterns

Detalle completo en `docs/architecture-patterns.md`. No lo leas entero: busca con grep la subsección relevante solo cuando la tarea toque arquitectura.

## Environment Variables

See `env.example` for the full list. Critical ones:

- `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` — DB, auth and storage client (browser-safe), on `feat/supabase`. The API URL lives in the environment only, never in code
- `SUPABASE_SERVICE_ROLE_KEY` — admin access (server only), on `feat/supabase`
- `BOOKING_CLAIM_SECRET` + `OAUTH_STATE_SECRET` — two random secrets (32 bytes or more, DIFFERENT values) that sign the booking-claim cookie and the Google Calendar OAuth `state`. Set them in production BEFORE the cutover; each purpose reads its own first, then the other's, then the service key, and with none it throws an error that names them (`signingSecret`, `app/lib/env.ts`)
- `NEXT_PUBLIC_INSFORGE_URL` + `NEXT_PUBLIC_INSFORGE_ANON_KEY` + `INSFORGE_SERVICE_KEY` — the same three for the deployment that has NOT been cut over yet (the live `main`); the code of `feat/supabase` does not read them (`supabase-guard.test.ts` fails if it does). They stay in Vercel until the plan's phase 5, because a rollback redeploys `main`
- `MAINTENANCE_MODE` — `1` or `true` turns on the maintenance answer of `proxy.ts`: 503 for pages, Server Actions, APIs and `/api/cron/*`; ONLY `/api/webhooks/*` stays open
- `RESEND_API_KEY` + `RESEND_FROM_EMAIL` — email sending
- `REDSYS_MERCHANT_CODE` + `REDSYS_SECRET_KEY` + `REDSYS_ENVIRONMENT` — payments
- `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` — Calendar OAuth
- `NEXT_PUBLIC_APP_URL` — used for absolute URLs in webhooks, emails, OG images
- `WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` — send WhatsApp messages; without them everything runs dry (nothing is sent, nothing breaks)
- `WHATSAPP_BUSINESS_ACCOUNT_ID` — list and create templates (`/{WABA_ID}/message_templates`)
- `WHATSAPP_APP_SECRET` + `WHATSAPP_VERIFY_TOKEN` — sign and verify Meta's callbacks at `/api/webhooks/whatsapp`; without the secret the route rejects everything
- `ANTHROPIC_API_KEY` — OPTIONAL since 2026-12-07: the WhatsApp agent's key is stored from its own screen by an administrator (sealed in `whatsapp_agent_api_keys`, see "The model's key"); this variable is only the fallback when none is stored. With neither, the screen works for writing and saving the prompt and says in words that it cannot test; nothing throws. Optional: `AGENT_PLAYGROUND_DAILY_CAP_CENTS` (US cents, default 500: the day's cap of playground spending, everybody's) and `WHATSAPP_AGENT_MODEL` (a model the price table `app/lib/whatsapp/agent/cost.ts` knows; default `claude-opus-5-5`)
- `WHATSAPP_TEMPLATE_NAME` (default `essentia_booking_update`) — the staff notice's template. Each person of the team gets it in her account's language (`profiles.preferred_language`), English only while the local copy says the English version is APPROVED, Spanish otherwise (`staffNoticeLanguage` in `app/lib/whatsapp/messages.ts`); the admin's copy is the professional's message in the admin's own language
