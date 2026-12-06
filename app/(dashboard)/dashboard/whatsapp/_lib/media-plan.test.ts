import { describe, expect, test } from "bun:test";
import type { MessageMediaView } from "@/lib/whatsapp/inbox/types";
import { isMediaUrlFresh, mediaPlan, MEDIA_URL_KEEP_MS } from "./media-plan";

const stored = (mime: string | null, filename: string | null = null) =>
  ({ state: "stored", mime, filename, size: 10 }) as MessageMediaView;

describe("how a file is shown", () => {
  test("no file, nothing to show", () => {
    expect(mediaPlan(null)).toEqual({ kind: "none" });
  });

  test("a stored picture, sound or video of a type a browser plays is drawn in the page", () => {
    expect(mediaPlan(stored("image/jpeg"))).toEqual({ kind: "image" });
    expect(mediaPlan(stored("image/webp"))).toEqual({ kind: "image" });
    expect(mediaPlan(stored("audio/ogg"))).toEqual({ kind: "audio" });
    expect(mediaPlan(stored("audio/mp4"))).toEqual({ kind: "audio" });
    expect(mediaPlan(stored("video/mp4"))).toEqual({ kind: "video" });
  });

  test("a PDF is opened in the viewer, the rest of the documents are downloaded, under the file's own name", () => {
    expect(mediaPlan(stored("application/pdf", "cita.pdf"))).toEqual({
      kind: "file",
      inline: true,
      name: "cita.pdf",
    });
    expect(
      mediaPlan(
        stored(
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "carta.docx",
        ),
      ),
    ).toEqual({ kind: "file", inline: false, name: "carta.docx" });
  });

  test("a type a browser should not draw is a download, whatever kind of message it came in", () => {
    for (const mime of [
      "audio/amr",
      "video/3gpp",
      "application/octet-stream",
      "text/html",
      "image/svg+xml",
      null,
    ]) {
      expect(mediaPlan(stored(mime))).toEqual({
        kind: "file",
        inline: false,
        name: null,
      });
    }
  });

  test("a type with parameters or capitals is read as its base", () => {
    expect(mediaPlan(stored("Audio/OGG; codecs=opus"))).toEqual({
      kind: "audio",
    });
  });

  test("a file that is not stored says where its copy stands, and gets no address to ask for", () => {
    for (const state of ["pending", "failed", "too_large"] as const) {
      expect(
        mediaPlan({ state, mime: "image/jpeg", filename: null, size: null }),
      ).toEqual({ kind: state });
    }
  });
});

describe("how long a signed address is reused", () => {
  test("less than the server's 60 seconds, and never one from the future", () => {
    expect(MEDIA_URL_KEEP_MS).toBeLessThan(60_000);
    expect(isMediaUrlFresh(1_000, 1_000)).toBe(true);
    expect(isMediaUrlFresh(1_000, 1_000 + MEDIA_URL_KEEP_MS - 1)).toBe(true);
    expect(isMediaUrlFresh(1_000, 1_000 + MEDIA_URL_KEEP_MS)).toBe(false);
    expect(isMediaUrlFresh(5_000, 1_000)).toBe(false);
  });
});
