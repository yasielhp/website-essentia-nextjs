import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type {
  MediaSend,
  MediaUpload,
  MediaUploadResult,
  TextSendResult,
} from "@/lib/whatsapp/client";
import { adminHarness, ADMIN_ID } from "./admin-harness";
import { UNCONFIRMED_MARK } from "./delivery";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import { OUTGOING_MAX_BYTES } from "./outgoing-media";

/**
 * A photo or an audio sent from the dashboard, run for real through its door
 * with the session check, the database and the storage replaced, and Meta's
 * two requests fakes that record what they are asked. What matters: the file
 * is judged by its bytes; nothing is kept or uploaded for a file that cannot
 * go or a window that is closed; our copy is kept BEFORE the message is
 * written and the message BEFORE it leaves; a send that did not go leaves no
 * orphan copy; and the send is closed by the same rules as a text.
 */

const harness = adminHarness();
const { state } = harness;
let core: typeof import("./media-send");
let quiet: ReturnType<typeof spyOn> | undefined;
let warned: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const C = uuid(101);
const M = uuid(901);
const PHONE = "+34600112233";

const JPEG = (() => {
  const file = new Uint8Array(300);
  file.set([0xff, 0xd8, 0xff, 0xe0]);
  return file;
})();
const MP3 = (() => {
  const file = new Uint8Array(200);
  file.set([0x49, 0x44, 0x33, 3, 0, 0]);
  return file;
})();
const PDF = new TextEncoder().encode(
  "%PDF-1.7\n% a real document's first bytes",
);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script>");

let tables: { whatsapp_conversations: Row[]; whatsapp_messages: Row[] };

function conversation(over: Row = {}): Row {
  return {
    id: C,
    phone: PHONE,
    contact_id: null,
    profile_name: "Ana",
    status: "open",
    handler: "team",
    last_inbound_at: ago(2 * HOUR),
    last_message_at: ago(2 * HOUR),
    last_message_preview: "¿Tenéis hueco?",
    last_message_direction: "in",
    unread_count: 2,
    unanswered_since: ago(2 * HOUR),
    alerted_at: ago(HOUR),
    created_at: ago(3 * HOUR),
    updated_at: ago(2 * HOUR),
    ...over,
  };
}

/** The bucket, as a fake that keeps what it is handed and what is taken out. */
function bucket(options: { uploadError?: string } = {}) {
  const kept = new Map<string, { type: string; size: number }>();
  const removed: string[] = [];
  const asked: string[] = [];
  state.storage = {
    from: (name: string) => ({
      upload: async (
        path: string,
        file: Blob,
        opts: { contentType?: string; upsert?: boolean },
      ) => {
        asked.push(`${name}:${path}:${opts.contentType}:${opts.upsert}`);
        if (options.uploadError) {
          return { data: null, error: { message: options.uploadError } };
        }
        kept.set(path, { type: file.type, size: file.size });
        return { data: { path }, error: null };
      },
      remove: async (paths: string[]) => {
        for (const path of paths) {
          removed.push(path);
          kept.delete(path);
        }
        return { data: [], error: null };
      },
    }),
  };
  return { kept, removed, asked };
}

function load(conversations: Row[] = [conversation()]) {
  tables = { whatsapp_conversations: conversations, whatsapp_messages: [] };
  state.database = fakeInboxDb(tables, { now: clock }).db;
}

/** Meta's two requests, as fakes that record what they are asked and what was there then. */
function meta(
  answers: {
    upload?: MediaUploadResult;
    send?: TextSendResult;
  } = {},
) {
  const uploads: MediaUpload[] = [];
  const sends: { send: MediaSend; rowsThen: Row[] }[] = [];
  return {
    uploads,
    sends,
    deps: {
      isConfigured: () => true,
      clock,
      newId: () => M,
      upload: async (file: MediaUpload) => {
        uploads.push(file);
        return (
          answers.upload ?? { status: "uploaded" as const, mediaId: "777001" }
        );
      },
      send: async (send: MediaSend) => {
        sends.push({
          send,
          rowsThen: tables.whatsapp_messages.map((row) => ({ ...row })),
        });
        return (
          answers.send ?? { status: "sent" as const, providerId: "wamid.OUT9" }
        );
      },
    },
  };
}

const send = (
  bytes: Uint8Array,
  deps: Parameters<typeof core.sendInboxMediaCore>[2],
  over: {
    caption?: string | null;
    conversationId?: string;
    filename?: string | null;
  } = {},
) =>
  core.sendInboxMediaCore(
    "token",
    {
      conversationId: over.conversationId ?? C,
      bytes,
      caption: over.caption ?? null,
      filename: over.filename ?? null,
    },
    deps,
  );

beforeAll(async () => {
  await harness.install();
  core = await import("./media-send");
});

afterAll(() => harness.restore());

beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  warned?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  warned = spyOn(console, "warn").mockImplementation(() => {});
  load();
});

describe("a photo that goes out", () => {
  test("our copy is kept, Meta takes the file, the message is written as «sending» BEFORE it leaves, then closed as «sent»", async () => {
    const store = bucket();
    const m = meta();
    const result = await send(JPEG, m.deps, { caption: "  Así queda.\n" });

    // Our copy: the conversation's folder, the message's own id, its real type.
    expect(store.asked).toEqual([
      `whatsapp-media:${C}/${M}.jpg:image/jpeg:false`,
    ]);
    expect(store.kept.get(`${C}/${M}.jpg`)).toEqual({
      type: "image/jpeg",
      size: JPEG.byteLength,
    });
    // Meta is handed the same bytes, under the type its bytes say.
    expect(m.uploads).toHaveLength(1);
    expect(m.uploads[0]!.mime).toBe("image/jpeg");
    expect(m.uploads[0]!.bytes.byteLength).toBe(JPEG.byteLength);

    // When the message left, its row was there and still `sending`.
    expect(m.sends).toHaveLength(1);
    expect(m.sends[0]!.send).toEqual({
      to: PHONE,
      kind: "image",
      mediaId: "777001",
      caption: "Así queda.",
      filename: null,
    });
    expect(m.sends[0]!.rowsThen).toHaveLength(1);
    expect(m.sends[0]!.rowsThen[0]).toMatchObject({
      id: M,
      direction: "out",
      author: "team",
      author_user_id: ADMIN_ID,
      kind: "image",
      body: "Así queda.",
      status: "sending",
      media: {
        path: `${C}/${M}.jpg`,
        mime: "image/jpeg",
        size: JPEG.byteLength,
        metaMediaId: "777001",
        state: "stored",
      },
    });

    // Closed with Meta's id, and the conversation is answered.
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "sent",
      provider_id: "wamid.OUT9",
    });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: null,
      alerted_at: null,
      last_message_direction: "out",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message).toMatchObject({
      id: M,
      direction: "out",
      kind: "image",
      text: "Así queda.",
      status: "sent",
      media: { state: "stored", mime: "image/jpeg", size: JPEG.byteLength },
    });
    // The screen is never told where the copy is kept.
    expect(JSON.stringify(result.message)).not.toContain(`${C}/${M}`);
    expect(store.removed).toEqual([]);
  });

  test("an audio goes with no words: what was typed is not sent under it", async () => {
    bucket();
    const m = meta();
    const result = await send(MP3, m.deps, { caption: "esto no va" });
    expect(result.ok).toBe(true);
    expect(m.sends[0]!.send).toEqual({
      to: PHONE,
      kind: "audio",
      mediaId: "777001",
      caption: null,
      filename: null,
    });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      kind: "audio",
      body: null,
      media: { mime: "audio/mpeg", path: `${C}/${M}.mp3` },
    });
  });
});

describe("what never leaves, and leaves nothing behind", () => {
  test.each(["staff", "partner", "client"])(
    "a %s is `forbidden`: nothing is kept, uploaded or written",
    async (role) => {
      const store = bucket();
      const m = meta();
      state.role = role;
      expect(await send(JPEG, m.deps)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(store.asked).toEqual([]);
      expect(m.uploads).toEqual([]);
      expect(tables.whatsapp_messages).toEqual([]);
    },
  );

  test("a file that is not a photo, a PDF or an audio WhatsApp takes is `unsupported`, whatever it is called", async () => {
    const store = bucket();
    const m = meta();
    expect(await send(HTML, m.deps)).toEqual({
      ok: false,
      error: "unsupported",
    });
    expect(store.asked).toEqual([]);
    expect(m.uploads).toEqual([]);
    expect(tables.whatsapp_messages).toEqual([]);
  });

  test("a file over the limit is `too_large`; no bytes at all is `invalid`", async () => {
    const store = bucket();
    const m = meta();
    const heavy = new Uint8Array(OUTGOING_MAX_BYTES + 1);
    heavy.set([0xff, 0xd8, 0xff]);
    expect(await send(heavy, m.deps)).toEqual({
      ok: false,
      error: "too_large",
    });
    expect(await send(new Uint8Array(0), m.deps)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(store.asked).toEqual([]);
    expect(m.uploads).toEqual([]);
  });

  test("words under a photo that are over WhatsApp's limit refuse the send; they are never cut", async () => {
    const store = bucket();
    const m = meta();
    expect(await send(JPEG, m.deps, { caption: "a".repeat(1025) })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(store.asked).toEqual([]);
    expect(m.sends).toEqual([]);
  });

  test("a conversation id that is not one, and one that does not exist", async () => {
    bucket();
    const m = meta();
    expect(await send(JPEG, m.deps, { conversationId: "nope" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await send(JPEG, m.deps, { conversationId: uuid(555) })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(m.uploads).toEqual([]);
  });

  test("WhatsApp not configured: said before anything is read, kept or written", async () => {
    const store = bucket();
    const m = meta();
    expect(await send(JPEG, { ...m.deps, isConfigured: () => false })).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(store.asked).toEqual([]);
    expect(tables.whatsapp_messages).toEqual([]);
  });

  test("a window that is closed, or a client who never wrote: `window_closed`, and the file goes nowhere", async () => {
    for (const lastInbound of [ago(25 * HOUR), null]) {
      load([conversation({ last_inbound_at: lastInbound })]);
      const store = bucket();
      const m = meta();
      expect(await send(JPEG, m.deps)).toEqual({
        ok: false,
        error: "window_closed",
      });
      expect(store.asked).toEqual([]);
      expect(m.uploads).toEqual([]);
      expect(tables.whatsapp_messages).toEqual([]);
    }
  });

  test("our copy cannot be kept: `failed`, Meta is not asked and nothing is written", async () => {
    bucket({ uploadError: "bucket not found" });
    const m = meta();
    expect(await send(JPEG, m.deps)).toEqual({ ok: false, error: "failed" });
    expect(m.uploads).toEqual([]);
    expect(tables.whatsapp_messages).toEqual([]);
  });

  test("Meta does not take the file: `failed`, our copy is taken out again and no message was written", async () => {
    const store = bucket();
    const m = meta({
      upload: { status: "failed", error: "Unsupported file", code: 131053 },
    });
    expect(await send(JPEG, m.deps)).toEqual({ ok: false, error: "failed" });
    expect(store.removed).toEqual([`${C}/${M}.jpg`]);
    expect(store.kept.size).toBe(0);
    expect(m.sends).toEqual([]);
    expect(tables.whatsapp_messages).toEqual([]);
  });
});

describe("a send Meta answered badly about", () => {
  test("a refusal is `failed`: the row says why, the copy stays with it, and the conversation still waits", async () => {
    const store = bucket();
    const m = meta({
      send: { status: "failed", error: "Media upload error", code: 131053 },
    });
    const result = await send(JPEG, m.deps);
    expect(result).toMatchObject({ ok: false, error: "failed" });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "failed",
      error: "131053: Media upload error",
    });
    // The thread shows the failed message with its photo.
    expect(store.removed).toEqual([]);
    expect(tables.whatsapp_conversations[0]!.unanswered_since).not.toBeNull();
  });

  test("no proof that it did not go is `unconfirmed`, marked on the row, and never sent again by itself", async () => {
    bucket();
    const m = meta({
      send: { status: "failed", error: "timeout", ambiguous: true },
    });
    const result = await send(JPEG, m.deps);
    expect(result).toMatchObject({ ok: false, error: "unconfirmed" });
    expect(String(tables.whatsapp_messages[0]!.error)).toContain(
      UNCONFIRMED_MARK,
    );
    expect(m.sends).toHaveLength(1);
  });

  test("the window closed on Meta's side (131047): `window_closed`, with the row failed", async () => {
    bucket();
    const m = meta({
      send: { status: "window_closed", error: "Re-engagement", code: 131047 },
    });
    const result = await send(JPEG, m.deps);
    expect(result).toMatchObject({ ok: false, error: "window_closed" });
    expect(tables.whatsapp_messages[0]).toMatchObject({ status: "failed" });
  });
});

describe("a PDF that goes out", () => {
  test("goes as a document under the file's own name, with its words, and is kept and written like the rest", async () => {
    const store = bucket();
    const m = meta();
    const result = await send(PDF, m.deps, {
      caption: "Las tarifas de enero",
      filename: "Tarifas enero.pdf",
    });
    expect(result.ok).toBe(true);
    expect(m.uploads[0]).toMatchObject({
      mime: "application/pdf",
      filename: "Tarifas enero.pdf",
    });
    expect(m.sends[0]!.send).toEqual({
      to: PHONE,
      kind: "document",
      mediaId: "777001",
      caption: "Las tarifas de enero",
      filename: "Tarifas enero.pdf",
    });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      kind: "document",
      body: "Las tarifas de enero",
      status: "sent",
      media: {
        mime: "application/pdf",
        filename: "Tarifas enero.pdf",
        path: `${C}/${M}.pdf`,
      },
    });
    expect(store.removed).toEqual([]);
    if (result.ok) {
      expect(result.message).toMatchObject({
        kind: "document",
        media: { mime: "application/pdf", filename: "Tarifas enero.pdf" },
      });
    }
  });

  test("its name is cleaned: no folder, nothing odd, always .pdf, and a plain one when there is none", () => {
    const { outgoingFilename } = core;
    expect(outgoingFilename("Tarifas enero.pdf")).toBe("Tarifas enero.pdf");
    expect(outgoingFilename("C:\\Users\\ana\\Mis cosas\\ficha.PDF")).toBe(
      "ficha.pdf",
    );
    expect(outgoingFilename("../../etc/passwd")).toBe("passwd.pdf");
    expect(outgoingFilename("ficha<script>.pdf")).toBe("fichascript.pdf");
    expect(outgoingFilename("  ..  ")).toBe("Documento.pdf");
    expect(outgoingFilename("")).toBe("Documento.pdf");
    expect(outgoingFilename(null)).toBe("Documento.pdf");
    expect(outgoingFilename(42)).toBe("Documento.pdf");
    expect(outgoingFilename("ñandú y más (2).pdf")).toBe("ñandú y más (2).pdf");
    expect(outgoingFilename(`${"a".repeat(200)}.pdf`)).toHaveLength(84);
  });

  test("with no name it is «Documento.pdf», and a closed window sends nothing", async () => {
    bucket();
    const m = meta();
    await send(PDF, m.deps);
    expect(m.sends[0]!.send).toMatchObject({ filename: "Documento.pdf" });

    load([conversation({ last_inbound_at: ago(25 * HOUR) })]);
    const store = bucket();
    const n = meta();
    expect(await send(PDF, n.deps)).toEqual({
      ok: false,
      error: "window_closed",
    });
    expect(store.asked).toEqual([]);
    expect(n.uploads).toEqual([]);
  });
});

describe("a text with a link", () => {
  test("is told apart from one without", async () => {
    const { hasLink } = await import("./send");
    expect(
      hasLink("Reserva aquí: https://www.essentiawellnessclub.com/es/reserva"),
    ).toBe(true);
    expect(hasLink("http://ejemplo.es")).toBe(true);
    expect(hasLink("escribe a info@essentiawellnessclub.com")).toBe(false);
    expect(hasLink("www.ejemplo.es sin esquema")).toBe(false);
    expect(hasLink("https://")).toBe(false);
    expect(hasLink("")).toBe(false);
  });
});
