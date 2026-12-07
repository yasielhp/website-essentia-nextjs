import { describe, expect, test } from "bun:test";
import { ConversationLink, ConversationLinkView } from "./conversation-link";
import { render, textOf } from "./test-render";

/** The link on a contact's page: there when she has a conversation, nothing at all otherwise. */

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

describe("the link to her conversation", () => {
  test("with an address it is a link, worded in either language", () => {
    const es = render(
      <ConversationLinkView href={`/dashboard/whatsapp?c=${ID}`} />,
    );
    expect(es).toContain(`href="/dashboard/whatsapp?c=${ID}"`);
    expect(textOf(es)).toContain("Abrir su conversación de WhatsApp");
    expect(textOf(render(<ConversationLinkView href="/x" />, "en"))).toContain(
      "Open her WhatsApp conversation",
    );
  });

  test("with none it draws nothing: no placeholder, no message", () => {
    expect(render(<ConversationLinkView href={null} />)).toBe("");
  });

  test("before the route has answered it draws nothing either", () => {
    expect(render(<ConversationLink contactId={ID} />)).toBe("");
  });
});
