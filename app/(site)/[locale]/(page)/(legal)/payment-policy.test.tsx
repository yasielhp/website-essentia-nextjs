import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import bookingEn from "../../../../../messages/en/booking.json";
import bookingEs from "../../../../../messages/es/booking.json";
import enFaqs from "../../../../../messages/en/serviceFaqs.json";
import esFaqs from "../../../../../messages/es/serviceFaqs.json";
import { serviceFaqs } from "@/data/service-faqs";
import { PROMO_STATE_KEY } from "@/components/promo-modal/decide";
import { STORAGE_KEY as BONUS_BUYER_KEY } from "@/lib/bonuses/buyer-storage";
import { APPLIED_CODE_KEY, USED_CODE_KEY } from "@/lib/coupons/applied-code";
import { GIFT_VALID_MONTHS, GIFT_WITHDRAWAL_DAYS } from "@/lib/gifts/rules";
import { GIFT_DELIVERY_MAX_MONTHS } from "@/lib/gifts/schema";
import { thirdPartyScriptsAllowed } from "@/components/consent-manager/third-party-scripts";
import { PAY_LINK_TTL_MS } from "@/lib/bookings/payment-link";
import { buildLlmsFullTxt, buildLlmsTxt } from "@/lib/llms";
import { REFRESH_COOKIE_MAX_AGE_SECONDS } from "@/lib/auth-session";
import {
  ACCESS_TOKEN_COOKIE,
  LEGACY_SESSION_COOKIES,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/session-cookies";
import { STORAGE_KEY as BOOKING_KEY } from "@/storage/booking-storage";
import { CLAIM_COOKIE, CLAIM_MAX_AGE_S } from "@/lib/bookings/draft-claim";
import { OPENING_HOURS } from "@/constants/contact";
import { UNANSWERED_AFTER_MS } from "@/lib/whatsapp/inbox/alert";
import { SIGNED_URL_SECONDS } from "@/lib/whatsapp/inbox/bucket";
import { RETENTION_MONTHS } from "@/lib/whatsapp/inbox/retention";
import { WELCOME_AFTER_SILENCE_DAYS } from "@/lib/whatsapp/inbox/welcome-rules";
import { CookiesEN } from "./cookies/content-en";
import { CookiesES } from "./cookies/content-es";
import { PrivacyEN } from "./privacy/content-en";
import { PrivacyES } from "./privacy/content-es";
import { TermsEN } from "./terms/content-en";
import { TermsES } from "./terms/content-es";

/**
 * The payment policy, as the owner set it on 2026-11-24, said the same way
 * everywhere a client reads it: the whole price is paid online when booking;
 * a booking can be changed or cancelled up to 24 hours before the session, and
 * the money is refunded when it is cancelled at least 24 hours ahead; within
 * the last 24 hours, or a no-show, there is no refund. No deposit, and no
 * credit kept for a new appointment instead of the refund.
 */

/** The visible text of a page, one space between words. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

const termsEs = text(renderToStaticMarkup(<TermsES />));
const termsEn = text(renderToStaticMarkup(<TermsEN />));
const privacyEs = text(renderToStaticMarkup(<PrivacyES />));
const privacyEn = text(renderToStaticMarkup(<PrivacyEN />));
const cookiesEs = text(renderToStaticMarkup(<CookiesES />));
const cookiesEn = text(renderToStaticMarkup(<CookiesEN />));

const NO_DEPOSIT = /señal|dep[oó]sit|saldo a su favor|as a credit/i;

describe("the Terms", () => {
  test("ask for the whole price when booking online, and no deposit", () => {
    expect(termsEs).toContain(
      "requieren el pago del importe íntegro de la sesión en el momento de reservar",
    );
    expect(termsEn).toContain(
      "require payment of the full price of the session at the time of booking",
    );
    expect(termsEs).not.toMatch(NO_DEPOSIT);
    expect(termsEn).not.toMatch(NO_DEPOSIT);
  });

  test("refund a cancellation made at least 24 hours ahead, and nothing within them", () => {
    expect(termsEs).toContain(
      "sin cargo hasta 24 horas antes de la hora programada",
    );
    expect(termsEs).toContain(
      "Si la reserva se cancela con al menos 24 horas de antelación, se le reembolsará íntegramente el importe abonado por adelantado",
    );
    expect(termsEs).toContain(
      "Las cancelaciones en las 24 horas previas o la no presentación no darán derecho al reembolso",
    );
    expect(termsEn).toContain(
      "at no charge up to 24 hours before the scheduled time",
    );
    expect(termsEn).toContain(
      "If a booking is cancelled at least 24 hours in advance, any amount paid in advance will be refunded in full",
    );
    expect(termsEn).toContain(
      "Cancellations within 24 hours or no-shows are not entitled to a refund",
    );
  });

  test("keep the consumer-law reservation", () => {
    expect(termsEs).toContain(
      "sin perjuicio de los derechos que le reconozca la legislación de consumo",
    );
    expect(termsEn).toContain(
      "without prejudice to your rights under consumer law",
    );
  });
});

/**
 * The coupon clause (Terms 3.5, added 2026-11-28 with the discount coupons,
 * reworded 2026-11-29 after the review of it against the code): what a client
 * is told about a coupon is what the code does.
 *  - One per booking, and the lower of the coupon and the online discount
 *    (`bestCharge`), never both.
 *  - Not for buying a voucher nor for a session drawn from one: the public
 *    form always writes `payment_mode = 'full'`, the checkout opens only on a
 *    pending unpaid booking, and the voucher checkout has no coupon at all.
 *  - No cash value; limits the dashboard can set (treatment, validity period,
 *    number of uses, who it is for); judged and shown on the payment step
 *    before paying.
 *  - The USE is released on ANY cancellation, refunded or not (`reserve_coupon`
 *    and the judge count a use only while its booking is not `cancelled`), and
 *    the two are said apart: the release is not tied to the refund. When a
 *    refund applies it returns what was PAID, which the webhook's own
 *    `payment/paid` entries carry (the discounted amount).
 * The phrases carry no quote or apostrophe, which the `text()` helpers decode
 * differently.
 */
describe("the Terms, on discount coupons", () => {
  test("sit in section 3, after the session vouchers and before the health section, and renumber nothing", () => {
    for (const [terms, vouchers, coupons, health, cancellation] of [
      [
        termsEs,
        "3.4 Bonos de sesiones",
        "3.5 Cupones de descuento",
        "4. Salud y seguridad",
        "3.2 Política de cancelación y no presentación",
      ],
      [
        termsEn,
        "3.4 Session Vouchers",
        "3.5 Discount Coupons",
        "4. Health and Safety",
        "3.2 Cancellation and No-Show Policy",
      ],
    ] as const) {
      expect(terms.indexOf(cancellation)).toBeGreaterThan(-1);
      expect(terms.indexOf(vouchers)).toBeGreaterThan(
        terms.indexOf(cancellation),
      );
      expect(terms.indexOf(coupons)).toBeGreaterThan(terms.indexOf(vouchers));
      expect(terms.indexOf(health)).toBeGreaterThan(terms.indexOf(coupons));
    }
  });

  test("say one coupon per booking, none on a voucher or on a session drawn from one, and the lower price when the online discount also applies", () => {
    expect(termsEs).toContain("Solo puede utilizarse un cupón por reserva.");
    expect(termsEs).toContain(
      "Los cupones no se aplican a la compra de bonos ni a las sesiones reservadas con cargo a un bono",
    );
    expect(termsEs).toContain("los descuentos no se suman");
    expect(termsEn).toContain("Only one coupon can be used per booking.");
    expect(termsEn).toContain(
      "Coupons do not apply to the purchase of session vouchers or to sessions booked against a voucher",
    );
    expect(termsEn).toContain("the lower of the two prices applies");
    // The ambiguous earlier wording ("with a voucher") is gone.
    expect(termsEs).not.toContain("ni con un bono de sesiones");
    expect(termsEn).not.toContain("or with a session voucher");
  });

  test("say it has no cash value and may be limited by treatment, validity period, number of uses and who it is for", () => {
    expect(termsEs).toContain("El cupón no tiene valor en efectivo");
    expect(termsEs).toContain(
      "a determinados tratamientos, a un periodo de validez, a un número de usos o a determinadas personas",
    );
    expect(termsEn).toContain("A coupon has no cash value");
    expect(termsEn).toContain(
      "to certain treatments, to a validity period, to a number of uses, or to certain people",
    );
    expect(termsEs).not.toContain("un periodo de fechas");
    expect(termsEn).not.toContain("a period of dates");
  });

  test("say it applies when it is shown on the payment step before paying, at the price shown there", () => {
    expect(termsEs).toContain(
      "El cupón se aplica únicamente si aparece en el paso de pago antes de pagar, y el precio que se muestra en ese paso es el que se le cobra",
    );
    expect(termsEn).toContain(
      "A coupon applies only if it is shown on the payment step before you pay, and the price shown there is the price you are charged",
    );
  });

  test("say a cancelled booking releases the use of the coupon, and that a refund, when one applies, returns what was paid: the two are not tied", () => {
    expect(termsEs).toContain(
      "Si se cancela una reserva pagada con cupón, el uso del cupón queda liberado; si además procede el reembolso conforme al apartado 3.2, se le devolverá el importe efectivamente abonado, es decir, el precio con descuento",
    );
    expect(termsEn).toContain(
      "If a booking paid with a coupon is cancelled, the use of the coupon is released; if a refund also applies under section 3.2, what is refunded is the amount actually paid, that is, the discounted price",
    );
    // The release was once worded as a consequence of the refund.
    expect(termsEs).not.toContain("y el uso del cupón quedará liberado");
    expect(termsEn).not.toContain("and the use of the coupon is released");
  });

  test("name no deposit and no credit, as the rest of the policy", () => {
    expect(termsEs).not.toMatch(NO_DEPOSIT);
    expect(termsEn).not.toMatch(NO_DEPOSIT);
  });
});

describe("the Privacy Policy", () => {
  test("names no deposit among the booking data", () => {
    expect(privacyEs).not.toMatch(NO_DEPOSIT);
    expect(privacyEn).not.toMatch(NO_DEPOSIT);
  });

  /**
   * What a coupon check reads of the person (`loadBuyerFacts`, `judgeCoupon`):
   * her booking address, her bookings (how many, which services, the last),
   * her contact's newsletter state and preferred language, and, for a coupon
   * aimed at a hand-made campaign list, whether her contact is on it. The
   * line must name all of it, and carries a "pending legal review" mark in
   * the page's source.
   */
  test("lists the coupon check among the purposes, with everything it reads: the booking email, the booking history, the newsletter preference, the preferred language and the list of selected clients", () => {
    expect(privacyEs).toContain(
      "Para comprobar, cuando aplica un cupón de descuento, que cumple sus condiciones",
    );
    expect(privacyEs).toContain(
      "a partir del correo de su reserva, de su historial de reservas, de su preferencia sobre el boletín, de su idioma preferido y de si figura en una lista de clientes seleccionada para esa oferta, y para registrar el cupón utilizado en su reserva",
    );
    expect(privacyEn).toContain(
      "To check, when you apply a discount coupon, that you meet its conditions",
    );
    expect(privacyEn).toContain(
      "using your booking email address, your booking history, your newsletter preference, your preferred language and whether you are on a list of clients selected for that offer, and to record the coupon used on your booking",
    );
  });
});

/**
 * The browser storage the site keeps, in the cookie table, in both languages:
 * not cookies, but "similar technologies" of the policy's own first paragraph,
 * functional and first party. The coupons and the promotional window keep
 * three entries with no expiry; the booking form and the voucher purchase form
 * keep two more, each removed at a moment the code decides. The names of the
 * ones that exist in the code are the code's own constants, so renaming a key
 * without the policy fails here; the third coupon entry (the code used on the
 * last payment, cleared on the confirmation page) is pinned by its text until
 * its constant exists.
 *
 * When each is cleared is read from the code, and the policy must say exactly
 * that:
 *  - `essentia_booking:v1`: `clearStorage()` when the booking is made
 *    (`effectsOfConfirm`: `clearVisit`), or found already confirmed; never
 *    otherwise.
 *  - `essentia_bonus_buyer:v1`: `clearBuyer()` on the purchase's confirmation
 *    page (`ClearBuyerDraft`); never otherwise. It holds name, email and phone
 *    only (`BuyerDraft`).
 */
describe("the Cookie Policy, on the browser storage of the site", () => {
  const COUPON_KEYS = [PROMO_STATE_KEY, APPLIED_CODE_KEY, USED_CODE_KEY];
  const KEYS = [...COUPON_KEYS, BOOKING_KEY, BONUS_BUYER_KEY];

  test("the keys are the code's own", () => {
    expect(PROMO_STATE_KEY).toBe("essentia_promo:v1");
    expect(APPLIED_CODE_KEY).toBe("essentia_coupon:v1");
    expect(BOOKING_KEY).toBe("essentia_booking:v1");
    expect(BONUS_BUYER_KEY).toBe("essentia_bonus_buyer:v1");
  });

  test("each key has one row in the table, in both languages", () => {
    for (const page of [cookiesEs, cookiesEn]) {
      for (const key of KEYS) {
        expect(page.split(key).length - 1).toBe(1);
      }
    }
  });

  test("the three of the coupons and the window are functional, first party (Essentia) and have no expiry", () => {
    const noExpiryEs =
      "Sin caducidad: se conserva hasta que borre los datos del navegador";
    const noExpiryEn = "No expiry: kept until you clear your browser data";
    expect(cookiesEs.split(noExpiryEs).length - 1).toBe(COUPON_KEYS.length);
    expect(cookiesEn.split(noExpiryEn).length - 1).toBe(COUPON_KEYS.length);
    // Each row reads: name, provider, purpose, duration, type.
    for (const key of COUPON_KEYS) {
      expect(cookiesEs).toMatch(
        new RegExp(`${key} Essentia .*? ${noExpiryEs} Funcional`),
      );
      expect(cookiesEn).toMatch(
        new RegExp(`${key} Essentia .*? ${noExpiryEn} Functional`),
      );
    }
  });

  test("the booking visit is functional, first party, and removed as soon as the booking is made, else kept until the browser data is cleared", () => {
    expect(cookiesEs).toMatch(
      new RegExp(
        `${BOOKING_KEY} Essentia .*? Se elimina en cuanto se hace la reserva; si no, se conserva hasta que borre los datos del navegador Funcional`,
      ),
    );
    expect(cookiesEn).toMatch(
      new RegExp(
        `${BOOKING_KEY} Essentia .*? Removed as soon as the booking is made; otherwise kept until you clear your browser data Functional`,
      ),
    );
    expect(cookiesEs).toContain(
      "Guarda la reserva que está haciendo (tratamiento, fecha y hora, profesional y los datos que ha escrito, como nombre, correo y teléfono) para que no se pierda si recarga la página",
    );
    expect(cookiesEn).toContain(
      "Saves the booking you are making (treatment, date and time, professional and the details you typed, such as name, email and phone) so that it is not lost if you reload the page",
    );
  });

  test("the voucher buyer is functional, first party, holds name, email and phone only, and is removed when the purchase is confirmed, else kept until the browser data is cleared", () => {
    expect(cookiesEs).toMatch(
      new RegExp(
        `${BONUS_BUYER_KEY} Essentia .*? Se elimina al confirmarse la compra del bono; si no, se conserva hasta que borre los datos del navegador Funcional`,
      ),
    );
    expect(cookiesEn).toMatch(
      new RegExp(
        `${BONUS_BUYER_KEY} Essentia .*? Removed when the voucher purchase is confirmed; otherwise kept until you clear your browser data Functional`,
      ),
    );
    expect(cookiesEs).toContain(
      "Recuerda el nombre, el correo y el teléfono que ha escrito al comprar un bono de sesiones",
    );
    expect(cookiesEs).toContain(
      "no se guarda nada del precio, de la aceptación de los términos ni del pago",
    );
    expect(cookiesEn).toContain(
      "Remembers the name, email and phone you typed when buying a session voucher",
    );
    expect(cookiesEn).toContain(
      "nothing about the price, the acceptance of the terms or the payment is kept",
    );
  });

  test("say what each coupon entry is for: the closed window, the applied code, the code of the last payment", () => {
    expect(cookiesEs).toContain(
      "Recuerda qué versiones de nuestra ventana promocional ha cerrado o utilizado",
    );
    expect(cookiesEs).toContain(
      "Guarda el código del cupón de descuento que ha aplicado, para llevarlo al paso de pago de su reserva",
    );
    expect(cookiesEs).toContain(
      "Recuerda el código del cupón usado en su último pago hasta la página de confirmación, donde se borra",
    );
    expect(cookiesEn).toContain(
      "Remembers which versions of our promotional window you have closed or used",
    );
    expect(cookiesEn).toContain(
      "Keeps the discount coupon code you applied, to carry it to the payment step of your booking",
    );
    expect(cookiesEn).toContain(
      "Remembers the coupon code used in your last payment until the confirmation page",
    );
  });

  /**
   * The sentence names them by the `:v1` every one of the five ends in, and not
   * by the `essentia_` they start with: the two session cookies of the table
   * (`essentia_access_token`, `essentia_refresh_token`) start with it too and
   * ARE cookies, so "starts with essentia_" would call them local storage.
   */
  test("say the five are not cookies but local storage, used only by the site, removed by clearing the browser data", () => {
    expect(cookiesEs).toContain(
      "Las cinco entradas cuyo nombre termina en :v1 no son cookies: se guardan en el almacenamiento local de su navegador, solo las utiliza nuestro propio sitio web y se eliminan al borrar los datos del navegador",
    );
    expect(cookiesEn).toContain(
      "The five entries whose name ends in :v1 are not cookies: they are kept in the local storage of your browser, are used only by our own website, and are removed when you clear your browser data",
    );
    for (const key of KEYS) expect(key.endsWith(":v1")).toBe(true);
    for (const page of [cookiesEs, cookiesEn]) {
      expect(page).not.toMatch(/(empieza por|starts with) essentia_/);
    }
  });
});

/**
 * The two session cookies, named as the code names them. They were
 * `insforge_access_token` and `insforge_refresh_token` until the move to our
 * own Supabase installation (`feat/supabase`, docs/plans/2026-12-02-insforge-
 * to-supabase-migration.md); the code keeps the old names only to delete them
 * when it sees them, so the policy must not list them. The access token is the
 * one the page can read (it travels to the server as a bearer token) and the
 * refresh token is `httpOnly`: the rows say so. The type is the one the single
 * row had before. The DURATIONS are the ones the code sets (the page used to say
 * "Session / until you sign out" for both, which was not true of either): the
 * access cookie ends with the token it carries, and GoTrue's token lifetime is
 * pinned to 3600 s on purpose (plan, phase 1), so "1 hour"; the refresh cookie
 * lasts `REFRESH_COOKIE_MAX_AGE_SECONDS` from its last renewal, and the page
 * states that many days, read from the code, so changing one without the other
 * fails here. The rows carry a "pending legal review" mark in the page's source,
 * like every other draft of these two pages.
 */
describe("the Cookie Policy, on the session cookies", () => {
  const ACCESS = ACCESS_TOKEN_COOKIE;
  const REFRESH = REFRESH_TOKEN_COOKIE;

  test("the names are the code's own", () => {
    expect(ACCESS).toBe("essentia_access_token");
    expect(REFRESH).toBe("essentia_refresh_token");
  });

  test("name neither of the old cookies, and each new one once", () => {
    for (const page of [cookiesEs, cookiesEn]) {
      expect(page).not.toMatch(/insforge/i);
      for (const legacy of LEGACY_SESSION_COOKIES) {
        expect(page).not.toContain(legacy);
      }
      expect(page.split(ACCESS).length - 1).toBe(1);
      expect(page.split(REFRESH).length - 1).toBe(1);
    }
  });

  test("the refresh cookie lasts a whole number of days, and the code's own", () => {
    expect(REFRESH_COOKIE_MAX_AGE_SECONDS % 86400).toBe(0);
    expect(REFRESH_COOKIE_MAX_AGE_SECONDS / 86400).toBe(7);
  });

  test("are first party and strictly necessary, and state the durations the code sets, in both languages", () => {
    const days = REFRESH_COOKIE_MAX_AGE_SECONDS / 86400;
    const rows: [string, string, string][] = [
      [
        cookiesEs,
        `${ACCESS} Essentia .*? 1 hora \\(hasta que caduca el token de acceso que contiene\\), o hasta cerrar sesión Estrictamente necesaria`,
        `${REFRESH} Essentia .*? ${days} días desde la última renovación de su sesión, o hasta cerrar sesión Estrictamente necesaria`,
      ],
      [
        cookiesEn,
        `${ACCESS} Essentia .*? 1 hour \\(until the access token it carries expires\\), or until you sign out Strictly necessary`,
        `${REFRESH} Essentia .*? ${days} days from the last renewal of your session, or until you sign out Strictly necessary`,
      ],
    ];
    for (const [page, access, refresh] of rows) {
      expect(page).toMatch(new RegExp(access));
      expect(page).toMatch(new RegExp(refresh));
      // The two rows of the table, and nothing that still says it lasts "until
      // you sign out" and no longer.
      expect(page).not.toMatch(
        /Sesión \/ hasta cerrar sesión|Session \/ until you sign out/,
      );
    }
  });

  test("say what each is for, and that only the access token can be read by the page", () => {
    expect(cookiesEs).toContain(
      "Mantiene la sesión iniciada en su cuenta o en el panel: lleva su sesión iniciada y las páginas de nuestro sitio web pueden leerla",
    );
    expect(cookiesEs).toContain(
      "Mantiene la sesión iniciada en su cuenta o en el panel: solo se utiliza para renovar su sesión y los scripts no pueden leerla (HttpOnly)",
    );
    expect(cookiesEn).toContain(
      "Keeps you signed in to your account or the dashboard: it carries your signed-in session and can be read by the pages of our website",
    );
    expect(cookiesEn).toContain(
      "Keeps you signed in to your account or the dashboard: it is used only to renew your session, and it cannot be read by scripts (HttpOnly)",
    );
  });
});

/**
 * The hosting of the data after the move to our own Supabase installation on a
 * Hostinger virtual private server. It is a DRAFT pending legal review: the
 * owner read the server's location in Hostinger's panel (Paris, France, inside
 * the EEA; 2026-12-04) and both languages say so. This test pins the sentence
 * and fails if a bracketed placeholder comes back: whoever moves the server
 * edits the paragraph and this test together.
 */
describe("the Privacy Policy, on where the data is kept", () => {
  test("name the provider that hosts the database and no longer name Insforge", () => {
    for (const page of [privacyEs, privacyEn]) {
      expect(page).not.toMatch(/insforge/i);
      expect(page).toContain("Hostinger");
      expect(page).toContain("Supabase");
    }
    expect(privacyEs).toContain(
      "Hostinger (servidor privado virtual que aloja nuestra base de datos, véase más abajo), Vercel (alojamiento del sitio web) y Sentry",
    );
    expect(privacyEn).toContain(
      "Hostinger (the virtual private server that hosts our database, see below), Vercel (website hosting) and Sentry",
    );
  });

  test("say the data is in our own Supabase installation on a Hostinger server in Paris, inside the EEA", () => {
    expect(privacyEs).toContain(
      "se guardan en nuestra propia base de datos, una instalación de Supabase que gestionamos nosotros en un servidor privado virtual contratado a Hostinger. Ese servidor está ubicado en París (Francia), dentro del Espacio Económico Europeo.",
    );
    expect(privacyEn).toContain(
      "is stored in our own database, a Supabase installation that we operate on a virtual private server contracted from Hostinger. That server is located in Paris (France), inside the European Economic Area.",
    );
  });

  test("leave no bracketed placeholder on either page", () => {
    for (const page of [privacyEs, privacyEn]) {
      expect(page).not.toMatch(/\[(UBICACIÓN DEL SERVIDOR|SERVER LOCATION)/);
    }
  });
});

/**
 * WhatsApp conversations and the automatic assistant (2026-12-07). The inbox
 * (`app/lib/whatsapp/inbox/`) stores what clients write to the centre's number,
 * and the assistant's playground (`app/lib/whatsapp/agent/`) sends data to
 * Anthropic when an administrator tests it. The policy says both, in both
 * languages, with the figures the code applies read from the code (so changing
 * the retention, the life of a file's address, the wait before the alert email
 * or the opening hours without the policy fails here).
 *
 * The text was written from the facts the two builds reported and REVIEWED on
 * 2026-12-07 by the assistant at the owner's request (not a lawyer's opinion;
 * the source says so, `REVIEWED 2026-12-07`). What it says about Anthropic (a
 * processor under its data processing addendum, the standard contractual
 * clauses, no training, 30 days) was read on Anthropic's own pages that day;
 * what Meta keeps is said without a figure (7 days that day, not the 30 the
 * first draft said).
 */
describe("the Privacy Policy, on WhatsApp conversations and the automatic assistant", () => {
  test("the figures the policy states are the code's own", () => {
    expect(RETENTION_MONTHS).toBe(12);
    expect(SIGNED_URL_SECONDS).toBe(60);
    expect(UNANSWERED_AFTER_MS).toBe(15 * 60_000);
    expect(OPENING_HOURS).toEqual({ opens: "08:00", closes: "17:00" });
  });

  test("say what a conversation stores: every kind of message, STOP and BAJA included, the number, the profile name and our answers with their state", () => {
    expect(privacyEs).toContain(
      "Conversaciones de WhatsApp: los mensajes que nos escribe al número de WhatsApp del centro",
    );
    expect(privacyEs).toContain(
      "las fotos, notas de voz, audios, vídeos, documentos, ubicaciones y contactos que comparta",
    );
    expect(privacyEs).toContain("un mensaje BAJA o STOP también se guarda");
    expect(privacyEs).toContain("el nombre de su perfil de WhatsApp");
    expect(privacyEs).toContain(
      "con el estado de cada mensaje (enviado, entregado, leído o fallido)",
    );
    expect(privacyEs).toContain(
      "No le pedimos datos de salud por WhatsApp y le rogamos que no nos los envíe por este canal; si aun así nos los cuenta, se guardan con la conversación",
    );
    expect(privacyEn).toContain(
      "WhatsApp conversations: the messages you write to the centre's WhatsApp number",
    );
    expect(privacyEn).toContain(
      "the photos, voice notes, audio, videos, documents, locations and contacts you share",
    );
    expect(privacyEn).toContain("a STOP or BAJA message is stored too");
    expect(privacyEn).toContain("the name of your WhatsApp profile");
    expect(privacyEn).toContain(
      "with the state of each message (sent, delivered, read or failed)",
    );
    expect(privacyEn).toContain(
      "We do not ask you for health data over WhatsApp and we ask you not to send it through this channel; if you tell us some all the same, it is stored with the conversation",
    );
  });

  test("say on what basis health details a person volunteers are used: her express authorisation, for answering only, withdrawn by asking for the deletion", () => {
    expect(privacyEs).toContain(
      "los que necesitamos para un tratamiento se recogen solo en el consentimiento informado",
    );
    expect(privacyEs).toContain(
      "al hacerlo nos autoriza de forma expresa a tratarlos con el único fin de responderle (arts. 6.1.a y 9.2.a); no los usamos para nada más y puede retirar esa autorización en cualquier momento pidiéndonos que borremos la conversación",
    );
    expect(privacyEn).toContain(
      "what we need for a treatment is collected only in the informed consent",
    );
    expect(privacyEn).toContain(
      "by doing so you expressly authorise us to use them for the sole purpose of answering you (Arts. 6(1)(a) and 9(2)(a)); we use them for nothing else, and you may withdraw that authorisation at any time by asking us to delete the conversation",
    );
  });

  test("say who reads it (administrators only), how a file is opened and what the alert email carries; the thread no longer shows the system's notices (2026-12-07)", () => {
    const { opens, closes } = OPENING_HOURS;
    expect(privacyEs).toContain(
      "Solo lo leen y le responden las personas administradoras",
    );
    expect(privacyEs).toContain(
      `un enlace que caduca a los ${SIGNED_URL_SECONDS} segundos`,
    );
    expect(privacyEs).not.toContain(
      "los avisos que el sistema ya le ha enviado a usted",
    );
    expect(privacyEs).toContain(
      `${UNANSWERED_AFTER_MS / 60_000} minutos o más sin respuesta dentro del horario del centro (de ${opens} a ${closes}, hora de Canarias)`,
    );
    expect(privacyEs).toContain(
      "ese correo nunca incluye el texto de sus mensajes",
    );
    expect(privacyEn).toContain(
      "Only administrators read and answer them, from our management panel",
    );
    expect(privacyEn).toContain(
      `a link that expires after ${SIGNED_URL_SECONDS} seconds`,
    );
    expect(privacyEn).not.toContain(
      "the notices the system has already sent to you",
    );
    expect(privacyEn).toContain(
      `${UNANSWERED_AFTER_MS / 60_000} minutes or more for an answer during the centre's opening hours (${opens} to ${closes}, Canary Islands time)`,
    );
    expect(privacyEn).toContain(
      "that email never includes the text of your messages",
    );
  });

  test("say Meta carries the messages as a processor and keeps the files only for a time (no figure: it is Meta's, and it was 7 days, not 30), and where it all is stored", () => {
    expect(privacyEs).toContain(
      "pasa por Meta, que lo transporta como encargado del tratamiento y conserva los archivos que usted envía solo de forma temporal, para que podamos recogerlos",
    );
    expect(privacyEs).toContain(
      "se rige además por las condiciones y la política de privacidad de WhatsApp",
    );
    expect(privacyEs).not.toContain("unos 30 días");
    expect(privacyEn).not.toContain("about 30 days");
    expect(privacyEn).toContain(
      "is also governed by WhatsApp's terms and privacy policy",
    );
    expect(privacyEs).toContain(
      "sus conversaciones de WhatsApp con nosotros) se guardan en nuestra propia base de datos",
    );
    expect(privacyEs).toContain(
      "Los archivos que nos envía por WhatsApp se guardan en un almacén privado de ese mismo servidor",
    );
    expect(privacyEn).toContain(
      "passes through Meta, which carries it as a data processor and keeps the files you send only temporarily, so that we can collect them",
    );
    expect(privacyEn).toContain(
      "your WhatsApp conversations with us) is stored in our own database",
    );
    expect(privacyEn).toContain(
      "The files you send us over WhatsApp are kept in a private store on that same server",
    );
  });

  test("say how long it is kept: the months of the code, the backups and the list of numbers that said BAJA or STOP", () => {
    expect(privacyEs).toContain(
      `${RETENTION_MONTHS} meses desde el último mensaje de cada conversación`,
    );
    expect(privacyEs).toContain(
      "se borran automáticamente la conversación, sus mensajes y sus archivos",
    );
    expect(privacyEs).toContain(
      "Las copias de seguridad cifradas hechas antes del borrado conservan esos datos hasta que caducan",
    );
    expect(privacyEs).toContain(
      "La lista de números que han enviado BAJA o STOP no se toca en ese borrado y no caduca",
    );
    expect(privacyEs).toContain(
      "Si quiere que borremos una conversación antes de ese plazo, pídanoslo como se explica en el apartado 8 y la borraremos",
    );
    // How we do it is not hers to know, and "by hand" promised nothing.
    expect(privacyEs).not.toContain("a mano");
    expect(privacyEn).toContain(
      `${RETENTION_MONTHS} months from the last message of each conversation`,
    );
    expect(privacyEn).toContain(
      "the conversation, its messages and its files are deleted automatically",
    );
    expect(privacyEn).toContain(
      "Encrypted backups made before the deletion keep that data until they expire",
    );
    expect(privacyEn).toContain(
      "The list of numbers that have sent STOP or BAJA is not touched by that deletion and does not expire",
    );
    expect(privacyEn).toContain(
      "If you want us to delete a conversation before that period, ask us as explained in section 8 and we will delete it",
    );
    expect(privacyEn).not.toContain("by hand");
  });

  test("say the free-text answer window and that BAJA or STOP blocks every template, notice and campaign", () => {
    expect(privacyEs).toContain(
      "durante las 24 horas siguientes a su último mensaje",
    );
    expect(privacyEs).toContain(
      "Si ha enviado BAJA o STOP, no le enviamos ninguna plantilla, aviso ni campaña",
    );
    expect(privacyEn).toContain(
      "during the 24 hours that follow your last message",
    );
    expect(privacyEn).toContain(
      "If you have sent STOP or BAJA, we send you no template, notice or campaign",
    );
  });

  /**
   * The assistant is NOT connected to WhatsApp in this build (step 2b is not
   * built): the sentence that says so is pinned, and whoever connects it must
   * change that sentence, the retention and the legal basis in the same commit.
   * What the page promises about the day it IS connected (it says it is
   * automatic, a person on request, the Policy updated first) is pinned too.
   */
  test("say the assistant is not connected to WhatsApp, that Anthropic is its provider and what a test sends", () => {
    expect(privacyEs).toContain(
      "Hoy no está conectado a WhatsApp: no responde a ninguna persona y los mensajes que usted nos escribe no se envían a su proveedor",
    );
    expect(privacyEs).toContain(
      "Antes de conectarlo actualizaremos esta Política; cuando lo esté, se presentará siempre como asistente automático y usted podrá pedir en cualquier momento que le atienda una persona",
    );
    expect(privacyEs).toContain(
      "Su proveedor es Anthropic (Anthropic Ireland, Limited; el modelo se ejecuta en Estados Unidos), que actúa como encargado del tratamiento en virtud de su acuerdo de tratamiento de datos, que incorpora las cláusulas contractuales tipo de la Comisión Europea",
    );
    expect(privacyEs).toContain(
      "Anthropic no usa estos datos para entrenar sus modelos y los borra de sus sistemas en un plazo de 30 días, salvo que deba conservarlos más tiempo por ley o para investigar un uso indebido",
    );
    expect(privacyEs).toContain(
      "Con una clienta inventada no se envía ningún dato de ninguna persona real",
    );
    expect(privacyEs).toContain(
      "se envían además su nombre de pila y sus citas próximas y las más recientes pasadas, cada una solo con el tratamiento, el día, la hora y el estado; nunca sus notas, sus apellidos, su dirección, su teléfono, su correo ni sus datos de pago",
    );
    expect(privacyEs).toContain(
      "o que repita conversaciones de prueba guardadas",
    );
    expect(privacyEs).toContain(
      "cada conversación de prueba la ve solo quien la hizo, y las valoraciones y su copia las ven todas las personas administradoras",
    );
    expect(privacyEn).toContain(
      "Today it is not connected to WhatsApp: it answers no one, and the messages you write to us are not sent to its provider",
    );
    expect(privacyEn).toContain(
      "Before we connect it we will update this Policy; once it is connected, it will always introduce itself as an automatic assistant and you will be able to ask at any time to be looked after by a person",
    );
    expect(privacyEn).toContain(
      "Its provider is Anthropic (Anthropic Ireland, Limited; the model runs in the United States), which acts as a data processor under its data processing addendum, which incorporates the European Commission's standard contractual clauses",
    );
    expect(privacyEn).toContain(
      "Anthropic does not use this data to train its models and deletes it from its systems within 30 days, unless it must keep it longer by law or to investigate misuse",
    );
    expect(privacyEn).toContain(
      "With an invented client no data of any real person is sent",
    );
    expect(privacyEn).toContain(
      "her first name and her upcoming and most recent past appointments are also sent, each with only the treatment, the day, the time and the status; never her notes, surname, address, phone, email or payment details",
    );
    expect(privacyEn).toContain("or to repeat saved test conversations");
    expect(privacyEn).toContain(
      "each test conversation is seen only by the person who held it, and the ratings and their copy are seen by all administrators",
    );
  });

  test("say whose record a test may use: an invented client, a team member's own, anybody else's only with her agreement", () => {
    expect(privacyEs).toContain(
      "su propia ficha o la de otra persona del equipo, y la de cualquier otra persona solo si esta lo ha autorizado antes",
    );
    expect(privacyEs).toContain(
      "Las pruebas se hacen con clientas inventadas o con las fichas de las propias personas del equipo; la ficha de otra persona solo se usa si esta lo ha autorizado antes (art. 6.1.a)",
    );
    expect(privacyEn).toContain(
      "their own record or that of another team member, and anybody else's only if that person has agreed beforehand",
    );
    expect(privacyEn).toContain(
      "The tests are run with invented clients or with the records of the team members themselves; another person's record is used only if that person has agreed beforehand (Art. 6(1)(a))",
    );
  });

  test("say how long the assistant's tests and ratings are kept: the criterion (while it is tested or in use), no automatic period, and erased on request", () => {
    expect(privacyEs).toContain(
      "se conservan mientras el asistente esté en pruebas o en uso, porque son el historial con el que se corrige; no tienen un plazo de borrado automático",
    );
    expect(privacyEs).toContain(
      "puede pedirnos en cualquier momento que la borremos y la borraremos",
    );
    expect(privacyEn).toContain(
      "are kept while the assistant is being tested or is in use, because they are the history it is corrected from; they have no automatic deletion period",
    );
    expect(privacyEn).toContain(
      "you can ask us at any time to delete it, and we will",
    );
  });

  test("name the assistant among the purposes and the AI providers, keeping the earlier assistants' promise", () => {
    expect(privacyEs).toContain(
      "Probar y corregir nuestro asistente automático de atención por WhatsApp",
    );
    expect(privacyEs).toContain(
      "Atenderle por WhatsApp cuando nos escribe al número del centro",
    );
    expect(privacyEs).toContain(
      "Anthropic es el proveedor del asistente automático de atención por WhatsApp que estamos probando",
    );
    expect(privacyEn).toContain(
      "Testing and correcting our automatic WhatsApp customer-care assistant",
    );
    expect(privacyEn).toContain(
      "Looking after you on WhatsApp when you write to the centre's number",
    );
    expect(privacyEn).toContain(
      "Anthropic is the provider of the automatic WhatsApp customer-care assistant we are testing",
    );
    for (const page of [privacyEs, privacyEn]) {
      // The earlier promise, still true of the assistants connected by staff.
      expect(page).toMatch(/OpenAI \/ ChatGPT/);
    }
  });

  test("the transfers paragraph still names Anthropic and Meta among the United States companies", () => {
    expect(privacyEs).toContain(
      "(Google, Meta, Microsoft, Vercel, Resend, OpenAI y Anthropic) son empresas de Estados Unidos",
    );
    expect(privacyEn).toContain(
      "(Google, Meta, Microsoft, Vercel, Resend, OpenAI and Anthropic) are United States companies",
    );
  });

  test("name the buttons that open WhatsApp: only a link, the step's name and nothing typed, sent by the visitor herself", () => {
    expect(privacyEs).toContain("Botones que abren WhatsApp.");
    expect(privacyEs).toContain(
      "el nombre del paso de la reserva en el que está",
    );
    expect(privacyEs).toContain(
      "wa.me, un servicio de WhatsApp que pertenece a Meta",
    );
    expect(privacyEs).toContain(
      "nuestra web no envía ese mensaje ni incluye en él nada de lo que usted haya escrito en el formulario",
    );
    expect(privacyEs).toContain(
      "no sale hasta que usted lo envía desde la aplicación de WhatsApp",
    );
    expect(privacyEn).toContain("Buttons that open WhatsApp.");
    expect(privacyEn).toContain("the name of the booking step you are on");
    expect(privacyEn).toContain(
      "wa.me, a WhatsApp service that belongs to Meta",
    );
    expect(privacyEn).toContain(
      "our website does not send that message nor puts into it anything you have typed in the form",
    );
    expect(privacyEn).toContain(
      "it does not go out until you send it from the WhatsApp application",
    );
  });

  test("name the payment-link page's WhatsApp buttons too: fixed messages, no booking named, nothing of the link; that paragraph is marked reviewed on 2026-12-09", () => {
    expect(privacyEs).toContain(
      "La página en la que se paga una reserva con el enlace que le enviamos tiene botones parecidos",
    );
    expect(privacyEs).toContain(
      "con un primer mensaje fijo que no nombra su reserva ni contiene el enlace de pago",
    );
    expect(privacyEn).toContain(
      "The page where you pay a booking with the link we send you has similar buttons",
    );
    expect(privacyEn).toContain(
      "with a fixed first message that does not name your booking nor contain the payment link",
    );
    // The labels it names are the page's own (booking.payLink).
    for (const [page, messages] of [
      [privacyEs, bookingEs],
      [privacyEn, bookingEn],
    ] as const) {
      const pay = messages.payLink;
      for (const label of [
        pay.ready.help,
        pay.invalid.contactCta,
        pay.paid.contactCta,
      ]) {
        expect(page).toContain(label);
      }
    }
    for (const file of ["content-es.tsx", "content-en.tsx"]) {
      const src = readFileSync(join(import.meta.dir, "privacy", file), "utf8");
      const marks = src.match(/\{\/\* REVIEWED 2026-12-09[^]*?\*\/\}/g) ?? [];
      expect(marks).toHaveLength(1);
      expect(marks[0]).toContain("pay-page-content.tsx");
    }
  });

  test("say that the centre may have an automatic welcome on: a fixed text by a rule, after the figure of days the code holds, never to a STOP, and not the assistant", () => {
    expect(WELCOME_AFTER_SILENCE_DAYS).toBe(30);
    expect(privacyEs).toContain("Mensaje de bienvenida automático.");
    expect(privacyEs).toContain(
      `o después de ${WELCOME_AFTER_SILENCE_DAYS} días sin que haya habido ningún mensaje entre usted y nosotros`,
    );
    expect(privacyEs).toContain(
      "con un texto fijo que escribe una persona administradora",
    );
    expect(privacyEs).toContain(
      "no incluye su nombre ni ningún otro dato suyo, y para enviarlo solo se tienen en cuenta su número y, si tiene ficha, el idioma que consta en ella para elegir el texto; y no se envía a quien haya escrito BAJA o STOP",
    );
    expect(privacyEn).toContain("Automatic welcome message.");
    expect(privacyEn).toContain(
      `or after ${WELCOME_AFTER_SILENCE_DAYS} days with no message at all between you and us`,
    );
    expect(privacyEn).toContain(
      "with a fixed text that an administrator writes",
    );
    expect(privacyEn).toContain(
      "it contains neither your name nor any other data of yours, and to send it only your number is taken into account and, if you have a record, the language on it to choose the text; and it is not sent to anybody who has written BAJA or STOP",
    );
    // The sentence that says the assistant is not connected is still true:
    // the welcome is a rule, not the assistant.
    expect(privacyEs).toContain("Hoy no está conectado a WhatsApp");
  });

  test("say how an address is taken from the website: footer or welcome window, only the address and a ticked box, the code by e-mail and never in the window, an unsubscribed address stays off", () => {
    expect(privacyEs).toContain("Suscribirse desde la web.");
    expect(privacyEs).toContain(
      "en el pie de la web o, cuando está activa, en la ventana de bienvenida",
    );
    expect(privacyEs).toContain(
      "el código no se muestra en la ventana, se envía solo a esa dirección",
    );
    expect(privacyEs).toContain("No le pedimos su nombre ni ningún otro dato.");
    expect(privacyEs).toContain(
      "quien se dio de baja antes no se vuelve a suscribir por esta vía ni recibe el código",
    );
    expect(privacyEn).toContain("Subscribing from the website.");
    expect(privacyEn).toContain(
      "in the website's footer or, when it is on, in the welcome window",
    );
    expect(privacyEn).toContain(
      "the code is not shown in the window, it is sent only to that address",
    );
    expect(privacyEn).toContain(
      "We do not ask for your name or any other data.",
    );
    expect(privacyEn).toContain(
      "somebody who unsubscribed before is not subscribed again this way and does not receive the code",
    );
  });

  test("the sources mark every one of these paragraphs as reviewed on 2026-12-07, equally in both languages, say whose review it is and leave no proposal mark", () => {
    const code = (file: string) =>
      readFileSync(join(import.meta.dir, "privacy", file), "utf8");
    const reviewed = (src: string) =>
      src.match(/\{\/\* REVIEWED 2026-12-07[^]*?\*\/\}/g) ?? [];
    const es = code("content-es.tsx");
    const en = code("content-en.tsx");
    // Eight paragraphs were reviewed that day; the one on the buttons that
    // open WhatsApp was reviewed again on 2026-12-09 (the payment-link page).
    expect(reviewed(es).length).toBe(7);
    expect(reviewed(en).length).toBe(7);
    for (const src of [es, en]) {
      expect(src).toContain(" * REVIEWED 2026-12-07, by the same reviewer");
      expect(src).toContain("not a lawyer's opinion");
      expect(src).not.toContain("PROPOSED");
      expect(src).not.toContain("NOT COVERED BY THAT REVIEW");
      expect(src).not.toContain("DRAFT, pending legal review");
      // What must happen before the assistant talks to a client stays written.
      expect(src).toContain("BEFORE THE ASSISTANT IS CONNECTED TO");
      expect(src).toContain("THE API ACCOUNT MUST BE THE CENTRE'S OWN");
    }
  });
});

/**
 * The privacy and cookie pages were reviewed on 2026-12-06 against the GDPR,
 * the LOPDGDD, the LSSI and the AEPD cookie guide, by the assistant at the
 * owner's request (not a lawyer's opinion). The review is a comment in each
 * page's source, invisible to visitors: it tells the next person who edits the
 * page what it was checked against and that the facts in it (providers, where
 * the data is, cookies, retention) must change with the systems they describe.
 * No "pending legal review" mark is left on these four files.
 */
describe("the review marks, in the pages' source", () => {
  const PLAN = "docs/plans/2026-12-02-insforge-to-supabase-migration.md";
  const source = (dir: string, file: string) =>
    readFileSync(join(import.meta.dir, dir, file), "utf8");
  const reviewMarks = (code: string) =>
    code.match(/\{\/\* REVIEWED 2026-12-06[^]*?\*\/\}/g) ?? [];

  test("the privacy pages carry the review in their header, mark the hosting provider and the place where the data is stored, in both languages", () => {
    for (const file of ["content-en.tsx", "content-es.tsx"]) {
      const code = source("privacy", file);
      expect(code).toContain("REVIEWED 2026-12-06 against the GDPR");
      expect(code).not.toContain("DRAFT, pending legal review");
      const marks = reviewMarks(code);
      expect(marks.filter((m) => m.includes(PLAN)).length).toBe(1);
      expect(marks.some((m) => /server\s+is\s+Paris,\s+France/.test(m))).toBe(
        true,
      );
    }
  });

  test("the cookie pages carry the review in their header and mark the two session cookie rows, in both languages", () => {
    for (const file of ["content-en.tsx", "content-es.tsx"]) {
      const code = source("cookies", file);
      expect(code).toContain("REVIEWED 2026-12-06 against the LSSI");
      expect(code).not.toContain("DRAFT, pending legal review");
      expect(reviewMarks(code).filter((m) => m.includes(PLAN)).length).toBe(1);
    }
  });
});

/**
 * The cookie table is the site's real inventory (2026-12-06): no cookie the
 * code does not set, every cookie it does, and the tags of the GTM container.
 */
describe("the Cookie Policy, on the inventory", () => {
  test("names no cookie the site does not set", () => {
    for (const page of [cookiesEs, cookiesEn]) {
      expect(page).not.toMatch(/\b_session\b/);
      expect(page).not.toMatch(/(^|\s)consent\s+Essentia/);
    }
  });

  test("names the booking claim cookie, the consent store, Clarity and the Meta cookies", () => {
    for (const page of [cookiesEs, cookiesEn]) {
      for (const name of [
        CLAIM_COOKIE,
        "NEXT_LOCALE",
        "c15t",
        "_ga",
        "_clck",
        "_clsk",
        "CLID",
        "MUID",
        "_fbp",
        "fr",
      ]) {
        expect(page).toContain(name);
      }
      expect(page).toContain("Microsoft Clarity");
    }
  });

  test("the booking claim cookie lasts what the code sets", () => {
    expect(CLAIM_MAX_AGE_S).toBe(24 * 60 * 60);
    expect(cookiesEs).toMatch(/essentia_booking_claims[^]*?24 horas/);
    expect(cookiesEn).toMatch(/essentia_booking_claims[^]*?24 hours/);
  });

  test("tells how to change the choice with the button the site really has, not a footer link", () => {
    expect(cookiesEs).toContain("botón con el icono de una huella");
    expect(cookiesEn).toContain("fingerprint button");
    expect(cookiesEs).not.toContain("Configuración de cookies&quot; en el pie");
    expect(cookiesEn).not.toMatch(/link in the footer/);
  });
});

describe("the treatment FAQs", () => {
  const families = ["manual-therapies", "facial-therapies"] as const;
  const answers = (
    faqs: typeof esFaqs | typeof enFaqs,
    family: (typeof families)[number],
  ) => Object.values(faqs[family]).map((f) => f.answer);

  test("in both languages, offer no payment at the centre to a booking made online", () => {
    for (const faqs of [esFaqs, enFaqs]) {
      for (const family of families) {
        for (const answer of answers(faqs, family)) {
          expect(answer).not.toMatch(
            /pagar en el centro el día|pay at the centre on the day/i,
          );
          expect(answer).not.toMatch(NO_DEPOSIT);
        }
      }
    }
  });

  test("in both languages, say up to 24 hours before, the refund, and none within them", () => {
    for (const family of families) {
      const esMiss = answers(esFaqs, family).find((a) =>
        a.includes("hasta 24 horas antes"),
      );
      const enMiss = answers(enFaqs, family).find((a) =>
        a.includes("up to 24 hours before"),
      );
      expect(esMiss).toContain("te devolvemos el importe pagado");
      expect(esMiss).toContain("no hay reembolso");
      expect(enMiss).toContain("we refund what you paid");
      expect(enMiss).toContain("there is no refund");
    }
  });

  test("the English data behind the FAQ schema says what the page says", () => {
    for (const family of families) {
      expect(serviceFaqs[family]!.map((f) => f.answer)).toEqual(
        answers(enFaqs, family),
      );
    }
  });
});

describe("the files for assistants", () => {
  test("say the full price is paid online and the 24-hour rule with the refund", () => {
    for (const file of [buildLlmsTxt(), buildLlmsFullTxt()]) {
      expect(file).toContain("The full price is paid online when booking.");
      expect(file).toContain("up to 24 hours before the session");
      expect(file).toContain("at least 24 hours ahead is refunded");
      expect(file).not.toMatch(NO_DEPOSIT);
    }
  });
});

/**
 * The gift cards' clauses (Terms 3.6 and the privacy page's gift paragraphs,
 * written 2026-12-08 for the gifts page, which is off until the owner turns it
 * on): what a buyer and a recipient are told is what the code does.
 *  - One session of ONE treatment, never an amount; the price of the day,
 *    fixed at the purchase; no price on the recipient's card; digital only.
 *  - Valid `GIFT_VALID_MONTHS` from the day it was paid (`giftExpiry`);
 *    redeemed once, by the team, with the code (the panel's «Canjear»): the
 *    text must NOT promise an online redemption, which is phase 4B and does
 *    not exist.
 *  - 14 days to withdraw if it was not redeemed, as the vouchers' clause 3.4,
 *    and the 24-hour rule of 3.2 for the session.
 *  - `gift_cards` has no DELETE and nothing purges it: the privacy page says
 *    «no tienen un plazo de borrado automático» for the recipient's data, and
 *    a test reads the code so that sentence cannot outlive a purge being added
 *    (when one is, the text must give its figure).
 * The phrases carry no quote or apostrophe, which the `text()` helpers decode
 * differently.
 */
describe("the Terms, on gift cards", () => {
  test("clause 3.6 sits after the coupons and before health and safety, in both languages", () => {
    for (const [terms, coupons, gifts, health] of [
      [
        termsEs,
        "3.5 Cupones de descuento",
        "3.6 Tarjetas regalo",
        "4. Salud y seguridad",
      ],
      [
        termsEn,
        "3.5 Discount Coupons",
        "3.6 Gift Cards",
        "4. Health and Safety",
      ],
    ] as const) {
      expect(terms.indexOf(coupons)).toBeGreaterThan(-1);
      expect(terms.indexOf(gifts)).toBeGreaterThan(terms.indexOf(coupons));
      expect(terms.indexOf(health)).toBeGreaterThan(terms.indexOf(gifts));
    }
  });

  test("a drip the assessment rules out moves to another treatment, and the withdrawal stands", () => {
    expect(termsEs).toContain(
      "el importe de la tarjeta se usará en cualquier otro tratamiento",
    );
    expect(termsEs).toContain(
      "no se devuelve en dinero. Esto no afecta al derecho de desistimiento",
    );
    expect(termsEn).toContain(
      "the amount of the card will be used for any other treatment",
    );
    expect(termsEn).toContain(
      "it is not refunded in money. This does not affect the right of withdrawal",
    );
  });

  test("say one session of one treatment, the price of the day fixed at the purchase, and digital only", () => {
    expect(termsEs).toContain(
      "da derecho a una sesión del tratamiento que figura en ella; no es un importe en dinero",
    );
    expect(termsEs).toContain("ese precio queda fijado");
    expect(termsEs).toContain("no muestra el precio");
    expect(termsEs).toContain("no hay tarjeta física ni envío postal");
    expect(termsEn).toContain(
      "entitles its holder to one session of the treatment named on it; it is not an amount of money",
    );
    expect(termsEn).toContain("that price stays fixed");
    expect(termsEn).toContain("does not show the price");
    expect(termsEn).toContain(
      "there is no physical card and nothing is sent by post",
    );
  });

  test("say the validity the code applies, counted from the day of payment", () => {
    expect(termsEs).toContain(
      `es válida durante ${GIFT_VALID_MONTHS} meses desde el día del pago`,
    );
    expect(termsEn).toContain(
      `is valid for ${GIFT_VALID_MONTHS} months from the day of payment`,
    );
  });

  test("say the delivery can be set at most the months the form allows after the purchase (owner, 2026-12-09)", () => {
    expect(GIFT_DELIVERY_MAX_MONTHS).toBe(3);
    expect(termsEs).toContain(
      `en el momento del pago o en un día posterior, como máximo ${GIFT_DELIVERY_MAX_MONTHS} meses después de la compra`,
    );
    expect(termsEn).toContain(
      `as soon as the payment is made or on a later day, no more than ${GIFT_DELIVERY_MAX_MONTHS} months after the purchase`,
    );
    for (const file of ["content-es.tsx", "content-en.tsx"]) {
      const src = readFileSync(join(import.meta.dir, "terms", file), "utf8");
      const marks = src.match(/\{\/\* REVIEWED 2026-12-09[^]*?\*\/\}/g) ?? [];
      expect(
        marks.some(
          (m) =>
            /3 months after the purchase/.test(m) ||
            /GIFT_DELIVERY_MAX_MONTHS/.test(m),
        ),
      ).toBe(true);
    }
  });

  test("say it is redeemed once, with the code, on the website or by contacting the centre", () => {
    expect(termsEs).toContain("Cada tarjeta se canjea una sola vez");
    expect(termsEs).toContain(
      "puede reservar la sesión en el sitio web e indicar el código en el paso del pago, o contactar con Essentia por correo electrónico o por teléfono e indicar el código",
    );
    expect(termsEn).toContain("A card can be redeemed only once");
    expect(termsEn).toContain(
      "may book the session on the website and enter the code at the payment step, or contact Essentia by email or by phone and give the code",
    );
  });

  test("say no cash value, no coupons or online discount, the 24-hour rule and the 14 days to withdraw", () => {
    expect(termsEs).toContain(
      "no tiene valor en efectivo ni puede canjearse por dinero",
    );
    expect(termsEs).toContain(
      "no se beneficia de cupones de descuento ni del descuento por pago en línea",
    );
    expect(termsEs).toContain(
      "al menos 24 horas de antelación, la tarjeta queda disponible",
    );
    expect(termsEs).toContain(
      `${GIFT_WITHDRAWAL_DAYS} días naturales desde la compra para desistir`,
    );
    expect(termsEn).toContain(
      "has no cash value and cannot be exchanged for money",
    );
    expect(termsEn).toContain(
      "does not benefit from discount coupons or from the online payment discount",
    );
    expect(termsEn).toContain(
      "at least 24 hours in advance, the card becomes available again",
    );
    expect(termsEn).toContain(
      `${GIFT_WITHDRAWAL_DAYS} calendar days from the purchase to withdraw`,
    );
  });

  test("to withdraw, the buyer gives what she has (her e-mail and the date of the purchase), never the code, which only the recipient receives", () => {
    expect(termsEs).toContain(
      "indicando el correo electrónico con el que la compró y la fecha de la compra",
    );
    expect(termsEn).toContain(
      "giving the email address you bought it with and the date of the purchase",
    );
    expect(termsEs).not.toContain("indicando el código de la tarjeta");
    expect(termsEn).not.toContain("giving the card's code");
    expect(termsEn).not.toContain("giving the card’s code");
    // The receipt the buyer gets has no code to give.
    const receipt = readFileSync(
      join(
        import.meta.dir,
        "../../../../../app/emails/templates/gift-receipt.ts",
      ),
      "utf8",
    );
    const receiptCode = receipt.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(receiptCode).not.toMatch(/\bcode\b/);
    for (const file of ["content-es.tsx", "content-en.tsx"]) {
      const src = readFileSync(join(import.meta.dir, "terms", file), "utf8");
      const marks = src.match(/\{\/\* REVIEWED 2026-12-09[^]*?\*\/\}/g) ?? [];
      expect(marks.some((m) => /withdrawal/.test(m))).toBe(true);
    }
  });

  test("the services listed in clause 1 include the gift cards", () => {
    expect(termsEs).toContain("bonos de sesiones, tarjetas regalo,");
    expect(termsEn).toContain("session vouchers, gift cards,");
  });
});

describe("the Privacy Policy, on gift cards", () => {
  test("say what is collected, why, and that the recipient's data comes from the buyer and she is subscribed to nothing", () => {
    expect(privacyEs).toContain("Datos de tarjetas regalo:");
    expect(privacyEs).toContain("Vender y entregar tarjetas regalo");
    expect(privacyEs).toContain(
      "esa persona nos ha facilitado su nombre y su correo electrónico",
    );
    expect(privacyEs).toContain("no la suscribimos al boletín");
    expect(privacyEs).toContain("no escriba datos de salud en la dedicatoria");
    expect(privacyEn).toContain("Gift card data:");
    expect(privacyEn).toContain("Selling and delivering gift cards");
    expect(privacyEn).toContain(
      "that person gave us your name and email address",
    );
    expect(privacyEn).toContain("we do not subscribe you to the newsletter");
    expect(privacyEn).toContain(
      "do not write health details in the dedication",
    );
  });

  test("say the recipient's data has no automatic deletion, and the code has no purge for it (the sentence cannot outlive a purge)", () => {
    expect(privacyEs).toContain("no tienen un plazo de borrado automático");
    expect(privacyEn).toContain("have no automatic deletion period");
    const dir = join(import.meta.dir, "../../../../lib/gifts");
    const sources = readdirSync(dir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => [f, readFileSync(join(dir, f), "utf8")] as const);
    expect(sources.length).toBeGreaterThan(5);
    for (const [file, src] of sources) {
      expect(`${file}: ${/\.delete\(/.test(src)}`).toBe(`${file}: false`);
    }
  });

  test("the sources mark every gift paragraph as reviewed on 2026-12-08, equally in both languages, with the caveat", () => {
    const code = (file: string) =>
      readFileSync(join(import.meta.dir, "privacy", file), "utf8");
    const reviewed = (src: string) =>
      src.match(/\{\/\* REVIEWED 2026-12-08[^]*?\*\/\}/g) ?? [];
    for (const src of [code("content-es.tsx"), code("content-en.tsx")]) {
      expect(reviewed(src).length).toBe(4);
      expect(src).toContain(" * REVIEWED 2026-12-08, by the same reviewer");
      expect(src).toContain("not a lawyer's opinion");
    }
    for (const file of ["content-es.tsx", "content-en.tsx"]) {
      const terms = readFileSync(join(import.meta.dir, "terms", file), "utf8");
      expect(terms).toContain("REVIEWED 2026-12-08");
    }
  });
});

/**
 * The payment link (point 2.5 of the corrections): the Terms say how long the
 * hour of a booking the centre made for the client is held. The figure is read
 * from the code (`PAY_LINK_TTL_MS`), and the web's own 30 minutes stay as they
 * were. The text is the assistant's, marked `REVIEWED 2026-12-09`, not a
 * lawyer's opinion.
 */
describe("the Terms, on the payment link", () => {
  const hours = PAY_LINK_TTL_MS / 3_600_000;

  test("say the hour is held up to the link's hours and never past the session, and the web's 30 minutes are still there", () => {
    expect(termsEs).toContain(
      `como máximo ${hours} horas desde que se genera y nunca más allá del comienzo de la sesión`,
    );
    expect(termsEn).toContain(
      `at most ${hours} hours from when it is generated and never beyond the start of the session`,
    );
    expect(termsEs).toContain("en un plazo de 30 minutos");
    expect(termsEn).toContain("within 30 minutes");
  });

  test("say the booking is confirmed when the payment is registered and the hour is released if the link expires", () => {
    expect(termsEs).toContain(
      "si el enlace caduca sin pago, la hora se libera automáticamente",
    );
    expect(termsEn).toContain(
      "if the link expires without payment, the time is released automatically",
    );
    expect(termsEs).toContain(
      "El importe que se cobra es el que se muestra en la página de pago antes de pagar",
    );
    expect(termsEn).toContain(
      "The amount charged is the one shown on the payment page before you pay",
    );
  });

  test("both sources mark the paragraph as reviewed on 2026-12-09", () => {
    for (const file of ["content-es.tsx", "content-en.tsx"]) {
      const source = readFileSync(join(import.meta.dir, "terms", file), "utf8");
      expect(source).toContain("REVIEWED 2026-12-09");
    }
  });
});

describe("the Cookie Policy, on the payment link page", () => {
  test("says the analytics never load there, as the code does (third-party-scripts.ts)", () => {
    const es = text(renderToStaticMarkup(<CookiesES />));
    const en = text(renderToStaticMarkup(<CookiesEN />));
    expect(es).toContain("en la página de pago de una reserva por enlace");
    expect(en).toContain("on the page where a booking is paid by link");
  });
});

describe("the Cookie Policy, on the gift cards page", () => {
  test("says the analytics never load there, as the code does (third-party-scripts.ts), marked reviewed on 2026-12-09", () => {
    const es = text(renderToStaticMarkup(<CookiesES />));
    const en = text(renderToStaticMarkup(<CookiesEN />));
    expect(es).toContain(
      "en la página de pago de una reserva por enlace, en la página de tarjetas regalo ni en su área de cliente",
    );
    expect(en).toContain(
      "on the page where a booking is paid by link, on the gift cards page or in your client area",
    );
    // The code agrees: no script on the page, in either language.
    expect(thirdPartyScriptsAllowed("/gifts")).toBe(false);
    expect(thirdPartyScriptsAllowed("/es/regalos")).toBe(false);
    for (const file of ["content-es.tsx", "content-en.tsx"]) {
      const src = readFileSync(join(import.meta.dir, "cookies", file), "utf8");
      const marks = src.match(/\{\/\* REVIEWED 2026-12-09[^]*?\*\/\}/g) ?? [];
      expect(marks).toHaveLength(1);
      expect(marks[0]).toMatch(/gift\s+cards\s+page/);
    }
  });
});
