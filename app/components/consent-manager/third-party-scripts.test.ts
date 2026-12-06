import { describe, expect, test } from "bun:test";
import { thirdPartyScriptsAllowed } from "./third-party-scripts";

describe("thirdPartyScriptsAllowed", () => {
  test("refuses the informed consent page, in both languages and with or without the token", () => {
    for (const path of [
      "/consent/abc123",
      "/consent",
      "/en/consent/abc123",
      "/es/consentimiento/abc123",
      "/consentimiento/abc123",
      "/es/consentimiento",
    ]) {
      expect(thirdPartyScriptsAllowed(path)).toBe(false);
    }
  });

  test("allows the rest of the public site", () => {
    for (const path of [
      "/",
      "/es",
      "/es/reserva",
      "/booking",
      "/cookies",
      "/es/privacy",
      "/blog/consent-and-wellness",
      "/consenting-adults",
    ]) {
      expect(thirdPartyScriptsAllowed(path)).toBe(true);
    }
  });

  test("allows when the path is unknown", () => {
    expect(thirdPartyScriptsAllowed(null)).toBe(true);
  });
});
