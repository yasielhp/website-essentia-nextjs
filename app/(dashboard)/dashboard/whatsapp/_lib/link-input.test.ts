import { describe, expect, test } from "bun:test";
import { draftWithLink, linkToInsert } from "./link-input";

describe("the address of a link", () => {
  test("an address as it is typed goes as it is; one with no scheme gets https", () => {
    expect(
      linkToInsert("https://www.essentiawellnessclub.com/es/reserva"),
    ).toBe("https://www.essentiawellnessclub.com/es/reserva");
    expect(linkToInsert("  essentiawellnessclub.com/es  ")).toBe(
      "https://essentiawellnessclub.com/es",
    );
    expect(linkToInsert("http://ejemplo.es")).toBe("http://ejemplo.es");
  });

  test("what is not a web address is refused", () => {
    for (const bad of [
      "",
      "   ",
      "hola",
      "una frase con espacios.com",
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "mailto:ana@ejemplo.es",
      "ftp://ejemplo.es/archivo",
      "https://usuario:clave@ejemplo.es",
      "https://localhost",
      "https://ejemplo.",
      `https://ejemplo.es/${"a".repeat(2000)}`,
    ]) {
      expect({ bad, link: linkToInsert(bad) }).toEqual({ bad, link: null });
    }
  });
});

describe("the draft with a link", () => {
  test("an empty draft is the address; a text keeps its words and the address goes on a new line", () => {
    expect(draftWithLink("", "https://a.es")).toBe("https://a.es");
    expect(draftWithLink("  \n", "https://a.es")).toBe("https://a.es");
    expect(draftWithLink("Reserva aquí:", "https://a.es")).toBe(
      "Reserva aquí:\nhttps://a.es",
    );
    expect(draftWithLink("Reserva aquí: ", "https://a.es")).toBe(
      "Reserva aquí: https://a.es",
    );
  });
});
