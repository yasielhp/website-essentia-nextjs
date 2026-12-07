import { describe, expect, test } from "bun:test";
import { WHATSAPP_NUMBER } from "@/constants/contact";
import { whatsappDigits, whatsappLink } from "./whatsapp-link";

describe("the centre's WhatsApp number", () => {
  test("is +34 711 51 00 31, written once, as digits only", () => {
    expect(WHATSAPP_NUMBER).toBe("34711510031");
    expect(WHATSAPP_NUMBER).toMatch(/^[1-9][0-9]{7,14}$/);
  });

  test("makes a link of its own", () => {
    expect(whatsappLink(WHATSAPP_NUMBER)).toBe("https://wa.me/34711510031");
  });
});

describe("whatsappDigits", () => {
  test("a number as people write it becomes digits, with no plus and no 00", () => {
    expect(whatsappDigits("+34 711 51 00 31")).toBe("34711510031");
    expect(whatsappDigits("0034 711-51-00-31")).toBe("34711510031");
    expect(whatsappDigits("+34 (711) 510.031")).toBe("34711510031");
    expect(whatsappDigits("34711510031")).toBe("34711510031");
  });

  test("what cannot be a number is null: letters, too short, too long, a leading zero, nothing", () => {
    for (const bad of [
      "",
      "   ",
      "abc",
      "34 711 51 00 3x",
      "1234567",
      "1234567890123456",
      "0711510031",
      "+",
      "wa.me/34711510031",
    ]) {
      expect(`${bad}: ${whatsappDigits(bad)}`).toBe(`${bad}: null`);
    }
  });
});

describe("whatsappLink", () => {
  test("is wa.me and the digits, no plus, with the message after ?text=", () => {
    const link = whatsappLink("34711510031", "Hola");
    expect(link).toBe("https://wa.me/34711510031?text=Hola");
    expect(link).not.toContain("wa.me/+");
  });

  test("the exact encoding of a message with the characters that break links", () => {
    expect(whatsappLink("34711510031", "Hola, ¿qué tal?")).toBe(
      "https://wa.me/34711510031?text=Hola%2C%20%C2%BFqu%C3%A9%20tal%3F",
    );
  });

  test("¿ ? & # é % + / = quotes and a line break come back as they went in", () => {
    const message =
      'Paso «Fecha & hora» ¿ok? #1 é 100% a+b/c=d "x"\nsegunda línea';
    const link = whatsappLink("34711510031", message) as string;
    const url = new URL(link);
    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe("/34711510031");
    expect(url.searchParams.get("text")).toBe(message);
    // One query parameter, and nothing of the message leaked into the fragment.
    expect([...url.searchParams.keys()]).toEqual(["text"]);
    expect(url.hash).toBe("");
    expect(link.includes(" ")).toBe(false);
    expect(link.includes("\n")).toBe(false);
  });

  test("the message is trimmed; one with nothing in it makes a link with no text", () => {
    expect(whatsappLink("34711510031", "  Hola  \n")).toBe(
      "https://wa.me/34711510031?text=Hola",
    );
    expect(whatsappLink("34711510031", "   \n ")).toBe(
      "https://wa.me/34711510031",
    );
    expect(whatsappLink("34711510031", "")).toBe("https://wa.me/34711510031");
  });

  test("a number written with a plus or spaces still gives the plain form", () => {
    expect(whatsappLink("+34 711 51 00 31", "Hola")).toBe(
      "https://wa.me/34711510031?text=Hola",
    );
  });

  test("a number that cannot be one gives no link at all", () => {
    expect(whatsappLink("", "Hola")).toBeNull();
    expect(whatsappLink("not a number", "Hola")).toBeNull();
    expect(whatsappLink("+0", "Hola")).toBeNull();
  });

  test("a lone half of a character pair neither throws nor reaches the link", () => {
    const link = whatsappLink("34711510031", "a\uD800b\uDC00c") as string;
    expect(new URL(link).searchParams.get("text")).toBe("abc");
    // A real pair (an emoji) is kept whole.
    const pair = whatsappLink("34711510031", "ok 🙂") as string;
    expect(new URL(pair).searchParams.get("text")).toBe("ok 🙂");
  });
});
