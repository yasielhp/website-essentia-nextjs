import { describe, expect, test } from "bun:test";
import type { MessageView } from "@/lib/whatsapp/inbox/types";
import { MediaAttachment } from "./media-attachment";
import { hasAttribute, render, tagsOf, textOf } from "./test-render";

/**
 * The file of a message, drawn to markup (before any address is asked for).
 * What matters: a copy that is not made says where it stands, a document is a
 * button and no address is asked for or drawn until it is pressed, and a
 * stranger's file name is text.
 */

const withMedia = (media: MessageView["media"]): MessageView => ({
  id: "m1",
  direction: "in",
  author: "client",
  kind: "document",
  text: null,
  media,
  status: "received",
  error: null,
  at: "2026-12-10T09:05:00+00:00",
});

describe("a file that is not in the store", () => {
  test("each state of the copy says where it stands, and offers no address", () => {
    const words = {
      pending: "Descargando el archivo",
      failed: "No se ha podido guardar el archivo",
      too_large: "demasiado grande",
    };
    for (const state of ["pending", "failed", "too_large"] as const) {
      const html = render(
        <MediaAttachment
          message={withMedia({
            state,
            mime: "image/jpeg",
            filename: null,
            size: null,
          })}
        />,
      );
      expect(textOf(html)).toContain(words[state]);
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<audio");
      expect(hasAttribute(html, "src")).toBe(false);
      expect(hasAttribute(html, "href")).toBe(false);
      // A copy that is waiting or that failed can be asked for again; one that
      // is too large never will be copied, so there is nothing to ask.
      expect(html.includes("<button")).toBe(state !== "too_large");
      expect(textOf(html).includes("Reintentar")).toBe(state !== "too_large");
    }
  });

  test("the retry is a button of type button, and says nothing of what the file is called", () => {
    const html = render(
      <MediaAttachment
        message={withMedia({
          state: "failed",
          mime: "application/pdf",
          filename: "<b>informe</b>.pdf",
          size: null,
        })}
      />,
    );
    expect(html).toContain('type="button"');
    expect(html).not.toContain("informe");
  });

  test("a message with no file draws nothing", () => {
    expect(render(<MediaAttachment message={withMedia(null)} />)).toBe("");
  });
});

describe("a document", () => {
  test("is a button with the file's own name, drawn as text, and no address anywhere in the page yet", () => {
    const html = render(
      <MediaAttachment
        message={withMedia({
          state: "stored",
          mime: "application/pdf",
          filename: `<img src=x onerror=alert(1)>.pdf`,
          size: 10,
        })}
      />,
    );
    expect(tagsOf(html)).toEqual(new Set(["div", "button", "span"]));
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;.pdf");
    for (const name of ["href", "src", "onerror"]) {
      expect(hasAttribute(html, name)).toBe(false);
    }
    expect(textOf(html)).toContain("Abrir");
  });

  test("a type the browser should not draw is offered as a download", () => {
    const html = render(
      <MediaAttachment
        message={withMedia({
          state: "stored",
          mime: "application/octet-stream",
          filename: "nota.html",
          size: 10,
        })}
      />,
    );
    expect(textOf(html)).toContain("Descargar");
    expect(textOf(html)).not.toContain("Abrir");
  });

  test("without a name, a plain word", () => {
    const html = render(
      <MediaAttachment
        message={withMedia({
          state: "stored",
          mime: "text/csv",
          filename: null,
          size: 1,
        })}
      />,
    );
    expect(textOf(html)).toContain("Archivo");
  });
});

describe("a picture and a video", () => {
  test("they wait for their address and draw nothing of the file until it is there", () => {
    for (const mime of ["image/jpeg", "video/mp4"]) {
      const html = render(
        <MediaAttachment
          message={withMedia({
            state: "stored",
            mime,
            filename: null,
            size: 10,
          })}
        />,
      );
      expect(textOf(html)).toContain("Cargando");
      expect(hasAttribute(html, "src")).toBe(false);
    }
  });
});

describe("a sound", () => {
  const audio = (locale: "es" | "en" = "es") =>
    render(
      <MediaAttachment
        message={withMedia({
          state: "stored",
          mime: "audio/ogg",
          filename: null,
          size: 10,
        })}
      />,
      locale,
    );

  test("has the inbox's own player, not the browser's: a play button, where it is, and a speed", () => {
    const html = audio();
    expect(html).toContain('aria-label="Reproducir el audio"');
    expect(html).toMatch(
      /<input type="range"[^>]*aria-label="Posición del audio"/,
    );
    expect(textOf(html)).toContain("0:00");
    expect(textOf(html)).toContain("1×");
    // The browser's own controls are not drawn.
    expect(html).not.toMatch(/<audio[^>]*controls/);
    expect(audio("en")).toContain('aria-label="Play the audio"');
  });

  test("nothing is asked of the server until play is pressed: no address in the page, and nothing preloaded", () => {
    const html = audio();
    expect(hasAttribute(html, "src")).toBe(false);
    expect(html).toMatch(/<audio[^>]*preload="none"/);
    expect(textOf(html)).not.toContain("Cargando");
  });

  test("where it is cannot be moved until its length is known", () => {
    expect(audio()).toMatch(/<input type="range"[^>]*disabled=""/);
  });
});
