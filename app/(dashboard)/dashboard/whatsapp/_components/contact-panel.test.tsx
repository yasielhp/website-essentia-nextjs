import { describe, expect, test } from "bun:test";
import type { ContactPanelLoad } from "../_lib/use-contact-panel";
import { ContactPanel } from "./contact-panel";
import { hasAttribute, render, tagsOf, textOf } from "./test-render";

/**
 * The contact panel, drawn to markup: who she is in our records, what she has
 * agreed to, her next session, and the way to her page. A number nobody owns
 * says so.
 */

const CONTACT_ID = "7c1f2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const linked = {
  contact: { id: CONTACT_ID, name: "Ana Pérez" },
  phone: "+34600112233",
  displayName: "Ana Pérez",
};
const unlinked = {
  contact: null,
  phone: "+34600112233",
  displayName: "+34600112233",
};

const ready = (over: Record<string, unknown> = {}): ContactPanelLoad => ({
  status: "ready",
  panel: {
    id: CONTACT_ID,
    name: "Ana Pérez",
    email: "ana@example.test",
    phone: "600112233",
    language: "es",
    gender: "female",
    birthdate: "1990-03-14",
    consents: { appointments: "on", marketing: "off", stoppedAt: null },
    next: {
      id: "b1",
      date: "2026-12-12",
      time: "10:00",
      serviceId: "manual-therapies",
      serviceTitle: "Manual therapies",
      startsAt: 0,
    },
    payable: [],
    ...over,
  },
});

const view = (
  conversation: Parameters<typeof ContactPanel>[0]["conversation"],
  load: ContactPanelLoad,
  locale: "es" | "en" = "es",
) =>
  render(
    <ContactPanel
      conversation={conversation}
      load={load}
      onRetry={() => {}}
      locale={locale}
    />,
    locale,
  );

describe("a number no contact owns", () => {
  test("says so, keeps the number, and has no link to a page that does not exist", () => {
    const html = view(unlinked, { status: "idle" });
    expect(textOf(html)).toContain("no está enlazado a ningún contacto");
    expect(textOf(html)).toContain("+34600112233");
    expect(tagsOf(html).has("a")).toBe(false);
  });
});

describe("a linked contact", () => {
  test("her consents, her next session and the way to her page", () => {
    const html = view(linked, ready());
    const text = textOf(html);
    expect(text).toContain("Avisos de cita Sí");
    expect(text).toContain("Novedades y ofertas No");
    expect(text).toContain("Baja por WhatsApp No");
    expect(text).toContain("Terapias manuales");
    expect(text).toContain("10:00");
    expect(text).toContain("ana@example.test");
    expect(html).toContain(`href="/dashboard/contacts/${CONTACT_ID}"`);
    expect(text).toContain("Abrir la ficha del contacto");
  });

  test("her details card: name and number first, then email, language, gender and date of birth", () => {
    const html = view(linked, ready());
    const text = textOf(html);
    for (const line of [
      "Nombre Ana Pérez",
      "Teléfono +34600112233",
      "Correo ana@example.test",
      "Idioma Español",
      "Género Mujer",
      "Fecha de nacimiento 14 mar 1990",
    ]) {
      expect(text).toContain(line);
    }
    expect(text.indexOf("Nombre")).toBeLessThan(text.indexOf("Teléfono"));
    expect(text.indexOf("Fecha de nacimiento")).toBeLessThan(
      text.indexOf("Consentimientos"),
    );
    const english = textOf(view(linked, ready(), "en"));
    expect(english).toContain("Language Spanish");
    expect(english).toContain("Gender Woman");
    expect(english).toContain("Date of birth 14 Mar 1990");
  });

  test("what the record does not have is a dash, not a blank or a guess", () => {
    const text = textOf(
      view(
        linked,
        ready({ language: null, gender: null, birthdate: null, email: null }),
      ),
    );
    for (const label of ["Correo", "Idioma", "Género", "Fecha de nacimiento"]) {
      expect(text).toContain(`${label} —`);
    }
  });

  test("a number with no contact: the name WhatsApp gave and the number, and nothing invented", () => {
    const text = textOf(
      view({ ...unlinked, displayName: "Marta" }, { status: "idle" }),
    );
    expect(text).toContain("Nombre Marta");
    expect(text).toContain("Teléfono +34600112233");
    expect(text).not.toContain("Idioma");
  });

  test("it is drawn as cards, each with its heading: her details, her consents, her next session", () => {
    const html = view(linked, ready());
    const headings = [...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map(
      (m) => m[1],
    );
    expect(headings).toEqual(["Datos", "Consentimientos", "Próxima cita"]);
    // A yes is green and a no is grey: read before a word is.
    expect(html).toMatch(/bg-green-100 text-green-800[^>]*>Sí</);
    expect(html).toMatch(/bg-sand-100 text-petroleum-500[^>]*>No</);
    // In English too.
    expect(
      [...view(linked, ready(), "en").matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map(
        (m) => m[1],
      ),
    ).toEqual(["Details", "Consents", "Next session"]);
  });

  test("a client who sent her BAJA is said to have, with the date, and both uses blocked", () => {
    const html = view(
      linked,
      ready({
        consents: {
          appointments: "blocked",
          marketing: "opted_out",
          stoppedAt: "2026-12-05T08:00:00+00:00",
        },
      }),
    );
    const text = textOf(html);
    expect(text).toContain("Avisos de cita Bloqueado por su baja");
    expect(text).toContain("Novedades y ofertas Bloqueado por su baja");
    expect(text).toContain("Se dio de baja el");
    expect(text).toContain("dic");
  });

  test("a half-given consent is said as it is", () => {
    expect(
      textOf(
        view(
          linked,
          ready({
            consents: {
              appointments: "off",
              marketing: "email_only",
              stoppedAt: null,
            },
          }),
        ),
      ),
    ).toContain("Solo por correo");
    expect(
      textOf(
        view(
          linked,
          ready({
            consents: {
              appointments: "off",
              marketing: "whatsapp_only",
              stoppedAt: null,
            },
          }),
        ),
      ),
    ).toContain("Solo por WhatsApp");
  });

  test("no next session says so; one with no hour shows the day alone", () => {
    expect(textOf(view(linked, ready({ next: null })))).toContain(
      "Sin citas próximas",
    );
    const noHour = ready({
      next: {
        id: "b1",
        date: "2026-12-12",
        time: null,
        serviceId: null,
        serviceTitle: "Custom",
        startsAt: 0,
      },
    });
    expect(textOf(view(linked, noHour))).toContain("Custom");
  });

  test("the same in English", () => {
    const text = textOf(view(linked, ready(), "en"));
    expect(text).toContain("Appointment notices Yes");
    expect(text).toContain("Next session");
    expect(text).toContain("Manual Therapies");
  });

  test("a stranger's text in the record is text", () => {
    const html = view(
      linked,
      ready({ email: `<img src=x onerror=alert(1)>@x.test` }),
    );
    expect(tagsOf(html).has("img")).toBe(false);
    expect(hasAttribute(html, "onerror")).toBe(false);
  });
});

describe("while it loads and when it cannot", () => {
  test("loading says so and still gives the way to her page", () => {
    const html = view(linked, { status: "loading" });
    expect(textOf(html)).toContain("Cargando la ficha");
    expect(html).toContain(`href="/dashboard/contacts/${CONTACT_ID}"`);
  });

  test("a failure says so with a way to try again, and invents no consent", () => {
    const html = view(linked, { status: "failed" });
    expect(html).toContain('role="alert"');
    expect(textOf(html)).toContain("No se ha podido cargar la ficha");
    expect(textOf(html)).toContain("Reintentar");
    expect(textOf(html)).not.toContain("Avisos de cita");
  });
});
