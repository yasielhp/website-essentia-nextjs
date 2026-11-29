import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";

/**
 * The copy of the final review of the administrator's screens, as the owner's
 * team wrote it: held word for word in both languages, so a later edit of the
 * files cannot change what a person reads without a test saying so.
 */

const get = (root: unknown, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      root,
    );

const COPY: [string, string, string][] = [
  [
    "settings.welcomeWindow.intro",
    "La ventana que sale a quien entra en la web. Puede anunciar un cupón, y su botón lleva a reservar o a la dirección que elijas.",
    "The window shown to people who enter the website. It can announce a coupon, and its button leads to booking or to the address you choose.",
  ],
  [
    "settings.welcomeWindow.coupon.noneHelp",
    "Sin cupón, la ventana solo anuncia: su botón lleva a la dirección que pongas o, si no pones ninguna, a reservar.",
    "With no coupon, the window only announces: its button leads to the address you enter or, if you enter none, to booking.",
  ],
  [
    "settings.welcomeWindow.coupon.conditionsHelp",
    "El botón guarda el código para el paso de pago, lleve a donde lleve; el descuento se aplica al pagar. Si el cupón tiene condiciones (clientas nuevas, suscritas a la newsletter), dilo en el texto: se comprueban al pagar, cuando ya hay correo.",
    "The button keeps the code for the payment step wherever it leads; the discount is applied at payment. If the coupon has conditions (new clients, newsletter subscribers), say so in the text: they are checked at payment, once there is an email address.",
  ],
  [
    "settings.welcomeWindow.coupon.help",
    "Si el cupón está desactivado, aún no ha empezado, ha caducado o no le quedan usos, la ventana no sale.",
    "If the coupon is switched off, has not started, has expired or has no uses left, the window does not show.",
  ],
  [
    "settings.welcomeWindow.text.url.help",
    "Vacío: el botón lleva a reservar. Para otra página de esta web, copia la dirección de la barra del navegador sin el dominio (por ejemplo /es/bienestar). Para otra web, la dirección completa (https://…), que se abre en una pestaña nueva. Si la ventana anuncia un cupón, el código se guarda igualmente para el paso de pago.",
    "Empty: the button leads to booking. For another page of this website, copy the address from the browser bar without the domain (for example /wellness). For another website, the full address (https://…), which opens in a new tab. If the window announces a coupon, the code is kept for the payment step either way.",
  ],
  ["settings.welcomeWindow.languageName.es", "español", "Spanish"],
  ["settings.welcomeWindow.languageName.en", "inglés", "English"],
  [
    "coupons.scope.description",
    "Un servicio completo incluye todos sus tratamientos, también los que añadas más adelante. También puedes elegir tratamientos sueltos.",
    "A whole service includes all its treatments, including any you add later. You can also pick single treatments.",
  ],
  [
    "coupons.limits.endsPassed",
    "La fecha «Hasta» ya ha pasado: el cupón no funcionará.",
    "The “Until” date has passed: the coupon will not work.",
  ],
  ["coupons.list.expired", "Caducado", "Expired"],
  ["coupons.list.notStarted", "Aún no empieza", "Not started"],
  [
    "coupons.validation.endBeforeStart",
    "La fecha «Hasta» no puede ser anterior a «Desde».",
    "The “Until” date cannot be before the “From” date.",
  ],
  [
    "settings.welcomeWindow.validation.endBeforeStart",
    "La fecha «Hasta» no puede ser anterior a «Desde».",
    "The “Until” date cannot be before the “From” date.",
  ],
  [
    "coupons.whoPicker.noSegments",
    "Todavía no hay segmentos. Puedes crearlos en <link>Campañas › Segmentos</link>.",
    "There are no segments yet. You can create them in <link>Campaigns › Segments</link>.",
  ],
  [
    "coupons.validation.neverApplies",
    "El cupón no se aplicaría a nada: en los tratamientos que cubre dejaría menos de 1 € por pagar, o están desactivados o sin precio.",
    "The coupon would apply to nothing: on the treatments it covers it would leave less than €1 to pay, or they are switched off or have no price.",
  ],
  [
    "coupons.limits.activeHintSaved",
    "Se guarda al momento, sin pulsar Guardar. Si está activo, funciona en las reservas nuevas; para dejar de ofrecerlo, desactívalo (no se borra).",
    "Saved at once, no need to press Save. While active it works for new bookings; to stop offering it, switch it off (it is never deleted).",
  ],
  [
    "coupons.switch.offBody",
    "Dejará de funcionar en las reservas nuevas. Si alguien ya lo eligió y aún no ha pagado, al ir a pagar se le avisa de que ya no vale.",
    "It will stop working for new bookings. If someone already chose it and has not paid yet, she is told it no longer applies when she goes to pay.",
  ],
  ["coupons.scope.tierOff", "Inactivo", "Inactive"],
  [
    "coupons.scope.unknownServiceGone",
    "Servicio retirado",
    "Service withdrawn",
  ],
  ["coupons.uses.notCounted", "No cuenta como uso", "Not counted as a use"],
  [
    "coupons.chips.unreadable",
    "Condiciones dañadas: nadie puede usarlo",
    "Damaged conditions: nobody can use it",
  ],
  [
    "bookings.coupon.line",
    "Cupón {code} · precio sin cupón {list} · descuento −{discount} · total con cupón {total} · {status}",
    "Coupon {code} · price without coupon {list} · discount −{discount} · total with coupon {total} · {status}",
  ],
  [
    "bookings.coupon.cancelled",
    "(reserva cancelada: este uso ya no cuenta)",
    "(booking cancelled: this use no longer counts)",
  ],
  [
    "coupons.whoPicker.choiceHelp.conditions",
    "Solo clientas nuevas, solo suscritas a la newsletter, o las dos cosas.",
    "New clients only, newsletter subscribers only, or both.",
  ],
  [
    "settings.welcomeWindow.preview.note",
    "Así se verá en la web, en el idioma elegido arriba. Es solo una vista previa: no se puede pulsar.",
    "This is how it will look on the website, in the language chosen above. It is only a preview: it cannot be pressed.",
  ],
  ["coupons.list.percent", "{value} %", "{value}%"],
  ["coupons.summary.percent", "{value} % de descuento", "{value}% off"],
  [
    "bookings.edit.couponNote",
    "Esta reserva usó el cupón {code}: si cambias el tipo de sesión o el lugar, el precio pasa a ser el de la lista, sin el descuento.",
    "This booking used coupon {code}: if you change the session type or the place, the price becomes the list price, without the discount.",
  ],
  [
    "coupons.summary.scopeNone",
    "sin elegir a qué se aplica",
    "(nothing chosen yet)",
  ],
  ["coupons.uses.columns.status", "Estado de la reserva", "Booking status"],
  [
    "coupons.whoPicker.segmentHelp",
    "«Nunca ha reservado» solo cuenta reservas confirmadas o completadas, no las pendientes de pago.",
    "“Never booked” counts only confirmed or completed bookings, not those still waiting for payment.",
  ],
];

describe("the copy of the final review, word for word", () => {
  test.each(COPY)("%s", (path, spanish, english) => {
    expect(get(es, path)).toBe(spanish);
    expect(get(en, path)).toBe(english);
  });

  test("the English overpayment help says only this part of the payment was extra", () => {
    expect(en.bookings.detail.refund.owedOverpaidHelp).toContain(
      "only this part of the payment was extra",
    );
  });

  test("the warning that repeated 'no coupon' is gone, in both languages", () => {
    expect("noCoupon" in es.settings.welcomeWindow.warnings).toBe(false);
    expect("noCoupon" in en.settings.welcomeWindow.warnings).toBe(false);
  });

  test("the welcome window's sentences no longer use the endonyms of the common words", () => {
    for (const file of [
      "app/(dashboard)/dashboard/settings/welcome-window/_components/promo-form.tsx",
      "app/(dashboard)/dashboard/settings/welcome-window-card.tsx",
    ]) {
      const source = readFileSync(
        join(import.meta.dir, "../../..", file),
        "utf8",
      );
      expect(source).not.toContain('tCommon("spanish")');
      expect(source).not.toContain('tCommon("english")');
    }
  });

  test("the picture of the window says its discount with the site's own words, in the language of the text on screen", () => {
    const source = readFileSync(
      join(
        import.meta.dir,
        "../../(dashboard)/dashboard/settings/welcome-window/_components/promo-preview.tsx",
      ),
      "utf8",
    );
    expect(source).toContain("messages/es/common.json");
    expect(source).toContain("messages/en/common.json");
    expect(source).toContain("messages: COMMON[language]");
    expect(source).toContain('namespace: "promoModal"');
    // not the dashboard's language
    expect(source).not.toContain("useDashboardLocale");
  });
});
