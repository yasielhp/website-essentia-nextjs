import { describe, expect, test } from "bun:test";
import { INBOX_PATH, inboxHref, parseSelected } from "./selection";

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

describe("the conversation named by the address", () => {
  test("an id is read, in lower case", () => {
    expect(parseSelected(ID)).toBe(ID);
    expect(parseSelected(ID.toUpperCase())).toBe(ID);
  });

  test("anything that is not shaped like one is nobody", () => {
    for (const value of [
      null,
      undefined,
      "",
      "nope",
      `${ID}x`,
      `${ID}&q=1`,
      `../${ID}`,
      "1;drop table",
      ` ${ID}`,
    ]) {
      expect(parseSelected(value)).toBeNull();
    }
  });

  test("the address of the inbox, with or without a conversation open", () => {
    expect(INBOX_PATH).toBe("/dashboard/whatsapp");
    expect(inboxHref()).toBe("/dashboard/whatsapp");
    expect(inboxHref(null)).toBe("/dashboard/whatsapp");
    expect(inboxHref(ID)).toBe(`/dashboard/whatsapp?c=${ID}`);
    // A value that is not an id never goes into an address.
    expect(inboxHref("x&y=1")).toBe("/dashboard/whatsapp");
  });
});
