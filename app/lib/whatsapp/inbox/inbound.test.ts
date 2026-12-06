import { describe, expect, test } from "bun:test";
import {
  UNSUPPORTED_BODY,
  readInboundMessage,
  readInboundMessages,
  type InboundMessage,
} from "@/lib/whatsapp/inbox/inbound";
import { MESSAGE_BODY_MAX, MEDIA_KINDS } from "@/lib/whatsapp/inbox/types";

const chars = (...codes: number[]) => String.fromCodePoint(...codes);
const NUL = chars(0);
const FROM = "34600112233";
const PHONE = "+34600112233";
const WAMID = "wamid.HBgLMzQ2MDAxMTIyMzMVAgASGBQzQTAx";

/** A message as Meta sends it, with the rest of its fields over `extra`. */
function message(type: string, extra: Record<string, unknown> = {}) {
  return { from: FROM, id: WAMID, timestamp: "1796644800", type, ...extra };
}

const CONTACTS = [{ profile: { name: "Ana López" }, wa_id: FROM }];

/** Reads with the profile names above, or with `contacts` when it is given (even as undefined). */
function read(raw: unknown, ...contacts: [] | [unknown]): InboundMessage {
  const result = readInboundMessage(
    raw,
    contacts.length ? contacts[0] : CONTACTS,
  );
  if (!result) throw new Error("the message was not read");
  return result;
}

describe("a text message", () => {
  test("is read whole, with who sent it, her profile name and when", () => {
    expect(
      readInboundMessage(
        message("text", { text: { body: "Hola, ¿hay hueco el lunes?" } }),
        CONTACTS,
      ),
    ).toEqual({
      providerId: WAMID,
      phone: PHONE,
      profileName: "Ana López",
      kind: "text",
      rawType: "text",
      body: "Hola, ¿hay hueco el lunes?",
      media: null,
      replyToProviderId: null,
      sentAt: "2026-12-07T12:00:00.000Z",
    });
  });

  test("keeps its line breaks and drops the characters a database or a screen would choke on", () => {
    const body = `uno\r\ndos${NUL}${chars(0x202e)}\n\n\n\n\ntres`;
    expect(read(message("text", { text: { body } })).body).toBe(
      "uno\ndos\n\n\ntres",
    );
  });

  test("is cut at 4096 characters, by code points", () => {
    const smiles = chars(0x1f600).repeat(MESSAGE_BODY_MAX + 10);
    const result = read(message("text", { text: { body: smiles } }));
    expect(Array.from(result.body ?? "")).toHaveLength(MESSAGE_BODY_MAX);
    // `encodeURIComponent` throws on a lone surrogate.
    expect(() => encodeURIComponent(result.body ?? "")).not.toThrow();
  });

  test("with no text is not a text message", () => {
    for (const text of [
      undefined,
      null,
      {},
      { body: "" },
      { body: "  \n " },
      { body: 7 },
      "hola",
    ]) {
      const result = read(message("text", { text }));
      expect(result.kind).toBe("unsupported");
      expect(result.body).toBe(UNSUPPORTED_BODY);
    }
  });

  test("a reply carries the id of the message it answers", () => {
    const result = read(
      message("text", {
        text: { body: "sí" },
        context: { from: "34928000000", id: "wamid.QUOTED" },
      }),
    );
    expect(result.replyToProviderId).toBe("wamid.QUOTED");
  });
});

describe("a message with a file", () => {
  test("an image: its caption is the body, its id the way to fetch it", () => {
    const result = read(
      message("image", {
        image: {
          id: "1234567890",
          mime_type: "image/jpeg",
          sha256: "Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE=",
          caption: "La entrada de ayer",
        },
      }),
    );
    expect(result.kind).toBe("image");
    expect(result.body).toBe("La entrada de ayer");
    expect(result.media).toEqual({
      metaMediaId: "1234567890",
      mime: "image/jpeg",
      sha256: "Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE=",
      filename: null,
    });
  });

  test("a voice note is an audio, without parameters on its type", () => {
    const result = read(
      message("audio", {
        audio: { id: "A1", mime_type: "audio/ogg; codecs=opus", voice: true },
      }),
    );
    expect(result.kind).toBe("audio");
    expect(result.body).toBeNull();
    expect(result.media?.mime).toBe("audio/ogg");
  });

  test("a type called voice is read as audio too", () => {
    const result = read(
      message("voice", { voice: { id: "V1", mime_type: "audio/ogg" } }),
    );
    expect(result.kind).toBe("audio");
    expect(result.media?.metaMediaId).toBe("V1");
  });

  test("a video, a sticker and a document", () => {
    expect(
      read(
        message("video", {
          video: { id: "V", mime_type: "video/mp4", caption: "mira" },
        }),
      ),
    ).toMatchObject({ kind: "video", body: "mira" });
    expect(
      read(
        message("sticker", {
          sticker: { id: "S", mime_type: "image/webp", animated: false },
        }),
      ),
    ).toMatchObject({ kind: "sticker", body: null });
    const document = read(
      message("document", {
        document: {
          id: "D",
          mime_type: "application/pdf",
          filename: "informe.pdf",
          caption: "mi informe",
        },
      }),
    );
    expect(document).toMatchObject({ kind: "document", body: "mi informe" });
    expect(document.media?.filename).toBe("informe.pdf");
  });

  test("a file name is a name: no folder, no control or direction characters, never empty", () => {
    const named = (filename: unknown) =>
      read(message("document", { document: { id: "D", filename } })).media
        ?.filename;
    expect(named("../../etc/passwd")).toBe("passwd");
    expect(named("C:\\Users\\Ana\\nota.docx")).toBe("nota.docx");
    expect(named(`fa${chars(0x202e)}cture${NUL}.pdf`)).toBe("facture.pdf");
    for (const empty of ["", "   ", "..", ".", "/", "a/", 12, null, {}]) {
      expect(named(empty) ?? null).toBeNull();
    }
    expect(named("x".repeat(1000))?.length).toBe(255);
  });

  test("only the document keeps a file name", () => {
    const result = read(
      message("image", { image: { id: "I", filename: "a.jpg" } }),
    );
    expect(result.media?.filename).toBeNull();
  });

  test("what Meta says about the type and the hash is checked, not copied", () => {
    const media = (image: Record<string, unknown>) =>
      read(message("image", { image: { id: "I", ...image } })).media;
    expect(media({ mime_type: "IMAGE/PNG" })?.mime).toBe("image/png");
    for (const mime of [
      "",
      "image",
      "../x",
      "image/<script>",
      "a b/c",
      12,
      null,
      "x/".padEnd(300, "y"),
    ]) {
      expect(media({ mime_type: mime })?.mime).toBeNull();
    }
    for (const sha256 of [
      "short",
      "has space has space!",
      12,
      null,
      "x".repeat(500),
    ]) {
      expect(media({ sha256 })?.sha256).toBeNull();
    }
  });

  test("a file whose id cannot be asked for is not a file message", () => {
    for (const id of [
      undefined,
      null,
      "",
      12,
      {},
      "../me",
      "a/b",
      "a b",
      "x".repeat(129),
      "1?fields=all",
      "1\n2",
    ]) {
      const result = read(message("image", { image: { id, caption: "mira" } }));
      expect(result.kind).toBe("unsupported");
      expect(result.media).toBeNull();
      // Its caption is still what she wrote.
      expect(result.body).toBe("mira");
    }
    const bare = read(message("audio", { audio: {} }));
    expect(bare).toMatchObject({
      kind: "unsupported",
      media: null,
      body: UNSUPPORTED_BODY,
    });
    expect(read(message("image")).kind).toBe("unsupported");
  });

  test("the kinds that carry a file are exactly the ones that come out with one", () => {
    const samples = [
      message("text", { text: { body: "a" } }),
      message("image", { image: { id: "1" } }),
      message("audio", { audio: { id: "1" } }),
      message("video", { video: { id: "1" } }),
      message("document", { document: { id: "1" } }),
      message("sticker", { sticker: { id: "1" } }),
      message("image", { image: {} }),
      message("location", { location: { latitude: 1, longitude: 2 } }),
      message("contacts", { contacts: [] }),
      message("reaction", { reaction: { emoji: "x" } }),
      message("button", { button: { text: "a" } }),
      message("interactive", {}),
      message("order", {}),
      message("whatever", {}),
    ];
    for (const sample of samples) {
      const result = read(sample);
      expect(result.media !== null).toBe(
        (MEDIA_KINDS as readonly string[]).includes(result.kind),
      );
    }
  });
});

describe("the other kinds", () => {
  test("a location: its name, address and coordinates as text", () => {
    expect(
      read(
        message("location", {
          location: {
            latitude: 28.4636,
            longitude: -16.2518,
            name: "Essentia",
            address: "Rambla de Santa Cruz, 83",
          },
        }),
      ),
    ).toMatchObject({
      kind: "location",
      body: "Essentia · Rambla de Santa Cruz, 83 (28.4636, -16.2518)",
    });
    expect(
      read(
        message("location", {
          location: { latitude: 28.5, longitude: -16.25 },
        }),
      ).body,
    ).toBe("28.5, -16.25");
    expect(
      read(message("location", { location: { name: "Solo nombre" } })).body,
    ).toBe("Solo nombre");
  });

  test("a location with nothing usable is unsupported, and coordinates out of range are dropped", () => {
    expect(read(message("location", { location: {} })).kind).toBe(
      "unsupported",
    );
    expect(read(message("location")).kind).toBe("unsupported");
    expect(
      read(
        message("location", {
          location: { latitude: 999, longitude: 0, name: "X" },
        }),
      ).body,
    ).toBe("X");
  });

  test("shared contacts: the names only, never the numbers or addresses on the card", () => {
    const result = read(
      message("contacts", {
        contacts: [
          {
            name: { formatted_name: "Pedro Gil" },
            phones: [{ phone: "+34 600 99 88 77" }],
            emails: [{ email: "pedro@example.test" }],
          },
          { name: { first_name: "Luisa", last_name: "Mora" } },
          { name: {} },
          "nope",
          null,
        ],
      }),
    );
    expect(result.kind).toBe("contacts");
    expect(result.body).toBe("Pedro Gil, Luisa Mora");
    expect(JSON.stringify(result)).not.toContain("600 99");
    expect(JSON.stringify(result)).not.toContain("pedro@");
    expect(read(message("contacts", { contacts: "x" })).body).toBeNull();
  });

  test("a reaction: the emoji is the body, the message it is for is what it answers", () => {
    const thumbs = chars(0x1f44d);
    expect(
      read(
        message("reaction", {
          reaction: { message_id: "wamid.TARGET", emoji: thumbs },
        }),
      ),
    ).toMatchObject({
      kind: "reaction",
      body: thumbs,
      replyToProviderId: "wamid.TARGET",
    });
    // A removed reaction has no emoji.
    expect(
      read(message("reaction", { reaction: { message_id: "wamid.TARGET" } })),
    ).toMatchObject({ kind: "reaction", body: null });
  });

  test("a template button's text, and an interactive reply's title", () => {
    expect(
      read(
        message("button", {
          button: { text: "Confirmar", payload: "CONFIRM" },
        }),
      ),
    ).toMatchObject({ kind: "button", body: "Confirmar" });
    expect(
      read(message("button", { button: { payload: "CONFIRM" } })).body,
    ).toBe("CONFIRM");
    expect(
      read(
        message("interactive", {
          interactive: {
            type: "button_reply",
            button_reply: { id: "b1", title: "Sí" },
          },
        }),
      ),
    ).toMatchObject({ kind: "interactive", body: "Sí" });
    expect(
      read(
        message("interactive", {
          interactive: {
            type: "list_reply",
            list_reply: { id: "l1", title: "Lunes", description: "9:00" },
          },
        }),
      ),
    ).toMatchObject({ kind: "interactive", body: "Lunes" });
    expect(
      read(message("interactive", { interactive: { type: "nfm_reply" } })),
    ).toMatchObject({
      kind: "interactive",
      body: null,
    });
  });
});

describe("what the inbox cannot show", () => {
  test("an order, a system notice, Meta's own unsupported and a type nobody knows are all `unsupported` with a fixed body", () => {
    const secret = "do not copy this";
    for (const type of [
      "order",
      "system",
      "unsupported",
      "ephemeral",
      "future_thing",
      "",
      "constructor",
      "__proto__",
      "hasOwnProperty",
    ]) {
      const result = read(
        message(type, {
          order: { text: secret, product_items: [{ x: secret }] },
          system: { body: secret },
          errors: [{ code: 131051, title: secret }],
        }),
      );
      expect(result.kind).toBe("unsupported");
      expect(result.body).toBe(UNSUPPORTED_BODY);
      expect(result.media).toBeNull();
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  test("the type Meta sent is kept for the log, reduced to something harmless", () => {
    expect(read(message("order")).rawType).toBe("order");
    expect(read(message("a b<script>")).rawType).toBe("abscript");
    expect(read(message("x".repeat(100))).rawType).toHaveLength(32);
    expect(read(message("")).rawType).toBe("unknown");
    expect(read({ from: FROM, id: WAMID }).rawType).toBe("unknown");
  });
});

describe("a message that cannot be stored", () => {
  test("has no id to make a repeated delivery harmless, or no number to file it under", () => {
    const text = { text: { body: "hola" } };
    for (const bad of [
      { ...message("text", text), id: undefined },
      { ...message("text", text), id: "" },
      { ...message("text", text), id: 12 },
      { ...message("text", text), id: { toString: () => "x" } },
      { ...message("text", text), id: "has space" },
      { ...message("text", text), id: "x".repeat(513) },
      { ...message("text", text), id: `wamid.${NUL}` },
      { ...message("text", text), from: undefined },
      { ...message("text", text), from: "" },
      { ...message("text", text), from: "no digits" },
      { ...message("text", text), from: 34600112233 },
      { ...message("text", text), from: "1234567" },
      { ...message("text", text), from: "1".repeat(16) },
      { ...message("text", text), from: null },
    ]) {
      expect(readInboundMessage(bad, CONTACTS)).toBeNull();
    }
  });

  test("a number written with a plus, spaces or dashes is still her number; a nine-digit one is not given a country", () => {
    const text = { text: { body: "hola" } };
    expect(
      read({ ...message("text", text), from: "+34 600-112-233" }).phone,
    ).toBe(PHONE);
    // Meta's `from` is always international: nine digits are a whole number.
    expect(read({ ...message("text", text), from: "612345678" }).phone).toBe(
      "+612345678",
    );
  });

  test("whatever else it is given, it is nothing and nothing is thrown", () => {
    for (const raw of [
      undefined,
      null,
      0,
      1,
      "",
      "text",
      true,
      [],
      [{}],
      () => 1,
      Symbol("x"),
      BigInt(10),
      {},
    ]) {
      expect(readInboundMessage(raw as unknown, CONTACTS)).toBeNull();
    }
  });

  test("hostile shapes inside a message are read as what they are", () => {
    const hostile: unknown[] = [
      message("text", { text: ["hola"] }),
      message("text", { text: { body: { toString: () => "x" } } }),
      message("image", { image: [] }),
      message("image", { image: "x" }),
      message("image", { image: { id: ["1"] } }),
      message("location", { location: [] }),
      message("contacts", { contacts: { 0: {} } }),
      message("contacts", { contacts: [[[]]] }),
      message("reaction", { reaction: "x" }),
      message("button", { button: 5 }),
      message("interactive", { interactive: { button_reply: [] } }),
      message("text", { text: { body: "x" }, context: "nope" }),
      message("text", { text: { body: "x" }, context: { id: { a: 1 } } }),
      message("text", { text: { body: "x" }, timestamp: { a: 1 } }),
      message("text", { text: { body: "x" }, timestamp: [] }),
    ];
    for (const raw of hostile) {
      expect(() => readInboundMessage(raw, CONTACTS)).not.toThrow();
      const result = readInboundMessage(raw, CONTACTS);
      expect(result).not.toBeNull();
      expect(JSON.stringify(result)).toBeDefined();
    }
  });

  test("a body that throws when it is read costs the message and nothing else", () => {
    const trap = {
      from: FROM,
      get id(): string {
        throw new Error("boom");
      },
    };
    expect(() => readInboundMessage(trap, CONTACTS)).not.toThrow();
    expect(readInboundMessage(trap, CONTACTS)).toBeNull();
  });
});

describe("the reply, the time and the profile name", () => {
  test("an id that is not a plain id is not a reply", () => {
    for (const id of ["has space", "", 5, null, "x".repeat(513), `a${NUL}b`]) {
      const result = read(
        message("text", { text: { body: "x" }, context: { id } }),
      );
      expect(result.replyToProviderId).toBeNull();
    }
  });

  test("Meta's seconds become an ISO instant; an absent or absurd one is null, never `now`", () => {
    const at = (timestamp: unknown) =>
      read(message("text", { text: { body: "x" }, timestamp })).sentAt;
    expect(at("1796644800")).toBe("2026-12-07T12:00:00.000Z");
    expect(at(1796644800)).toBe("2026-12-07T12:00:00.000Z");
    for (const bad of [
      undefined,
      null,
      "",
      "abc",
      "0",
      "-5",
      0,
      -1,
      NaN,
      Infinity,
      "99999999999999",
      5e12,
    ]) {
      expect(at(bad)).toBeNull();
    }
  });

  test("the profile name is the one of the contact whose wa_id is hers", () => {
    const body = message("text", { text: { body: "x" } });
    const contacts = [
      { profile: { name: "Otra Persona" }, wa_id: "34999888777" },
      { profile: { name: "Ana López" }, wa_id: FROM },
    ];
    expect(read(body, contacts).profileName).toBe("Ana López");
    // wa_id may be written with a plus or spaces.
    expect(
      read(body, [{ profile: { name: "Ana" }, wa_id: "+34 600 112 233" }])
        .profileName,
    ).toBe("Ana");
  });

  test("with no wa_id at all and a single contact, it is hers; otherwise nobody's", () => {
    const body = message("text", { text: { body: "x" } });
    expect(read(body, [{ profile: { name: "Ana" } }]).profileName).toBe("Ana");
    expect(
      read(body, [{ profile: { name: "Ana" } }, { profile: { name: "Eva" } }])
        .profileName,
    ).toBeNull();
    expect(
      read(body, [{ profile: { name: "Otra" }, wa_id: "34999888777" }])
        .profileName,
    ).toBeNull();
    for (const contacts of [
      undefined,
      null,
      "x",
      {},
      [],
      [null],
      [{}],
      [{ profile: "Ana", wa_id: FROM }],
      [{ profile: { name: 5 }, wa_id: FROM }],
    ]) {
      expect(read(body, contacts).profileName).toBeNull();
    }
  });

  test("the profile name is one scrubbed line of at most 100 characters", () => {
    const body = message("text", { text: { body: "x" } });
    const name = (raw: string) =>
      read(body, [{ profile: { name: raw }, wa_id: FROM }]).profileName;
    expect(name(`  Ana${NUL}\n  López${chars(0x202e)} `)).toBe("Ana López");
    expect(name("x".repeat(500))).toHaveLength(100);
    expect(name(`${chars(0x200b)}`)).toBeNull();
  });
});

describe("a whole change", () => {
  test("reads every message with the profile names beside it, and skips what cannot be stored", () => {
    const value = {
      messaging_product: "whatsapp",
      contacts: [
        { profile: { name: "Ana" }, wa_id: "34600112233" },
        { profile: { name: "Eva" }, wa_id: "34600445566" },
      ],
      messages: [
        {
          from: "34600112233",
          id: "wamid.A",
          timestamp: "1796644800",
          type: "text",
          text: { body: "uno" },
        },
        {
          from: "34600445566",
          id: "wamid.B",
          timestamp: "1796644801",
          type: "text",
          text: { body: "dos" },
        },
        { from: "34600445566", type: "text", text: { body: "sin id" } },
        "basura",
        null,
      ],
    };
    const result = readInboundMessages(value);
    expect(result.map((m) => [m.providerId, m.profileName, m.body])).toEqual([
      ["wamid.A", "Ana", "uno"],
      ["wamid.B", "Eva", "dos"],
    ]);
  });

  test("a change with no messages, or that is not an object, has none", () => {
    for (const value of [
      undefined,
      null,
      "x",
      5,
      [],
      {},
      { messages: "x" },
      { messages: {} },
      { statuses: [{}] },
    ]) {
      expect(readInboundMessages(value)).toEqual([]);
    }
  });
});
