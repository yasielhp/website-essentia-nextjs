import { describe, expect, test } from "bun:test";
import { REPLY_MAX } from "../_lib/reply-state";
import type { ReplyNotice } from "../_lib/send-outcome";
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
    expect(hasAttribute(box(), "role")).toBe(false);
  });
});

describe("a photo or an audio", () => {
  const withFiles = (
    over: Partial<Parameters<typeof ReplyBox>[0]> = {},
    locale: "es" | "en" = "es",
  ) => box({ onSendFile: async () => true, ...over }, locale);

  test("the clip is in the box, with a name, and picks a photo (of any kind: it is made a light JPEG) or an audio", () => {
    const html = withFiles();
    expect(html).toContain('aria-label="Adjuntar una foto o un audio"');
    expect(html).toMatch(
      /<input[^>]*type="file"[^>]*accept="image\/\*,audio\/\*/,
    );
    expect(withFiles({}, "en")).toContain(
      'aria-label="Attach a photo or an audio"',
    );
  });

  test("the clip, the text and Send sit in ONE bordered box", () => {
    const html = withFiles();
    const frame =
      /<div class="[^"]*rounded-\[1\.75rem\] border[^"]*">([\s\S]*?)<\/form>/.exec(
        html,
      )?.[1];
    expect(frame).toBeDefined();
    expect(frame).toContain('type="file"');
    expect(frame).toContain("<textarea");
    expect(frame).toContain('type="submit"');
    // The text has no border of its own.
    expect(/<textarea[^>]*class="[^"]*\bborder\b/.test(html)).toBe(false);
  });

  test("without a way to send one there is no clip, and outside the window there is none either", () => {
    expect(box()).not.toContain('type="file"');
    expect(withFiles({ state: closed })).not.toContain('type="file"');
  });
});
