import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPathname } from "../../../i18n/navigation";
import {
  mustReloadWithoutScripts,
  thirdPartyScriptsAllowed,
} from "./third-party-scripts";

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

  test("refuses the payment link page, whose address carries a live token, in both languages", () => {
    for (const path of [
      "/booking/pay/abc~def",
      "/en/booking/pay/abc~def",
      "/es/reserva/pagar/abc~def",
      "/reserva/pagar/abc~def",
      "/booking/pay",
      "/es/reserva/pagar",
    ]) {
      expect(thirdPartyScriptsAllowed(path)).toBe(false);
    }
  });

  test("refuses the gifts page, whose form and preview hold the recipient's name and the dedication, in both languages and on every sub-path", () => {
    for (const path of [
      "/gifts",
      "/en/gifts",
      "/gifts/anything",
      "/es/regalos",
      "/regalos",
      "/es/regalos/algo",
      // The page's own addresses, as the routing spells them.
      getPathname({ locale: "en", href: "/gifts" }),
      getPathname({ locale: "es", href: "/gifts" }),
    ]) {
      expect(thirdPartyScriptsAllowed(path)).toBe(false);
    }
  });

  test("a client-side navigation into a page without scripts, with the scripts running, loads it afresh; nothing else does", () => {
    expect(mustReloadWithoutScripts(true, "/es/regalos")).toBe(true);
    expect(mustReloadWithoutScripts(true, "/gifts")).toBe(true);
    expect(mustReloadWithoutScripts(true, "/es/consentimiento/abc")).toBe(true);
    // No script was loaded: nothing to get rid of.
    expect(mustReloadWithoutScripts(false, "/es/regalos")).toBe(false);
    // A page where the scripts may run.
    expect(mustReloadWithoutScripts(true, "/es/reserva")).toBe(false);
    expect(mustReloadWithoutScripts(true, null)).toBe(false);
  });

  test("the consent manager asks it on every navigation and reloads the page when it says so", () => {
    const source = readFileSync(join(import.meta.dir, "provider.tsx"), "utf8");
    expect(source).toMatch(
      /useEffect\(\(\) => \{\s*if \(mustReloadWithoutScripts\(scriptsLoaded, pathname\)\) \{\s*window\.location\.reload\(\);/,
    );
    expect(source).toContain("[scriptsLoaded, pathname]");
  });

  test("allows the rest of the public site", () => {
    for (const path of [
      "/",
      "/es",
      "/es/reserva",
      "/booking",
      "/booking/confirmation",
      "/booking/cancel",
      "/booking/payment-info",
      "/es/reserva/cancelar",
      "/es/reserva/pagos",
      "/cookies",
      "/es/privacy",
      "/blog/consent-and-wellness",
      "/consenting-adults",
      "/giftshop",
      "/blog/regalos-de-navidad",
    ]) {
      expect(thirdPartyScriptsAllowed(path)).toBe(true);
    }
  });

  test("allows when the path is unknown", () => {
    expect(thirdPartyScriptsAllowed(null)).toBe(true);
  });
});
