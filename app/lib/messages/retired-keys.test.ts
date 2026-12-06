import { describe, expect, it } from "bun:test";
import type { EmailDoc } from "@/types/campaign";
import { LEGACY_TEMPLATES, MESSAGE_CATALOG, MESSAGE_KEYS } from "./catalog";
import { blockNode, titleNodeFrom } from "./email-doc";
import { messageListRows } from "./list-rows";
import { parseMessageRoute } from "./message-route";
import { readRows } from "./rows";
import { validateMessageTemplate } from "./schema";
import type { MessageCatalogEntry } from "./types";

/**
 * A message the catalogue no longer knows may still have rows in
 * `message_templates`: the request-received email was retired on 2026-12-06
 * (nothing is written to the client before her payment arrives), and the rows
 * the centre saved for it were left in the live database. Every reader goes
 * by the catalogue, so such a row is ignored, never an error: not read into
 * the Settings list, not given a page, not saved again. This is the one place
 * the old key is written out, so that it is pinned by its own name.
 */
const RETIRED = "booking_received";

const doc = (...content: EmailDoc[]): EmailDoc => ({ type: "doc", content });

/** A row as the dashboard saved one for it: a whole email, title and blocks. */
const storedRow = (over: Record<string, unknown> = {}) => ({
  key: RETIRED,
  channel: "email",
  locale: "es",
  enabled: true,
  subject: "Hemos recibido tu solicitud, {{first_name}}",
  preheader: null,
  title: null,
  doc: doc(
    titleNodeFrom("Hola {{first_name}}"),
    { type: "paragraph", content: [{ type: "text", text: "Gracias." }] },
    blockNode("details_card"),
    blockNode("payment_note"),
    blockNode("cancel_link"),
  ),
  whatsapp_template_id: null,
  whatsapp_params: [],
  updated_at: "2026-11-30T10:00:00Z",
  ...over,
});

describe("a message the catalogue no longer knows", () => {
  it("is not in the catalogue, nor in the map of the code it replaced", () => {
    expect((MESSAGE_KEYS as readonly string[]).includes(RETIRED)).toBe(false);
    expect(Object.keys(MESSAGE_CATALOG)).not.toContain(RETIRED);
    expect(Object.keys(LEGACY_TEMPLATES)).not.toContain(RETIRED);
  });

  it("its stored rows are left out when the saved messages are read, in either language and channel", () => {
    const kept = storedRow({ key: "booking_confirmed", subject: "Mío" });
    const out = readRows([
      storedRow(),
      storedRow({ locale: "en", subject: "We got your request" }),
      storedRow({ enabled: false }),
      storedRow({ channel: "whatsapp", whatsapp_template_id: "t-1" }),
      kept,
    ]);
    expect(out.map((r) => r.key)).toEqual(["booking_confirmed"]);
  });

  it("the list in Settings draws no row for it, and the other messages read as they did", () => {
    const catalog = MESSAGE_KEYS.map((key) => ({
      key,
    })) as unknown as MessageCatalogEntry[];
    // What the list receives once the rows are read: the retired one is gone.
    const rows = readRows([storedRow(), storedRow({ enabled: false })]);
    const list = messageListRows(rows, catalog, []);
    expect(list.some((r) => (r.key as string) === RETIRED)).toBe(false);
    expect(list).toEqual(messageListRows([], catalog, []));
  });

  it("its old page has no address: the route answers no page", () => {
    for (const channel of ["email", "whatsapp"]) {
      for (const locale of ["es", "en"]) {
        expect(parseMessageRoute(channel, RETIRED, locale)).toEqual({
          ok: false,
        });
      }
    }
  });

  it("a save of it is refused as a key outside the catalogue", () => {
    const out = validateMessageTemplate({
      key: RETIRED,
      channel: "email",
      locale: "es",
      subject: "Hola",
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.fieldErrors).toMatchObject({ key: "invalidInput" });
  });
});
