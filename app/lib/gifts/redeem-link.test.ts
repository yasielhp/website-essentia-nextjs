import { describe, expect, test } from "bun:test";
import { giftCodeFromHash, giftRedeemUrl, readGiftCode } from "./redeem-link";

const card = {
  siteUrl: "https://www.essentiawellnessclub.com",
  serviceId: "manual-therapies",
  treatment: "Espira",
  code: "ESS-ABCDEFGH",
};

describe("the emailed card's link", () => {
  test("opens the booking page of her language, with the service and the treatment to be read and the code where no server sees it", () => {
    expect(giftRedeemUrl({ ...card, locale: "es" })).toBe(
      "https://www.essentiawellnessclub.com/es/reserva?service=manual-therapies&treatment=espira#gift=ESS-ABCDEFGH",
    );
    const en = new URL(giftRedeemUrl({ ...card, locale: "en" }));
    expect(en.pathname).toBe("/booking");
    expect(en.search).not.toContain("ESS-");
    expect(giftCodeFromHash(en.hash)).toBe("ESS-ABCDEFGH");
  });

  test("a treatment the site does not know leaves the service alone", () => {
    expect(
      new URL(
        giftRedeemUrl({ ...card, treatment: "Otra cosa", locale: "es" }),
      ).searchParams.has("treatment"),
    ).toBe(false);
  });

  test("a code is read as it is typed, and nothing else is one", () => {
    expect(readGiftCode("  ess-abcd efgh ")).toBe("ESS-ABCDEFGH");
    for (const text of ["", null, "BIENVENIDA10", "ESS-", "ESS-ABCDEFG!"]) {
      expect(readGiftCode(text)).toBeNull();
    }
    expect(giftCodeFromHash("#seccion")).toBeNull();
    expect(giftCodeFromHash("")).toBeNull();
  });
});
