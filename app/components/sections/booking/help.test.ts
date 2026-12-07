import { describe, expect, test } from "bun:test";
import { WHATSAPP_NUMBER } from "@/constants/contact";
import { buildSteps } from "@/utils/calendar-helpers";
import { HELP_STEP_IDS, helpHref, helpStepOf } from "./help";

/**
 * What the help button decides: the step it names and the address it opens.
 * How it is drawn is `help-button.test.tsx`; where it is mounted,
 * `help-wiring.test.ts`.
 */
describe("the step the help button names", () => {
  test("is one of the form's own steps, and they cannot drift: the list is the form's", () => {
    expect([...HELP_STEP_IDS]).toEqual(buildSteps().map((s) => s.id));
    expect([...HELP_STEP_IDS]).toEqual([
      "service",
      "duration",
      "details",
      "datetime",
      "confirm",
    ]);
  });

  test("every step of the form is itself", () => {
    for (const id of HELP_STEP_IDS) expect(helpStepOf(id)).toBe(id);
  });

  test("an id the form does not have is the first step, never an error", () => {
    for (const odd of ["", "payment", "CONFIRM", "__proto__", "constructor"]) {
      expect(`${odd}: ${helpStepOf(odd)}`).toBe(`${odd}: service`);
    }
  });
});

describe("the address the help button opens", () => {
  test("is the centre's WhatsApp, with the message after ?text=", () => {
    const href = helpHref("Hola") as string;
    expect(href).toBe(`https://wa.me/${WHATSAPP_NUMBER}?text=Hola`);
    expect(href).toBe("https://wa.me/34711510031?text=Hola");
  });

  test("carries the message whole, whatever it has in it", () => {
    const message = 'Estoy en el paso «Fecha & hora». ¿Y ahora? #1 "ok"';
    const href = helpHref(message) as string;
    expect(new URL(href).searchParams.get("text")).toBe(message);
  });
});
