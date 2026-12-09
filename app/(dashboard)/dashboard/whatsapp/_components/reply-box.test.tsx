import { describe, expect, test } from "bun:test";
import { REPLY_MAX } from "../_lib/reply-state";
import type { ReplyNotice } from "../_lib/send-outcome";
import { AttachTray, attachChoices } from "./attach-menu";
import { ReplyBox } from "./reply-box";
import { hasAttribute, render, textOf } from "./test-render";

/**
 * The reply box, drawn to markup: open it says how long is left and can send
 * only what can be sent; closed it says why and leaves the place of the
 * template; a send that did not go says so in words.
 */

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

/** The submit button with the attribute `disabled` (not a class that mentions it). */
const SUBMIT_DISABLED = /<button[^>]*type="submit"[^>]*\sdisabled=""/;

const open = { mode: "open", hours: 3, minutes: 20 } as const;
const closed = { mode: "closed", never: false } as const;

function box(
  over: Partial<Parameters<typeof ReplyBox>[0]> = {},
  locale: "es" | "en" = "es",
) {
  return render(
    <ReplyBox
      conversationId={ID}
      state={open}
      draft=""
      onDraft={() => {}}
      sending={false}
      notice={null}
      onSend={() => {}}
      {...over}
    />,
    locale,
  );
}

describe("inside the window", () => {
  test("says how long is left, in hours and minutes, and below an hour in minutes", () => {
    expect(textOf(box())).toContain("durante 3 h 20 min más");
    expect(
      textOf(box({ state: { mode: "open", hours: 0, minutes: 45 } })),
    ).toContain("durante 45 min más");
    expect(textOf(box({}, "en"))).toContain("for 3 h 20 min more");
  });

  test("has a labelled box to write in, and a send button that waits for something to send", () => {
    const html = box();
    expect(html).toContain('aria-label="Respuesta"');
    expect(html).toContain("<textarea");
    expect(html).toMatch(SUBMIT_DISABLED);
    const ready = box({ draft: "Hola Ana" });
    expect(ready).not.toMatch(SUBMIT_DISABLED);
    expect(textOf(ready)).toContain("Hola Ana");
  });

  test("a draft is shown as the text it is", () => {
    const html = box({ draft: `<script>alert(1)</script>` });
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
  });

  test("while a send goes the button says so and cannot be pressed, and the box cannot be typed in", () => {
    const html = box({ draft: "Hola", sending: true });
    expect(html).toMatch(SUBMIT_DISABLED);
    expect(textOf(html)).toContain("Enviando…");
    expect(html).toContain("readOnly");
  });

  test("the counter shows only when the text is getting long, and goes red past the limit", () => {
    expect(textOf(box({ draft: "corto" }))).not.toContain("/");
    const long = box({ draft: "a".repeat(REPLY_MAX - 10) });
    expect(textOf(long)).toContain(`${REPLY_MAX - 10} / ${REPLY_MAX}`);
    const over = box({ draft: "a".repeat(REPLY_MAX + 1) });
    expect(over).toContain("text-red-600");
    expect(textOf(over)).toContain("El mensaje es demasiado largo.");
    expect(over).toMatch(SUBMIT_DISABLED);
  });

  test("no line about the keys under the box (the owner had it taken off)", () => {
    expect(textOf(box())).not.toContain("Intro envía");
    expect(textOf(box({}, "en"))).not.toContain("Enter sends");
  });
});

describe("outside the window", () => {
  test("says why, offers no box and no send, and leaves the place of the template", () => {
    const html = box({ state: closed });
    expect(textOf(html)).toContain("Han pasado más de 24 horas");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<form");
    expect(html).toContain("data-template-slot");
    expect(html).toContain(`data-conversation-id="${ID}"`);
  });

  test("offers the way that is left: the template picker, for this conversation, with its own notice", () => {
    const html = box({
      state: closed,
      template: {
        sending: false,
        notice: "opted_out",
        onSend: async () => "kept" as const,
      },
    });
    // Mounted: it is asking for the templates (the read itself runs in the browser).
    expect(textOf(html)).toContain("Cargando las plantillas");
    expect(html).toContain(`data-conversation-id="${ID}"`);
    // And a refusal that sent the list to be read again still says why.
    expect(textOf(html)).toContain("se dio de baja de WhatsApp");
  });

  test("a client who never wrote has her own explanation", () => {
    const html = box({ state: { mode: "closed", never: true } });
    expect(textOf(html)).toContain("Todavía no ha escrito");
    expect(textOf(html)).not.toContain("Han pasado más de 24 horas");
  });

  test("the explanation is in both languages", () => {
    expect(textOf(box({ state: closed }, "en"))).toContain(
      "More than 24 hours",
    );
  });
});

describe("what is said when a send did not go", () => {
  const notices: ReplyNotice[] = [
    "forbidden",
    "invalid",
    "window_closed",
    "not_found",
    "failed",
    "timeout",
    "unconfirmed",
    "not_configured",
    "opted_out",
    "template_unavailable",
    "unknown",
  ];

  test("each notice has words in both languages, and is an alert", () => {
    for (const notice of notices) {
      for (const locale of ["es", "en"] as const) {
        const html = box({ notice }, locale);
        expect(html).toContain('role="alert"');
        // The key itself is never what is shown.
        expect(textOf(html)).not.toContain(`errors.${notice}`);
      }
    }
  });

  test("the notices that mean the text is still there say so", () => {
    expect(textOf(box({ notice: "failed" }))).toContain("Tu texto sigue aquí");
    expect(textOf(box({ notice: "unknown" }))).toContain(
      "puede que el mensaje haya salido",
    );
  });

  test("a notice also shows when the box is closed (the window ended while she typed)", () => {
    const html = box({ state: closed, notice: "window_closed" });
    expect(textOf(html)).toContain("La ventana de 24 horas se ha cerrado");
  });

  test("no notice, no alert", () => {
    expect(hasAttribute(box(), 'role="alert"')).toBe(false);
    expect(box()).not.toContain('role="alert"');
  });
});

describe("the clip and its row", () => {
  const withFiles = (
    over: Partial<Parameters<typeof ReplyBox>[0]> = {},
    locale: "es" | "en" = "es",
  ) => box({ onSendFile: async () => true, ...over }, locale);
  const menu = (
    over: Partial<Parameters<typeof AttachTray>[0]> = {},
    locale: "es" | "en" = "es",
  ) =>
    render(
      <AttachTray
        id="tray"
        files
        templates
        onChoose={() => {}}
        onClose={() => {}}
        {...over}
      />,
      locale,
    );
  const options = (html: string) =>
    [...html.matchAll(/<button[^>]*data-attach="/g)].length;
  const CLIP =
    /<button[^>]*aria-label="Adjuntar o insertar"[^>]*aria-expanded="false"/;

  test("the clip is a button with a name that opens a row, closed at first, in both languages", () => {
    const html = withFiles();
    expect(html).toMatch(CLIP);
    expect(html).not.toContain('role="toolbar"');
    expect(withFiles({}, "en")).toContain('aria-label="Attach or insert"');
    // One hidden picker, which each choice opens with the kind it wants.
    expect(html.match(/type="file"/g)).toHaveLength(1);
  });

  test("the row: a photo, a file, an audio, a link and a template, side by side, each with what it is for", () => {
    const html = menu();
    expect(options(html)).toBe(5);
    const text = textOf(html);
    const order = ["Foto", "Archivo", "Audio", "Enlace", "Plantilla"].map(
      (word) => text.indexOf(word),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(text).toContain("Un documento PDF");
    expect(text).toContain("Un mensaje aprobado por WhatsApp");
    expect(textOf(menu({}, "en"))).toContain("Template");
    // A toolbar, not a list over the clip: one under another on a phone, a
    // row from `sm` up (drawn on the server as the row).
    const row = /<div[^>]*role="toolbar"[^>]*>/.exec(html)?.[0] ?? "";
    expect(row).toContain('aria-orientation="horizontal"');
    expect(row).toContain('aria-label="Adjuntar o insertar"');
    const rowClass = /class="([^"]*)"/.exec(row)?.[1]?.split(" ") ?? [];
    expect(rowClass).toEqual(
      expect.arrayContaining([
        "flex",
        "flex-col",
        "sm:flex-row",
        "sm:overflow-x-auto",
      ]),
    );
    // Each choice the box's width on a phone, its own width in the row.
    const choice =
      /<button[^>]*data-attach="image"[^>]*>/.exec(html)?.[0] ?? "";
    expect(choice).toMatch(/\bw-full\b/);
    expect(choice).toContain("sm:w-auto");
    expect(choice).toContain("sm:shrink-0");
    expect(html).not.toContain('role="listbox"');
    // One Tab stop: the first; the arrows move along the rest.
    const stops = [...html.matchAll(/<button[^>]*tabindex="(-?\d)"/g)].map(
      (m) => m[1],
    );
    expect(stops).toEqual(["0", "-1", "-1", "-1", "-1"]);
  });

  test("the line of how long is left is at the top, centred", () => {
    const line = /<p class="([^"]*)">Puedes responder/.exec(box())?.[1];
    expect(line).toContain("text-center");
    expect(line).not.toContain("text-left");
    // Above the box.
    const html = box();
    expect(html.indexOf("Puedes responder")).toBeLessThan(
      html.indexOf("<textarea"),
    );
  });

  test("an option appears only when it can be done: no file without a way to send one, no template without one", () => {
    expect(options(menu({ files: false }))).toBe(2);
    expect(textOf(menu({ files: false }))).not.toContain("Foto");
    expect(options(menu({ templates: false }))).toBe(4);
    expect(textOf(menu({ templates: false }))).not.toContain("Plantilla");
    expect(options(menu({ files: false, templates: false }))).toBe(1);
    expect(textOf(menu({ files: false, templates: false }))).toContain(
      "Enlace",
    );
  });

  test("the box offers the clip inside the window, and the closed box has none (it says why and offers the template)", () => {
    expect(box()).toMatch(CLIP);
    expect(withFiles({ state: closed })).not.toContain("Adjuntar o insertar");
  });

  test("the clip, the text and Send sit in ONE bordered box", () => {
    const html = withFiles();
    const frame =
      /<div class="[^"]*rounded-\[1\.75rem\] border[^"]*">([\s\S]*?)<\/form>/.exec(
        html,
      )?.[1];
    expect(frame).toBeDefined();
    expect(frame).toMatch(CLIP);
    expect(frame).toContain("<textarea");
    expect(frame).toContain('type="submit"');
    // The text has no border of its own.
    expect(/<textarea[^>]*class="[^"]*\bborder\b/.test(html)).toBe(false);
  });

  test("the payment link is a sixth choice, after the plain link and before the template, only when the screen offers it", () => {
    expect(options(menu())).toBe(5);
    expect(textOf(menu())).not.toContain("Enlace de pago");
    const html = menu({ payLink: true });
    expect(options(html)).toBe(6);
    const text = textOf(html);
    const order = ["Enlace", "Enlace de pago", "Plantilla"].map((word) =>
      text.indexOf(word),
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain('data-attach="payLink"');
    expect(text).toContain("Para una reserva pendiente de pago");
    expect(textOf(menu({ payLink: true }, "en"))).toContain("Payment link");
    // Still one stop for Tab; the arrows go along the six.
    const stops = [...html.matchAll(/<button[^>]*tabindex="(-?\d)"/g)].map(
      (m) => m[1],
    );
    expect(stops).toEqual(["0", "-1", "-1", "-1", "-1", "-1"]);
    // Without files or templates it is still there, with the plain link.
    expect(
      attachChoices({ files: false, templates: false, payLink: true }),
    ).toEqual(["link", "payLink"]);
    expect(
      attachChoices({ files: true, templates: true, payLink: true }),
    ).toEqual(["image", "document", "audio", "link", "payLink", "template"]);
    expect(attachChoices({ files: true, templates: true })).toEqual([
      "image",
      "document",
      "audio",
      "link",
      "template",
    ]);
  });

  test("the box with a payment link to offer starts with the list closed, and the clip is the only way in", () => {
    const html = withFiles({
      payLink: {
        bookings: [
          {
            id: "b1",
            serviceId: "manual-therapies",
            serviceTitle: "Manual Therapies",
            date: "2026-12-12",
            time: "10:00",
            startsAt: Date.parse("2026-12-12T10:00:00Z"),
          },
        ],
        onCreate: async () => ({ ok: true }),
      },
    });
    expect(html).not.toContain("data-pay-booking");
    expect(html).not.toContain("Enlace de pago");
    expect(html).toMatch(CLIP);
    // The row is closed: the choice is behind the clip, like the others.
    expect(html).not.toContain('data-attach="payLink"');
  });

  test("the link field and the template window start closed", () => {
    const html = withFiles({
      template: {
        sending: false,
        notice: null,
        onSend: async () => "kept" as const,
      },
    });
    expect(html).not.toContain('type="url"');
    expect(html).not.toContain('role="dialog"');
  });
});
