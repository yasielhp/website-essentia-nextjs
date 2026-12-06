import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import esBooking from "../../../messages/es/booking.json";
import enBooking from "../../../messages/en/booking.json";
import esNav from "../../../messages/es/nav.json";
import enNav from "../../../messages/en/nav.json";
import { bookableServices } from "@/data/services-data";
import {
  SERVICE_NAMES,
  serviceIdOfTitle,
  serviceLocaleOf,
  serviceNameIn,
} from "./service-name";

/** The nine ids of `service_settings` (read from the live database, 2026-12-06). */
const SETTINGS_TITLES: Record<string, string> = {
  "breathing-sessions": "Breathing Sessions",
  "contrast-therapy": "Contrast Therapy",
  "facial-therapies": "Therapeutic Facials",
  "functional-well-being": "Functional Well-being",
  "hyperbaric-chambers": "Hyperbaric Chambers",
  "intravenous-therapy": "Intravenous Therapy",
  "manual-therapies": "Manual Therapies",
  "red-light-therapy": "Red Light Therapy",
  "regenerative-medicine": "Regenerative Medicine",
};

describe("SERVICE_NAMES", () => {
  test("is the dashboard's `services` in each language, key for key", () => {
    const esNames = Object.fromEntries(
      Object.entries(SERVICE_NAMES).map(([id, n]) => [id, n.es]),
    );
    const enNames = Object.fromEntries(
      Object.entries(SERVICE_NAMES).map(([id, n]) => [id, n.en]),
    );
    expect(esNames).toEqual(es.services);
    expect(enNames).toEqual(en.services);
  });

  test("covers every bookable service and every service of the settings", () => {
    for (const { id } of bookableServices) {
      expect(Object.hasOwn(SERVICE_NAMES, id)).toBe(true);
    }
    for (const id of Object.keys(SETTINGS_TITLES)) {
      expect(Object.hasOwn(SERVICE_NAMES, id)).toBe(true);
    }
  });
});

describe("serviceNameIn", () => {
  test("a known id gives that service's name in the reader's language", () => {
    expect(
      serviceNameIn("es", {
        id: "manual-therapies",
        title: "Manual Therapies",
      }),
    ).toBe("Terapias manuales");
    expect(serviceNameIn("en", { id: "manual-therapies" })).toBe(
      "Manual Therapies",
    );
    expect(serviceNameIn("es", { id: "facial-therapies" })).toBe(
      "Faciales terapéuticos",
    );
    expect(serviceNameIn("es", { id: "functional-well-being" })).toBe(
      "Bienestar funcional",
    );
  });

  test("the id wins over whatever title is stored", () => {
    expect(
      serviceNameIn("es", { id: "facial-therapies", title: "Something else" }),
    ).toBe("Faciales terapéuticos");
  });

  test("with no id, a known stored title is translated", () => {
    expect(serviceNameIn("es", { title: "Manual Therapies" })).toBe(
      "Terapias manuales",
    );
    expect(serviceNameIn("es", { title: "Therapeutic Facials" })).toBe(
      "Faciales terapéuticos",
    );
    expect(serviceNameIn("en", { title: "Terapias manuales" })).toBe(
      "Manual Therapies",
    );
    expect(
      serviceNameIn("es", { id: null, title: " manual   therapies " }),
    ).toBe("Terapias manuales");
  });

  test("an unknown id falls back to the title", () => {
    expect(serviceNameIn("es", { id: "nope", title: "Manual Therapies" })).toBe(
      "Terapias manuales",
    );
    expect(serviceNameIn("es", { id: "nope", title: "Masaje a medida" })).toBe(
      "Masaje a medida",
    );
  });

  test("a title nobody declares passes through unchanged", () => {
    for (const text of ["Masaje a medida", "Custom thing — 60'", "Reiki"]) {
      expect(serviceNameIn("es", { title: text })).toBe(text);
      expect(serviceNameIn("en", { title: text })).toBe(text);
    }
  });

  test("no title: the id as it is; neither: empty", () => {
    expect(serviceNameIn("es", { id: "mystery-service" })).toBe(
      "mystery-service",
    );
    expect(serviceNameIn("es", { id: null, title: null })).toBe("");
    expect(serviceNameIn("en", {})).toBe("");
    expect(serviceNameIn("es", { title: "   " })).toBe("");
  });

  test("an id that is a property of every object is not a service", () => {
    expect(serviceNameIn("es", { id: "constructor" })).toBe("constructor");
    expect(serviceNameIn("es", { id: "__proto__", title: "Reiki" })).toBe(
      "Reiki",
    );
  });
});

describe("serviceIdOfTitle", () => {
  test("every name in either language finds its service", () => {
    for (const [id, names] of Object.entries(SERVICE_NAMES)) {
      expect(serviceIdOfTitle(names.es)).toBe(id);
      expect(serviceIdOfTitle(names.en)).toBe(id);
    }
  });

  test("every title of the settings and of the bookable services", () => {
    for (const [id, title] of Object.entries(SETTINGS_TITLES)) {
      expect(serviceIdOfTitle(title)).toBe(id);
    }
    for (const { id, title } of bookableServices) {
      expect(serviceIdOfTitle(title)).toBe(id);
    }
  });

  test("the public copy's names, capitalised or not", () => {
    for (const booking of [esBooking, enBooking]) {
      for (const [id, entry] of Object.entries(
        booking.serviceStep.services as Record<string, { title: string }>,
      )) {
        expect(serviceIdOfTitle(entry.title)).toBe(id);
      }
    }
    const navIds: Record<string, string> = {
      manualTherapies: "manual-therapies",
      thermalContrast: "contrast-therapy",
      breathingSessions: "breathing-sessions",
      redLightTherapy: "red-light-therapy",
      facialTherapies: "facial-therapies",
      functionalWellbeing: "functional-well-being",
      regenerativeMedicine: "regenerative-medicine",
      intravenousTherapy: "intravenous-therapy",
      hyperbaricChambers: "hyperbaric-chambers",
    };
    for (const nav of [esNav, enNav]) {
      const items = {
        ...nav.items.wellness,
        ...nav.items.medicine,
      } as Record<string, string>;
      const cards = nav.cards as Record<string, { title: string }>;
      for (const [key, id] of Object.entries(navIds)) {
        expect(serviceIdOfTitle(items[key])).toBe(id);
        expect(serviceIdOfTitle(cards[key]?.title)).toBe(id);
      }
    }
  });

  test("case, accents, spaces and dashes do not matter, in both directions", () => {
    expect(serviceIdOfTitle("TERAPIAS MANUALES")).toBe("manual-therapies");
    expect(serviceIdOfTitle("faciales terapeuticos")).toBe("facial-therapies");
    expect(serviceIdOfTitle("Camaras Hiperbaricas")).toBe(
      "hyperbaric-chambers",
    );
    expect(serviceIdOfTitle("functional wellbeing")).toBe(
      "functional-well-being",
    );
    expect(serviceIdOfTitle("Terapia Intravenosa")).toBe("intravenous-therapy");
    expect(serviceNameIn("en", { title: "Terapia Intravenosa" })).toBe(
      "IV Therapy",
    );
    expect(serviceNameIn("es", { title: "Intravenous Therapy" })).toBe(
      "Terapia IV",
    );
  });

  test("unknown text, nothing and non-strings name no service", () => {
    expect(serviceIdOfTitle("Reiki")).toBeNull();
    expect(serviceIdOfTitle("")).toBeNull();
    expect(serviceIdOfTitle(null)).toBeNull();
    expect(serviceIdOfTitle(undefined)).toBeNull();
  });
});

describe("serviceLocaleOf", () => {
  test("only `es` is Spanish", () => {
    expect(serviceLocaleOf("es")).toBe("es");
    expect(serviceLocaleOf("en")).toBe("en");
    expect(serviceLocaleOf("fr")).toBe("en");
    expect(serviceLocaleOf(null)).toBe("en");
  });
});

describe("the module", () => {
  test("imports nothing (it runs in the browser too)", () => {
    const source = readFileSync(
      join(import.meta.dir, "service-name.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/^import /m);
  });
});
