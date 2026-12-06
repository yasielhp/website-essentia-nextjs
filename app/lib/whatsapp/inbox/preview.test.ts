import { describe, expect, test } from "bun:test";
import { kindLabel, messagePreview } from "@/lib/whatsapp/inbox/preview";
import {
  MESSAGE_KINDS,
  PREVIEW_MAX,
  type MessageKind,
} from "@/lib/whatsapp/inbox/types";

const chars = (...codes: number[]) => String.fromCodePoint(...codes);
const points = (text: string) => Array.from(text).length;

describe("the text of a message", () => {
  test("is the preview as it is", () => {
    expect(messagePreview("text", "Hola, ¿tenéis hueco el lunes?")).toBe(
      "Hola, ¿tenéis hueco el lunes?",
    );
  });

  test("on one line: breaks, tabs and runs of spaces become single spaces", () => {
    expect(messagePreview("text", "  Hola\n\nbuenas\t tardes   ")).toBe(
      "Hola buenas tardes",
    );
  });

  test("with no control, direction or invisible characters", () => {
    const dirty = `a${chars(0)}b${chars(0x202e)}c${chars(0x200b)}d${chars(7)}`;
    expect(messagePreview("text", dirty)).toBe("abcd");
  });

  test("is never markup that the preview builds, and what it was sent is kept as the text it is", () => {
    // It is drawn as text; nothing here escapes or strips angle brackets.
    expect(messagePreview("text", "<b>hola</b> <3")).toBe("<b>hola</b> <3");
  });
});

describe("a message with a file or another kind of content", () => {
  test("leads with the kind, then the caption", () => {
    expect(messagePreview("image", "la entrada")).toBe("Foto: la entrada");
    expect(messagePreview("document", "factura.pdf")).toBe(
      "Documento: factura.pdf",
    );
    expect(messagePreview("reaction", chars(0x1f44d))).toBe(
      `Reacción: ${chars(0x1f44d)}`,
    );
    expect(
      messagePreview("location", "Plaza del Príncipe (28.46, -16.25)"),
    ).toBe("Ubicación: Plaza del Príncipe (28.46, -16.25)");
  });

  test("with no caption is the name of the kind", () => {
    expect(messagePreview("image", null)).toBe("Foto");
    expect(messagePreview("audio", undefined)).toBe("Audio");
    expect(messagePreview("video", "")).toBe("Vídeo");
    expect(messagePreview("sticker", "   ")).toBe("Sticker");
    expect(messagePreview("unsupported", null)).toBe("Mensaje no compatible");
  });

  test("a button's or a template's text is its words, with no label", () => {
    expect(messagePreview("button", "Confirmar")).toBe("Confirmar");
    expect(messagePreview("interactive", "Sí")).toBe("Sí");
    expect(
      messagePreview("template", "Hola Ana, recordatorio de tu cita"),
    ).toBe("Hola Ana, recordatorio de tu cita");
  });

  test("every kind has a name in both languages and a line even with no text", () => {
    for (const kind of MESSAGE_KINDS) {
      expect(kindLabel(kind, "es").length).toBeGreaterThan(0);
      expect(kindLabel(kind, "en").length).toBeGreaterThan(0);
      expect(messagePreview(kind, null).length).toBeGreaterThan(0);
      expect(messagePreview(kind, null, "en")).toBe(kindLabel(kind, "en"));
    }
  });

  test("in English when asked", () => {
    expect(messagePreview("image", "the ticket", "en")).toBe(
      "Photo: the ticket",
    );
    expect(messagePreview("unsupported", null, "en")).toBe(
      "Unsupported message",
    );
  });

  test("a kind that does not exist is still a line", () => {
    expect(kindLabel("hologram" as MessageKind)).toBe("Mensaje no compatible");
    expect(messagePreview("hologram" as MessageKind, null)).toBe(
      "Mensaje no compatible",
    );
  });
});

describe("the limit of 200 characters", () => {
  test("a text that fits is left whole", () => {
    const text = "a".repeat(PREVIEW_MAX);
    expect(messagePreview("text", text)).toBe(text);
  });

  test("a longer one is cut to 200 with an ellipsis", () => {
    const result = messagePreview("text", "a".repeat(PREVIEW_MAX + 1));
    expect(points(result)).toBe(PREVIEW_MAX);
    expect(result.endsWith("…")).toBe(true);
    expect(result).toBe(`${"a".repeat(PREVIEW_MAX - 1)}…`);
  });

  test("the label counts: a caption that fits alone can be cut behind its kind", () => {
    const result = messagePreview("image", "b".repeat(PREVIEW_MAX));
    expect(points(result)).toBe(PREVIEW_MAX);
    expect(result.startsWith("Foto: bbb")).toBe(true);
    expect(result.endsWith("…")).toBe(true);
  });

  test("counts code points, never cuts an emoji in two, and a huge text is fine", () => {
    const smiles = chars(0x1f600).repeat(500);
    const result = messagePreview("text", smiles);
    expect(points(result)).toBe(PREVIEW_MAX);
    expect(result.slice(0, -1)).toBe(chars(0x1f600).repeat(PREVIEW_MAX - 1));
    // The same on a megabyte.
    expect(points(messagePreview("text", "x".repeat(1_000_000)))).toBe(
      PREVIEW_MAX,
    );
  });
});

describe("whatever it is given", () => {
  test("never throws and is never empty or over the limit", () => {
    const bodies: unknown[] = [
      null,
      undefined,
      12,
      {},
      [],
      "x".repeat(10_000),
      chars(0xd83d),
    ];
    for (const kind of MESSAGE_KINDS) {
      for (const body of bodies) {
        const line = messagePreview(kind, body as string | null);
        expect(line.length).toBeGreaterThan(0);
        expect(points(line)).toBeLessThanOrEqual(PREVIEW_MAX);
        expect(line).not.toContain("\n");
      }
    }
  });
});
