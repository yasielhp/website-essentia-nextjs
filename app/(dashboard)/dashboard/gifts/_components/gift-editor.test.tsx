import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GROUP_ORDER } from "@/components/sections/gifts/catalog-model";
import es from "../../../../../messages/es/dashboard.json";
import { GIFT_COPY } from "../_lib/copy";

/**
 * «Nueva tarjeta regalo» as the owner asked for it (2026-12-25): as wide as
 * the other pages, and step by step as «Nueva reserva».
 */
const source = readFileSync(join(import.meta.dir, "gift-editor.tsx"), "utf8");

describe("the page to make a gift card", () => {
  test("takes the whole width, as the other pages of the dashboard", () => {
    expect(source).not.toMatch(/\bmax-w-/);
  });

  test("folds what is answered into the same line as a new booking", () => {
    expect(source).toContain("bookings/new/completed-row");
    expect(source.match(/<StepCard\b/g)).toHaveLength(5);
  });

  test("chooses the service in the same selector as a new booking", () => {
    expect(source).toContain("<ServicePicker");
    expect(GIFT_COPY.es.form.sections.treatment).toBe("Servicio");
    expect(GIFT_COPY.es.form.treatmentPlaceholder).toBe(
      es.bookings.form.servicePicker.placeholder,
    );
    // Every group a treatment can be in has its heading.
    for (const group of GROUP_ORDER) {
      expect(GIFT_COPY.es.form.groups[group]).not.toBe("");
    }
  });

  test("the card is made from the last step only: before it, sending goes to the next one", () => {
    expect(source).toMatch(
      /if \(open < LAST\) next\(\);\s*else void submit\(\);/,
    );
    expect(source.match(/\bsubmit\(\)/g)).toHaveLength(2);
  });

  test("its selects start empty, and the card is not made until they are picked", () => {
    for (const setter of ["setDelivery", "setLanguage", "setMethod"]) {
      expect(source).toMatch(
        new RegExp(`${setter}\\] = useState<[^(]+>\\(\\s*""`),
      );
    }
    // Each step refuses its own, and the last button refuses them all.
    expect(source).toContain("else if (refuseEmpty(open, open)) return;");
    expect(source).toContain("if (refuseEmpty(LAST) || !method) {");
    expect(GIFT_COPY.es.selectOption).toBe(es.common.selectOption);
    expect(GIFT_COPY.es.selectRequired).toBe(es.common.selectRequired);
  });
});
