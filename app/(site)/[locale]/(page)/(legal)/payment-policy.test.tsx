import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import enFaqs from "../../../../../messages/en/serviceFaqs.json";
import esFaqs from "../../../../../messages/es/serviceFaqs.json";
import { serviceFaqs } from "@/data/service-faqs";
import { PROMO_STATE_KEY } from "@/components/promo-modal/decide";
import { STORAGE_KEY as BONUS_BUYER_KEY } from "@/lib/bonuses/buyer-storage";
import { APPLIED_CODE_KEY, USED_CODE_KEY } from "@/lib/coupons/applied-code";
import { buildLlmsFullTxt, buildLlmsTxt } from "@/lib/llms";
import { REFRESH_COOKIE_MAX_AGE_SECONDS } from "@/lib/auth-session";
import {
  ACCESS_TOKEN_COOKIE,
  LEGACY_SESSION_COOKIES,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/session-cookies";
import { STORAGE_KEY as BOOKING_KEY } from "@/storage/booking-storage";
import { CLAIM_COOKIE, CLAIM_MAX_AGE_S } from "@/lib/bookings/draft-claim";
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
