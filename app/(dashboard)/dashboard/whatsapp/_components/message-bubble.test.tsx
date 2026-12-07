import { describe, expect, test } from "bun:test";
import type { MessageView } from "@/lib/whatsapp/inbox/types";
import { MessageBubble } from "./message-bubble";
import { hasAttribute, render, tagsOf, textOf } from "./test-render";

/**
 * The bubbles of the thread, drawn to markup. What matters: what a stranger
 * wrote is TEXT (a script, a tag or a link in it is shown, never run or
 * followed), what was sent shows its ticks, and a message that may not have
 * arrived says so and offers to be written again by hand.
 */

const base: MessageView = {
  id: "m1",
  direction: "in",
  author: "client",
  kind: "text",
  text: "Hola, ¿tenéis hueco el viernes?",
  media: null,
  status: "received",
  error: null,
  at: "2026-12-10T09:05:00+00:00",
};

const out = (over: Partial<MessageView> = {}): MessageView => ({
  ...base,
  id: "m2",
  direction: "out",
  author: "team",
  status: "sent",
  text: "Sí, a las 10.",
  ...over,
});

describe("what a stranger wrote is text", () => {
  const hostile = [
    `<script>alert(1)</script>`,
    `<img src=x onerror="alert(1)">`,
    `<a href="javascript:alert(1)">pulsa</a>`,
    `"><svg onload=alert(1)>`,
    `&lt;b&gt; & &amp;`,
  ];

  test("a tag in a message is shown as characters, never as markup: the only elements are the bubble's own", () => {
    for (const text of hostile) {
      const html = render(
        <MessageBubble message={{ ...base, text }} locale="es" />,
      );
      expect(tagsOf(html)).toEqual(new Set(["div", "p", "time"]));
      for (const name of ["onerror", "onload", "href", "src"]) {
        expect(hasAttribute(html, name)).toBe(false);
      }
      expect(textOf(html)).toContain(text);
    }
  });

  test("an address in a message is not turned into a link", () => {
    const html = render(
      <MessageBubble
        message={{
          ...base,
          text: "mira https://evil.test/x o +34 600 11 22 33 o a@b.test",
        }}
        locale="es"
      />,
    );
    expect(tagsOf(html).has("a")).toBe(false);
    expect(hasAttribute(html, "href")).toBe(false);
    expect(textOf(html)).toContain("https://evil.test/x");
  });

  test("line breaks are kept and long words may wrap, so nothing overflows or disappears", () => {
    const html = render(
      <MessageBubble message={{ ...base, text: "uno\ndos" }} locale="es" />,
    );
    expect(html).toContain("whitespace-pre-wrap");
    expect(html).toContain("[overflow-wrap:anywhere]");
    expect(html).toContain("uno\ndos");
  });

  test("the reason Meta gave for a failure is text too", () => {
    const html = render(
      <MessageBubble
        message={out({
          status: "failed",
          error: `131026: <script>alert(1)</script>`,
        })}
        locale="es"
      />,
    );
    expect(tagsOf(html).has("script")).toBe(false);
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("the two sides and the ticks", () => {
  test("hers on the left with no ticks, the team's on the right with one", () => {
    const hers = render(<MessageBubble message={base} locale="es" />);
    expect(hers).toContain('data-direction="in"');
    expect(hers).toContain("justify-start");
    expect(hers).not.toContain('role="img"');

    const ours = render(<MessageBubble message={out()} locale="es" />);
    expect(ours).toContain('data-direction="out"');
    expect(ours).toContain("justify-end");
    expect(ours).toContain('aria-label="Enviado"');
  });

  test("each state has its own word, in both languages", () => {
    const es = {
      sending: "Enviando",
      sent: "Enviado",
      delivered: "Entregado",
      read: "Leído",
    };
    const en = {
      sending: "Sending",
      sent: "Sent",
      delivered: "Delivered",
      read: "Read",
    };
    for (const status of ["sending", "sent", "delivered", "read"] as const) {
      expect(
        render(<MessageBubble message={out({ status })} locale="es" />),
      ).toContain(`aria-label="${es[status]}"`);
      expect(
        render(<MessageBubble message={out({ status })} locale="en" />, "en"),
      ).toContain(`aria-label="${en[status]}"`);
    }
  });

  test("the time is the Canary wall clock", () => {
    const html = render(
      <MessageBubble
        message={{ ...base, at: "2026-07-10T09:05:00+00:00" }}
        locale="es"
      />,
    );
    // Summer in the Canaries is UTC+1.
    expect(textOf(html)).toContain("10:05");
  });
});

describe("a message that did not go", () => {
  test("a plain failure says so and gives the reason, with the button to write it again", () => {
    const html = render(
      <MessageBubble
        message={out({
          status: "failed",
          error: "131026: Message undeliverable",
        })}
        locale="es"
        onWriteAgain={() => {}}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(textOf(html)).toContain("No se ha enviado.");
    expect(textOf(html)).toContain("131026: Message undeliverable");
    expect(textOf(html)).toContain("Escribirlo de nuevo");
  });

  test("one that may have arrived says we do not know, and never shows our own mark", () => {
    const html = render(
      <MessageBubble
        message={out({ status: "failed", error: "[unconfirmed] timeout" })}
        locale="es"
        onWriteAgain={() => {}}
      />,
    );
    expect(textOf(html)).toContain("No sabemos si le ha llegado");
    expect(html).not.toContain("[unconfirmed]");
  });

  test("without the handler there is no button, and a message with no text offers none to write again", () => {
    expect(
      textOf(
        render(
          <MessageBubble
            message={out({ status: "failed", error: "x" })}
            locale="es"
          />,
        ),
      ),
    ).not.toContain("Escribirlo de nuevo");
    expect(
      textOf(
        render(
          <MessageBubble
            message={out({ status: "failed", error: "x", text: null })}
            locale="es"
            onWriteAgain={() => {}}
          />,
        ),
      ),
    ).not.toContain("Escribirlo de nuevo");
  });
});

describe("a template that did not go", () => {
  test("is named as a template and offers NO button to write it again: its text would go to a box that is closed in that state; the template is chosen again from the picker", () => {
    const html = render(
      <MessageBubble
        message={out({
          kind: "template",
          status: "failed",
          error: "132015: Template is paused",
          text: "Hola Ana, hemos leído tu mensaje.",
        })}
        locale="es"
        onWriteAgain={() => {}}
      />,
    );
    expect(textOf(html)).toContain("Plantilla");
    expect(textOf(html)).toContain("Hola Ana, hemos leído tu mensaje.");
    expect(textOf(html)).toContain("132015: Template is paused");
    expect(textOf(html)).not.toContain("Escribirlo de nuevo");
  });

  test("one that may have arrived says we do not know, still with no button", () => {
    const html = render(
      <MessageBubble
        message={out({
          kind: "template",
          status: "failed",
          error: "[unconfirmed] timeout",
        })}
        locale="es"
        onWriteAgain={() => {}}
      />,
    );
    expect(textOf(html)).toContain("No sabemos si le ha llegado");
    expect(textOf(html)).not.toContain("Escribirlo de nuevo");
  });
});

describe("what is not text", () => {
  test("a kind with no words of its own is named, in the reader's language", () => {
    const location = { ...base, kind: "location" as const, text: null };
    expect(
      textOf(render(<MessageBubble message={location} locale="es" />)),
    ).toContain("Ubicación");
    expect(
      textOf(render(<MessageBubble message={location} locale="en" />, "en")),
    ).toContain("Location");
  });

  test("a message from the assistant or the system says it is automatic, so nobody takes the welcome for an answer of the team", () => {
    expect(
      textOf(
        render(
          <MessageBubble message={out({ author: "agent" })} locale="es" />,
        ),
      ),
    ).toContain("Asistente automático");
    expect(
      textOf(
        render(
          <MessageBubble message={out({ author: "system" })} locale="en" />,
          "en",
        ),
      ),
    ).toContain("Automatic message");
    expect(
      textOf(
        render(
          <MessageBubble message={out({ author: "system" })} locale="es" />,
        ),
      ),
    ).toContain("Mensaje automático");
    // A message of the team carries no such label.
    expect(
      textOf(render(<MessageBubble message={out({})} locale="es" />)),
    ).not.toContain("automático");
  });
});
