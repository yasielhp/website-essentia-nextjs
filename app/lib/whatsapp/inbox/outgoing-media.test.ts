import { describe, expect, test } from "bun:test";
import { OUTGOING_MAX_BYTES, readOutgoingFile } from "./outgoing-media";

/**
 * What the team may send as a file is decided from the file's own bytes: the
 * name and the type a computer states are never looked at.
 */

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === "string"
        ? [...value].map((char) => char.charCodeAt(0))
        : [value],
    ),
  );
const pad = (head: Uint8Array, length = 64) => {
  const out = new Uint8Array(length);
  out.set(head);
  return out;
};

describe("what a file is, by its bytes", () => {
  test("a JPEG and a PNG are photos", () => {
    expect(readOutgoingFile(pad(bytes(0xff, 0xd8, 0xff, 0xe0)))).toEqual({
      kind: "image",
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(
      readOutgoingFile(pad(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a))),
    ).toEqual({ kind: "image", mime: "image/png", ext: "png" });
  });

  test("the audio kinds WhatsApp takes: MP3 (tagged or not), M4A, AAC, AMR and OGG with Opus", () => {
    expect(readOutgoingFile(pad(bytes("ID3", 3, 0, 0)))?.mime).toBe(
      "audio/mpeg",
    );
    expect(readOutgoingFile(pad(bytes(0xff, 0xfb, 0x90, 0x00)))?.mime).toBe(
      "audio/mpeg",
    );
    expect(
      readOutgoingFile(pad(bytes(0, 0, 0, 0x20, "ftyp", "M4A ", 0, 0))),
    ).toEqual({ kind: "audio", mime: "audio/mp4", ext: "m4a" });
    expect(readOutgoingFile(pad(bytes(0xff, 0xf1, 0x50, 0x80)))?.mime).toBe(
      "audio/aac",
    );
    expect(readOutgoingFile(pad(bytes("#!AMR\n", 0x3c)))?.mime).toBe(
      "audio/amr",
    );
    const opus = pad(bytes("OggS", 0, 2), 128);
    opus.set(bytes("OpusHead"), 28);
    expect(readOutgoingFile(opus)).toEqual({
      kind: "audio",
      mime: "audio/ogg",
      ext: "ogg",
    });
  });

  test("a PDF is a document, by its first bytes and whatever it is called", () => {
    expect(readOutgoingFile(pad(bytes("%PDF-1.7\n")))).toEqual({
      kind: "document",
      mime: "application/pdf",
      ext: "pdf",
    });
    // Looking like one is not being one: a page that only mentions it.
    expect(readOutgoingFile(pad(bytes("<html>%PDF-1.7")))).toBeNull();
    expect(readOutgoingFile(pad(bytes(" %PDF-1.7")))).toBeNull();
  });

  test("what WhatsApp would refuse, or show as something else, is not let through", () => {
    const vorbis = pad(bytes("OggS", 0, 2), 128);
    vorbis.set(bytes(1, "vorbis"), 28);
    for (const [name, file] of [
      ["an OGG that is not Opus", vorbis],
      ["a video in an MP4 box", pad(bytes(0, 0, 0, 0x20, "ftyp", "isom"))],
      ["a QuickTime video", pad(bytes(0, 0, 0, 0x14, "ftyp", "qt  "))],
      ["a WebP", pad(bytes("RIFF", 0, 0, 0, 0, "WEBP"))],
      ["a GIF", pad(bytes("GIF89a"))],
      ["a page of HTML", pad(bytes("<html><script>"))],
      ["a program", pad(bytes("MZ", 0x90, 0))],
      ["a WAV", pad(bytes("RIFF", 0, 0, 0, 0, "WAVE"))],
      ["nothing", new Uint8Array(0)],
      ["one byte", bytes(0xff)],
    ] as const) {
      expect({ name, read: readOutgoingFile(file) }).toEqual({
        name,
        read: null,
      });
    }
  });

  test("the limit is under what the host lets a request weigh (4.5 MB)", () => {
    expect(OUTGOING_MAX_BYTES).toBe(4 * 1024 * 1024);
    expect(OUTGOING_MAX_BYTES).toBeLessThan(4.5 * 1024 * 1024);
  });
});
