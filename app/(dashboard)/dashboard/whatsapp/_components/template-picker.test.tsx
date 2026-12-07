import { describe, expect, test } from "bun:test";
import { PARAM_MAX } from "@/lib/whatsapp/inbox/template-rules";
import type { ReplyNotice } from "../_lib/send-outcome";
import type { TemplateListState } from "../_lib/template-state";
import { TemplatePicker } from "./template-picker";
import { hasAttribute, render, tagsOf, textOf } from "./test-render";

/**
 * The template picker, drawn to markup: what each state of the list says, the
 * fields a template asks for, the message as she will read it, and a send that
 * waits until it can be sent. What anybody typed is text.
 */

const two = {
  id: "t1",
  name: "seguimos_por_aqui",
  language: "es",
  body: "Hola {{1}}, hemos leído tu mensaje. {{2}}",
  paramCount: 2,
};
const none = {
  id: "t2",
  name: "sin_campos",
  language: "es",
  body: "Hemos leído tu mensaje.",
  paramCount: 0,
};
const ready: TemplateListState = { status: "ready", templates: [two, none] };

/** The send button of the picker with the attribute `disabled` (not a class that mentions it). */
const SEND_DISABLED =
  /<button[^>]*type="button"[^>]*\sdisabled=""[^>]*>[^<]*(?:<[^>]*>)*\s*Enviar plantilla/;

function picker(
  over: Partial<Parameters<typeof TemplatePicker>[0]> = {},
  locale: "es" | "en" = "es",
) {
  return render(
    <TemplatePicker
      state={ready}
      locale="es"
      onLocale={() => {}}
      selectedId={null}
      onSelect={() => {}}
      values={[]}
      onValue={() => {}}
      sending={false}
      notice={null}
      onSend={() => {}}
      onRetry={() => {}}
      {...over}
    />,
    locale,
  );
}

describe("the states of the list", () => {
  test("loading says so, as a status", () => {
    const html = picker({ state: { status: "loading" } });
    expect(textOf(html)).toContain("Cargando las plantillas");
    expect(html).toContain('role="status"');
  });

  test("a read that failed offers to try again", () => {
    const html = picker({ state: { status: "failed" } });
    expect(textOf(html)).toContain("No se han podido cargar las plantillas");
    expect(textOf(html)).toContain("Reintentar");
    expect(html).toContain('role="alert"');
  });

  test("a session that ended is told, with nothing to choose", () => {
    const html = picker({ state: { status: "denied" } });
    expect(textOf(html)).toContain("Tu sesión ha terminado");
    expect(html).not.toContain("<select");
  });

  test("a number that said STOP is told so, and offered no form at all", () => {
    const html = picker({ state: { status: "blocked" } });
    expect(textOf(html)).toContain("se dio de baja de WhatsApp");
    expect(html).not.toContain("<select");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("Enviar plantilla");
  });

  test("no approved template in the language says where to get one, and keeps the language switch", () => {
    const html = picker({ state: { status: "empty" } });
    expect(textOf(html)).toContain("No hay plantillas de utilidad aprobadas");
    expect(html).toContain("<select");
    expect(html).not.toContain("Enviar plantilla");
  });

  test("the words are in both languages", () => {
    expect(textOf(picker({ state: { status: "blocked" } }, "en"))).toContain(
      "unsubscribed from WhatsApp",
    );
    expect(textOf(picker({}, "en"))).toContain("Choose a template");
  });
});

describe("choosing a template", () => {
  test("the list is by name, with the language switch, and nothing chosen shows no fields and no send", () => {
    const html = picker();
    expect(html).toContain("seguimos_por_aqui");
    expect(html).toContain("sin_campos");
    expect(textOf(html)).toContain("Español");
    expect(textOf(html)).toContain("English");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("Enviar plantilla");
  });

  test("the language shown is the one the list was read in", () => {
    expect(picker({ locale: "en" })).toMatch(
      /<option value="en" selected=""|<option selected="" value="en"/,
    );
  });

  test("a template with fields asks for one each, labelled, with the message as she will read it", () => {
    const html = picker({ selectedId: "t1", values: ["Ana", ""] });
    expect(textOf(html)).toContain("Campo 1");
    expect(textOf(html)).toContain("Campo 2");
    expect(html.match(/<input/g)).toHaveLength(2);
    expect(textOf(html)).toContain("Así la leerá");
    // The field not filled in yet keeps its place in the preview.
    expect(textOf(html)).toContain("Hola Ana, hemos leído tu mensaje. {{2}}");
  });

  test("a template with no fields needs none, and can be sent at once", () => {
    const html = picker({ selectedId: "t2", values: [] });
    expect(html).not.toContain("<input");
    expect(textOf(html)).toContain("Hemos leído tu mensaje.");
    expect(html).not.toMatch(SEND_DISABLED);
  });
});

describe("the send", () => {
  test("waits for every field, and says why", () => {
    const html = picker({ selectedId: "t1", values: ["Ana", ""] });
    expect(html).toMatch(SEND_DISABLED);
    expect(textOf(html)).toContain("Rellena todos los campos");
  });

  test("goes when every field is filled in", () => {
    const html = picker({ selectedId: "t1", values: ["Ana", "Un saludo"] });
    expect(html).not.toMatch(SEND_DISABLED);
    expect(textOf(html)).not.toContain("Rellena todos los campos");
  });

  test("a field over the limit is refused, never cut: the counter goes red and the send waits", () => {
    const html = picker({
      selectedId: "t1",
      values: ["Ana", "x".repeat(PARAM_MAX + 1)],
    });
    expect(html).toMatch(SEND_DISABLED);
    expect(textOf(html)).toContain("Un campo es demasiado largo");
    expect(textOf(html)).toContain(`${PARAM_MAX + 1} / ${PARAM_MAX}`);
    expect(html).toContain('aria-invalid="true"');
    // Nothing was cut in the box itself.
    expect(html).toContain("x".repeat(PARAM_MAX + 1));
  });

  test("while a send goes the button says so and cannot be pressed, and the fields cannot be typed in", () => {
    const html = picker({
      selectedId: "t1",
      values: ["Ana", "Un saludo"],
      sending: true,
    });
    expect(textOf(html)).toContain("Enviando…");
    expect(html).toMatch(/<button[^>]*\sdisabled=""/);
    expect(html).toContain("readOnly");
    // The language and the template cannot be changed under a send either.
    expect(html.match(/<select[^>]*\sdisabled=""/g)).toHaveLength(2);
  });

  test("Enter in a field is not a send: the box has no form to submit", () => {
    const html = picker({ selectedId: "t1", values: ["Ana", "Un saludo"] });
    expect(html).not.toContain("<form");
    expect(html).not.toMatch(/type="submit"/);
  });
});

describe("a stranger's words are text", () => {
  test("a field's text and the template's body are drawn as text nodes, never as markup", () => {
    const html = picker({
      selectedId: "t1",
      values: [`<img src=x onerror=alert(1)>`, "<script>alert(2)</script>"],
    });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    // What was typed is escaped, in the field's value and in the preview.
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;");
    // No element the component does not draw itself.
    for (const tag of tagsOf(html)) {
      expect([
        "div",
        "h3",
        "p",
        "label",
        "span",
        "select",
        "option",
        "input",
        "button",
      ]).toContain(tag);
    }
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
        const html = picker({ notice }, locale);
        expect(html).toContain('role="alert"');
        expect(textOf(html)).not.toContain(`errors.${notice}`);
      }
    }
  });

  test("the notices that mean the fields are still there say so", () => {
    expect(textOf(picker({ notice: "failed" }))).toContain(
      "Los campos siguen aquí",
    );
    expect(textOf(picker({ notice: "template_unavailable" }))).toContain(
      "Elige otra",
    );
  });

  test("no notice, no alert", () => {
    expect(hasAttribute(picker(), "role")).toBe(false);
  });
});
