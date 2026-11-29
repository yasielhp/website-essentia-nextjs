import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";

/**
 * The details step has two consent boxes and the texts around them. These
 * keep the two languages in step and keep a key from outliving the markup that
 * used it (the WhatsApp boxes' texts did, once the boxes were merged).
 */
const STEP = readFileSync(
  join(import.meta.dir, "steps", "details-step.tsx"),
  "utf8",
);
// The bonus checkout reads the same namespace for its own terms line.
const BONUS = readFileSync(
  join(import.meta.dir, "..", "bonus", "bonus-checkout.tsx"),
  "utf8",
);
const used = new Set([
  ...[...STEP.matchAll(/\bt\(\s*"([A-Za-z0-9_.]+)"/g)].map((m) => m[1]),
  ...[...BONUS.matchAll(/\btDetails\(\s*"([A-Za-z0-9_.]+)"/g)].map((m) => m[1]),
]);
const keys = (messages: typeof es) => Object.keys(messages.detailsStep).sort();

describe("booking.detailsStep messages", () => {
  test("Spanish and English have exactly the same keys", () => {
    expect(keys(es)).toEqual(keys(en));
  });

  test("every key is read by the details step, except the gender labels the hook reads", () => {
    const viaHook = new Set([
      "genderNotSpecified",
      "genderFemale",
      "genderMale",
      "genderOther",
    ]);
    const unused = keys(es).filter((k) => !used.has(k) && !viaHook.has(k));
    expect(unused).toEqual([]);
  });

  test("every key the step reads exists", () => {
    const missing = [...used].filter(
      (k) => !(k in es.detailsStep) && !k.includes("."),
    );
    expect(missing).toEqual([]);
  });

  test("the bonus checkout keeps its plain terms line: it books no appointment", () => {
    expect(es.detailsStep.consentSuffix).toBe(".");
    expect(en.detailsStep.consentSuffix).toBe(".");
    expect(BONUS).toContain('tDetails("consentSuffix")');
  });

  test("there is one box for news and offers and none for WhatsApp alone", () => {
    for (const messages of [es, en]) {
      expect(
        Object.keys(messages.detailsStep).filter((k) => /^whatsapp/i.test(k)),
      ).toEqual([]);
    }
    expect(STEP).toContain('name="newsletter"');
    expect(STEP).not.toContain('name="whatsapp');
  });

  test("the booking's consent line says the notices go by email and WhatsApp, in both languages", () => {
    expect(es.detailsStep.consentNoticeSuffix).toMatch(/email y WhatsApp/);
    expect(en.detailsStep.consentNoticeSuffix).toMatch(/email and WhatsApp/);
  });

  test("the news and offers box is not labelled optional and carries no opt-out line", () => {
    for (const messages of [es, en]) {
      expect(messages.detailsStep.newsletterOptIn).not.toMatch(
        /opcional|optional/i,
      );
      expect(messages.detailsStep.newsletterOptIn).not.toMatch(/BAJA|STOP/);
      expect(messages.detailsStep.newsletterAlreadyOn).not.toMatch(
        /BAJA|STOP|baja|opt out/,
      );
      expect("newsletterOptInHint" in messages.detailsStep).toBe(false);
    }
  });

  test("how to opt out is written in the data-protection panel, in both languages", () => {
    expect(es.detailsStep.optOutValue).toMatch(/novedades y ofertas/);
    expect(es.detailsStep.optOutValue).toMatch(/en cualquier momento/);
    expect(es.detailsStep.optOutValue).toMatch(/enlace de baja de cada correo/);
    expect(es.detailsStep.optOutValue).toMatch(/BAJA por WhatsApp/);
    expect(en.detailsStep.optOutValue).toMatch(/news and offers/);
    expect(en.detailsStep.optOutValue).toMatch(/at any time/);
    expect(en.detailsStep.optOutValue).toMatch(
      /unsubscribe link in each email/,
    );
    expect(en.detailsStep.optOutValue).toMatch(/STOP on WhatsApp/);
  });

  test("the Terms box is the required one: red asterisk, aria-hidden, aria-required", () => {
    const consent = STEP.slice(
      STEP.indexOf('name="consent"'),
      STEP.indexOf('name="newsletter"'),
    );
    expect(consent).toContain('aria-required="true"');
    expect(consent).toMatch(
      /aria-hidden="true"[^>]*className="ml-0\.5 text-red-400"/,
    );
    // The news and offers box is not marked required.
    expect(STEP.slice(STEP.indexOf('name="newsletter"'))).not.toContain(
      "aria-required",
    );
  });
});

describe("booking.datetimeStep messages", () => {
  const DATETIME = readFileSync(
    join(import.meta.dir, "steps", "datetime-step.tsx"),
    "utf8",
  );

  test("Spanish and English have exactly the same keys", () => {
    expect(Object.keys(es.datetimeStep).sort()).toEqual(
      Object.keys(en.datetimeStep).sort(),
    );
  });

  test("an hour that is no longer on offer is said in a line a screen reader announces", () => {
    expect(es.datetimeStep.timeGone).toBe(
      "Esa hora ya no está disponible. Elige otra.",
    );
    expect(en.datetimeStep.timeGone).toBe(
      "That time is no longer available. Please choose another.",
    );
    expect(DATETIME).toMatch(/role="alert"[^>]*>\s*\{t\("timeGone"\)\}/);
  });
});

describe("booking.confirmStep messages", () => {
  const CONTENT = readFileSync(
    join(import.meta.dir, "booking-content.tsx"),
    "utf8",
  );

  test("Spanish and English have exactly the same keys", () => {
    expect(Object.keys(es.confirmStep).sort()).toEqual(
      Object.keys(en.confirmStep).sort(),
    );
  });

  test("a booking that was already confirmed is said so, in a line a screen reader announces", () => {
    expect(es.confirmStep.alreadyConfirmed).toBe(
      "Esta reserva ya estaba confirmada. Si necesitas cambiarla, escríbenos.",
    );
    expect(en.confirmStep.alreadyConfirmed).toBe(
      "This booking was already confirmed. If you need to change it, please contact us.",
    );
    expect(CONTENT).toMatch(
      /role="alert"[^>]*>\s*\{tConfirmStep\("alreadyConfirmed"\)\}/,
    );
  });
});

/**
 * The confirmation step. Since 2026-11-24 the only way to pay online is the
 * whole price: no key may offer a deposit or a part paid later, and the
 * cancellation line says the 24-hour rule and the refund.
 */
const CONFIRM = [
  readFileSync(join(import.meta.dir, "steps", "confirm-step.tsx"), "utf8"),
  // The price block, with Price, Coupon and Total, is its own component.
  readFileSync(join(import.meta.dir, "steps", "price-summary.tsx"), "utf8"),
  readFileSync(join(import.meta.dir, "booking-content.tsx"), "utf8"),
].join("\n");
const confirmUsed = new Set(
  [...CONFIRM.matchAll(/\bt(?:ConfirmStep)?\(\s*"([A-Za-z0-9_]+)"/g)].map(
    (m) => m[1],
  ),
);
const confirmKeys = (messages: typeof es) =>
  Object.keys(messages.confirmStep).sort();

describe("booking.confirmStep messages", () => {
  test("Spanish and English have exactly the same keys", () => {
    expect(confirmKeys(es)).toEqual(confirmKeys(en));
  });

  test("every key is read by the confirmation step", () => {
    expect(confirmKeys(es).filter((k) => !confirmUsed.has(k))).toEqual([]);
  });

  test("nothing offers a deposit, a percentage now or a balance at the centre", () => {
    for (const messages of [es, en]) {
      const text = JSON.stringify(messages);
      expect(text).not.toMatch(
        /dep[oó]sit|señal|\b\d+\s?%|el resto se|\bbalance\b/i,
      );
      expect(text).not.toMatch(
        /en el centro el día|at the cent(er|re) on the day/i,
      );
    }
  });

  test("the cancellation line says up to 24 hours before, and the refund", () => {
    expect(es.confirmStep.cancellationNote).toContain(
      "hasta 24 horas antes de la sesión",
    );
    expect(es.confirmStep.cancellationNote).toMatch(/te devolvemos/);
    expect(es.confirmStep.cancellationNote).toMatch(/no hay reembolso/);
    expect(en.confirmStep.cancellationNote).toContain(
      "up to 24 hours before the session",
    );
    expect(en.confirmStep.cancellationNote).toMatch(/we refund/);
    expect(en.confirmStep.cancellationNote).toMatch(/there is no refund/);
  });
});
