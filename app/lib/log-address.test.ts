import { describe, expect, test } from "bun:test";
import { maskAddress, withoutAddress } from "./log-address";

/** How a log line may name an address: never in full. */

describe("an address in a log", () => {
  test.each([
    ["ana@example.test", "a***@example.test"],
    ["a@example.test", "***@example.test"],
    ["Ána+1@gmail.com", "Á***@gmail.com"],
    ["not an address", "***"],
    ["@example.test", "***"],
    ["ana@", "***"],
    ["", "***"],
  ])("%s is %s", (address, masked) => {
    expect(maskAddress(address)).toBe(masked);
  });

  test("a provider's words lose the address wherever they quote it, in any case, and keep the rest", () => {
    expect(
      withoutAddress(
        "ANA@EXAMPLE.TEST is invalid (ana@example.test)",
        "ana@example.test",
      ),
    ).toBe("a***@example.test is invalid (a***@example.test)");
    // An address with the characters a pattern treats specially is matched as text.
    expect(withoutAddress("x a.b+c@d.e y", "a.b+c@d.e")).toBe("x a***@d.e y");
    expect(withoutAddress("axb+c@d.e", "a.b+c@d.e")).toBe("axb+c@d.e");
    expect(withoutAddress("nothing here", "")).toBe("nothing here");
  });
});
