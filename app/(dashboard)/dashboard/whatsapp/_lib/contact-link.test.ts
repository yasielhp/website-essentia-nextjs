import { describe, expect, test } from "bun:test";
import { contactLinkHref } from "./contact-link";

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

describe("where the link on a contact's page goes", () => {
  test("to her conversation, opened", () => {
    expect(contactLinkHref({ ok: true, value: { conversationId: ID } })).toBe(
      `/dashboard/whatsapp?c=${ID}`,
    );
  });

  test("nowhere when she has none, while it is not known, and for any failure or refusal", () => {
    expect(
      contactLinkHref({ ok: true, value: { conversationId: null } }),
    ).toBeNull();
    expect(contactLinkHref(null)).toBeNull();
    for (const error of [
      "forbidden",
      "unauthenticated",
      "failed",
      "timeout",
      "network",
      "not_found",
      "invalid",
    ] as const) {
      expect(contactLinkHref({ ok: false, error })).toBeNull();
    }
  });

  test("an id that is not shaped like one is no conversation", () => {
    expect(
      contactLinkHref({ ok: true, value: { conversationId: "not-an-id" } }),
    ).toBeNull();
    expect(
      contactLinkHref({
        ok: true,
        value: { conversationId: `${ID}"><script>` },
      }),
    ).toBeNull();
  });
});
